import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppConfig,
  DeviceCategory,
  LocationPoint,
  LocationSource,
  ReverseGeocodeResult,
  ServerMessage,
  TrackedDevice,
} from '../types/tracking';

export interface PushLocationInput {
  deviceId: string;
  label?: string;
  category?: DeviceCategory;
  lat: number;
  lng: number;
  speed?: number | null;
  heading?: number | null;
  accuracy?: number | null;
  altitude?: number | null;
  battery?: number | null;
  timestamp?: number;
  source?: LocationSource;
}

export function useTrackingSocket() {
  const [devices, setDevices] = useState<TrackedDevice[]>([]);
  const [histories, setHistories] = useState<Record<string, LocationPoint[]>>({});
  const [connected, setConnected] = useState(false);
  const [staleAfterMs, setStaleAfterMs] = useState(60_000);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [lastAck, setLastAck] = useState<{ deviceId: string; timestamp: number; count: number } | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

  // Fetch public server config once on mount
  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AppConfig | null) => {
        if (!cancelled && data) {
          setConfig(data);
          setStaleAfterMs(data.staleAfterMs || 60_000);
        }
      })
      .catch(() => {
        // Fallback config derived from window.location
        if (!cancelled) {
          const origin = window.location.origin;
          const wsProto = origin.startsWith('https://') ? 'wss://' : 'ws://';
          const host = origin.replace(/^https?:\/\//, '');
          setConfig({
            hasServerMapsKey: false,
            publicBaseUrl: origin,
            wsUrl: `${wsProto}${host}/ws`,
            staleAfterMs: 60_000,
            endpoints: {
              listDevices: `${origin}/api/devices`,
              registerDevice: `${origin}/api/devices`,
              pushLocation: `${origin}/api/locations`,
              deviceHistory: `${origin}/api/locations/:deviceId/history`,
              reverseGeocode: `${origin}/api/maps/reverse-geocode`,
              snapToRoads: `${origin}/api/maps/snap-to-roads`,
              nearbyPlaces: `${origin}/api/maps/nearby-places`,
            },
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Connect WebSocket with automatic reconnection & full sync
  useEffect(() => {
    unmountedRef.current = false;

    const connect = () => {
      if (unmountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setSocketError('Unable to initialize WebSocket connection.');
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setConnected(true);
        setSocketError(null);
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'sync': {
            setStaleAfterMs(msg.staleAfterMs || 60_000);
            setDevices(msg.devices);
            setHistories(msg.histories);
            break;
          }
          case 'device:registered': {
            setDevices((prev) => {
              const exists = prev.some((d) => d.id === msg.device.id);
              if (exists) {
                return prev
                  .map((d) => (d.id === msg.device.id ? msg.device : d))
                  .sort((a, b) => b.updatedAt - a.updatedAt);
              }
              return [msg.device, ...prev];
            });
            break;
          }
          case 'device:updated': {
            setDevices((prev) => {
              const exists = prev.some((d) => d.id === msg.device.id);
              const updated = exists
                ? prev.map((d) => (d.id === msg.device.id ? msg.device : d))
                : [msg.device, ...prev];
              return [...updated].sort((a, b) => b.updatedAt - a.updatedAt);
            });
            setHistories((prev) => {
              const current = prev[msg.device.id] ?? [];
              // Idempotency guard against duplicate timestamp + coords
              const last = current[current.length - 1];
              if (
                last &&
                last.timestamp === msg.point.timestamp &&
                last.lat === msg.point.lat &&
                last.lng === msg.point.lng
              ) {
                return prev;
              }
              const next = [...current, msg.point];
              if (next.length > 500) next.splice(0, next.length - 500);
              return { ...prev, [msg.device.id]: next };
            });
            break;
          }
          case 'device:removed': {
            setDevices((prev) => prev.filter((d) => d.id !== msg.deviceId));
            setHistories((prev) => {
              if (!(msg.deviceId in prev)) return prev;
              const copy = { ...prev };
              delete copy[msg.deviceId];
              return copy;
            });
            break;
          }
          case 'history:cleared': {
            setDevices((prev) =>
              prev.map((d) => (d.id === msg.deviceId ? msg.device : d))
            );
            setHistories((prev) => ({
              ...prev,
              [msg.deviceId]: msg.points,
            }));
            break;
          }
          case 'device:snapped': {
            setDevices((prev) =>
              prev.map((d) =>
                d.id === msg.deviceId ? { ...d, snappedPath: msg.snappedPath } : d
              )
            );
            break;
          }
          case 'location:ack': {
            setLastAck({
              deviceId: msg.deviceId,
              timestamp: msg.timestamp,
              count: msg.updatesCount,
            });
            break;
          }
          case 'error': {
            setSocketError(msg.message);
            break;
          }
        }
      };

      ws.onerror = () => {
        if (!unmountedRef.current) {
          setSocketError('Live connection interrupted. Reconnecting...');
        }
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        setConnected(false);
        wsRef.current = null;
        const attempt = Math.min(reconnectAttemptRef.current + 1, 6);
        reconnectAttemptRef.current = attempt;
        const delay = Math.min(1000 * 2 ** (attempt - 1), 15_000);
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  const pushLocation = useCallback(async (payload: PushLocationInput) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'location:push', payload }));
      return { ok: true as const, via: 'ws' as const };
    }

    const res = await fetch('/api/locations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; device?: TrackedDevice };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to push GPS location.');
    }
    if (data.device) {
      setLastAck({
        deviceId: data.device.id,
        timestamp: Date.now(),
        count: data.device.updatesCount,
      });
    }
    return { ok: true as const, via: 'http' as const };
  }, []);

  const registerDevice = useCallback(
    async (id: string, label: string, category: DeviceCategory = 'mobile') => {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, label, category }),
      });
      const data = (await res.json()) as { device?: TrackedDevice; error?: string };
      if (!res.ok || !data.device) {
        throw new Error(data.error || 'Failed to register device.');
      }
      return data.device;
    },
    []
  );

  const removeDevice = useCallback(async (deviceId: string) => {
    const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Failed to remove device.');
    }
  }, []);

  const clearHistory = useCallback(async (deviceId: string) => {
    const res = await fetch(
      `/api/locations/${encodeURIComponent(deviceId)}/history`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Failed to clear trail history.');
    }
  }, []);

  const snapToRoads = useCallback(async (deviceId: string) => {
    const res = await fetch('/api/maps/snap-to-roads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId }),
    });
    const data = (await res.json()) as {
      snappedPath?: Array<{ lat: number; lng: number }>;
      count?: number;
      error?: string;
    };
    if (!res.ok || !data.snappedPath) {
      throw new Error(data.error || 'Unable to snap trail to streets.');
    }
    return data;
  }, []);

  const reverseGeocode = useCallback(
    async (
      lat: number,
      lng: number,
      deviceId?: string,
      useOsm = false
    ): Promise<ReverseGeocodeResult> => {
      const endpoint = useOsm ? '/api/osm/reverse-geocode' : '/api/maps/reverse-geocode';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat, lng, deviceId }),
      });
      const data = (await res.json()) as ReverseGeocodeResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to look up street address.');
      }
      return data;
    },
    []
  );

  return {
    devices,
    histories,
    connected,
    staleAfterMs,
    config,
    lastAck,
    socketError,
    pushLocation,
    registerDevice,
    removeDevice,
    clearHistory,
    snapToRoads,
    reverseGeocode,
  };
}
