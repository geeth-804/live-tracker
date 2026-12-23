import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, MapPin, Navigation, Square } from 'lucide-react';
import {
  formatCoords,
  formatHeadingCardinal,
  formatSpeed,
  slugifyDeviceId,
} from '../lib/geo';
import type { ReverseGeocodeResult } from '../types/tracking';
import type { PushLocationInput } from '../hooks/useTrackingSocket';

interface MobileBroadcasterProps {
  initialDeviceId: string;
  connected: boolean;
  hasMapsKey: boolean;
  onPushLocation: (payload: PushLocationInput) => Promise<{ ok: true; via: 'ws' | 'http' }>;
  onReverseGeocode: (
    lat: number,
    lng: number,
    deviceId?: string,
    useOsm?: boolean
  ) => Promise<ReverseGeocodeResult>;
  onBackToMap: () => void;
}

interface BatteryManagerLike {
  level: number;
}

export function MobileBroadcaster({
  initialDeviceId,
  connected,
  hasMapsKey,
  onPushLocation,
  onReverseGeocode,
  onBackToMap,
}: MobileBroadcasterProps) {
  const [deviceId, setDeviceId] = useState(initialDeviceId || 'mobile-1');
  const [label, setLabel] = useState(initialDeviceId ? initialDeviceId.replace(/-/g, ' ') : 'My Phone');
  const [consentChecked, setConsentChecked] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [keepAwake, setKeepAwake] = useState(true);
  const [lastCoords, setLastCoords] = useState<{
    lat: number;
    lng: number;
    speed: number | null;
    heading: number | null;
    accuracy: number | null;
    battery: number | null;
    timestamp: number;
  } | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [streetAddress, setStreetAddress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastGeocodeRef = useRef<{ lat: number; lng: number; time: number } | null>(null);

  const stopSharing = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    setIsSharing(false);
  }, []);

  useEffect(() => {
    return () => {
      stopSharing();
    };
  }, [stopSharing]);

  const startSharing = async () => {
    setError(null);
    if (!consentChecked) {
      setError('Please confirm location-sharing consent before starting.');
      return;
    }
    if (!('geolocation' in navigator)) {
      setError('Your browser does not support GPS geolocation.');
      return;
    }

    // Request Screen Wake Lock when available on mobile devices
    if (keepAwake && 'wakeLock' in navigator) {
      try {
        const nav = navigator as unknown as {
          wakeLock: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        wakeLockRef.current = await nav.wakeLock.request('screen');
      } catch {
        // Ignore if denied or unavailable
      }
    }

    const safeId = slugifyDeviceId(deviceId);
    setIsSharing(true);

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        let battery: number | null = null;
        try {
          const nav = navigator as unknown as {
            getBattery?: () => Promise<BatteryManagerLike>;
          };
          if (typeof nav.getBattery === 'function') {
            const bm = await nav.getBattery();
            battery = Math.round(bm.level * 100);
          }
        } catch {
          battery = null;
        }

        const speedKmh =
          pos.coords.speed !== null && Number.isFinite(pos.coords.speed)
            ? Number((pos.coords.speed * 3.6).toFixed(1))
            : null;
        const headingDeg =
          pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
            ? Math.round(pos.coords.heading)
            : null;

        const point = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          speed: speedKmh,
          heading: headingDeg,
          accuracy: pos.coords.accuracy ?? null,
          battery,
          timestamp: pos.timestamp || Date.now(),
        };

        setLastCoords(point);
        setError(null);

        try {
          await onPushLocation({
            deviceId: safeId,
            label: label.trim() || safeId,
            category: 'mobile',
            lat: point.lat,
            lng: point.lng,
            speed: point.speed,
            heading: point.heading,
            accuracy: point.accuracy,
            altitude: pos.coords.altitude ?? null,
            battery: point.battery,
            timestamp: point.timestamp,
            source: 'mobile',
          });
          setSentCount((c) => c + 1);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unable to send location.');
        }

        // Throttled reverse geocoding for current street name
        const last = lastGeocodeRef.current;
        const now = Date.now();
        const movedEnough =
          !last ||
          Math.abs(last.lat - point.lat) > 0.0005 ||
          Math.abs(last.lng - point.lng) > 0.0005 ||
          now - last.time > 30_000;

        if (movedEnough) {
          lastGeocodeRef.current = { lat: point.lat, lng: point.lng, time: now };
          onReverseGeocode(point.lat, point.lng, safeId, !hasMapsKey)
            .then((res) => {
              if (res.formattedAddress) setStreetAddress(res.formattedAddress);
            })
            .catch(() => {});
        }
      },
      (geoErr) => {
        setError(geoErr.message || 'Location access denied.');
        stopSharing();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 15_000,
      }
    );
  };

  return (
    <div className="min-h-dvh bg-slate-50 flex flex-col">
      <header className="h-14 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4">
        <span className="text-lg font-bold tracking-tight text-slate-900">
          Waypulse
        </span>
        <button
          type="button"
          onClick={onBackToMap}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Open Live Map</span>
        </button>
      </header>

      <main className="flex-1 w-full max-w-md mx-auto px-4 py-6 flex flex-col gap-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Mobile GPS Broadcaster
          </h1>
          <p className="text-sm text-slate-600 mt-1 leading-relaxed">
            Share this phone&apos;s live location to the Waypulse tracking map. You can pause or stop at any time.
          </p>
        </div>

        {/* Device setup fields */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div>
            <label htmlFor="mobile-label" className="text-xs font-medium text-slate-700 block mb-1">
              Display name
            </label>
            <input
              id="mobile-label"
              type="text"
              disabled={isSharing}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Alex iPhone"
              className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 disabled:opacity-60 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="mobile-id" className="text-xs font-medium text-slate-700 block mb-1">
              Device ID
            </label>
            <input
              id="mobile-id"
              type="text"
              disabled={isSharing}
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              placeholder="phone-alex"
              className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 disabled:opacity-60 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={keepAwake}
              onChange={(e) => setKeepAwake(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span className="text-xs text-slate-600 leading-snug">
              Keep screen awake while broadcasting GPS
            </span>
          </label>
        </div>

        {/* Explicit revocable consent (Google Maps ToS requirement) */}
        <label className="flex items-start gap-2.5 bg-white border border-slate-200 rounded-xl p-4 cursor-pointer">
          <input
            type="checkbox"
            checked={consentChecked}
            disabled={isSharing}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span className="text-xs text-slate-600 leading-relaxed">
            I consent to sharing my real-time GPS location with this Waypulse tracking session. This app integrates Google Maps features subject to the{' '}
            <a
              href="https://maps.google.com/help/terms_maps/?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-slate-800"
            >
              Google Maps End User Terms
            </a>
            . Consent can be revoked anytime by tapping Stop Sharing.
          </span>
        </label>

        {/* Big thumb-friendly Start / Stop button */}
        <button
          type="button"
          onClick={() => {
            if (isSharing) {
              stopSharing();
            } else {
              void startSharing();
            }
          }}
          className={`w-full min-h-[52px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm ${
            isSharing
              ? 'bg-red-600 text-white hover:bg-red-700'
              : 'bg-blue-600 text-white hover:bg-blue-700'
          }`}
        >
          {isSharing ? (
            <>
              <Square className="w-4 h-4 fill-current" />
              <span>Stop Sharing Location</span>
            </>
          ) : (
            <>
              <Navigation className="w-4 h-4" />
              <span>Start Live GPS Sharing</span>
            </>
          )}
        </button>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Live Telemetry Readout */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-900">
              {isSharing ? 'Broadcasting live' : 'Ready to broadcast'}
            </span>
            <span className="text-slate-500 tabular-nums">
              {connected ? 'Connected' : 'Reconnecting'} · {sentCount} updates sent
            </span>
          </div>

          {streetAddress && (
            <div className="flex items-start gap-2 text-xs text-slate-700 pt-2 border-t border-slate-100">
              <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
              <span>{streetAddress}</span>
            </div>
          )}

          {lastCoords ? (
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
              <div>
                <div className="text-slate-500">Coordinates</div>
                <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                  {formatCoords(lastCoords.lat, lastCoords.lng, 5)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Speed</div>
                <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                  {formatSpeed(lastCoords.speed)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Heading</div>
                <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                  {formatHeadingCardinal(lastCoords.heading)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Accuracy / Battery</div>
                <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                  {lastCoords.accuracy !== null ? `±${Math.round(lastCoords.accuracy)} m` : '--'}
                  {' · '}
                  {lastCoords.battery !== null ? `${lastCoords.battery}%` : '--'}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
              No GPS reading captured yet. Tap Start Live GPS Sharing to begin.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
