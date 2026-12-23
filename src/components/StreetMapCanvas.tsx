import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  APILoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Crosshair,
  ExternalLink,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Route,
  Smartphone,
} from 'lucide-react';
import { OpenStreetMapView } from './OpenStreetMapView';
import {
  formatCoords,
  formatDistance,
  formatHeadingCardinal,
  formatRelativeTime,
  formatSpeed,
  getDeviceStatus,
} from '../lib/geo';
import type {
  LocationPoint,
  NearbyPlace,
  RouteSummary,
  TrackedDevice,
} from '../types/tracking';

interface StreetMapCanvasProps {
  hasMapsKey: boolean;
  devices: TrackedDevice[];
  histories: Record<string, LocationPoint[]>;
  selectedDeviceId: string | null;
  followSelected: boolean;
  showTrails: boolean;
  places: NearbyPlace[];
  selectedPlace: NearbyPlace | null;
  routeOrigin: { lat: number; lng: number } | null;
  routeDestination: NearbyPlace | null;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING';
  staleAfterMs: number;
  now: number;
  focusRequest: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  onSelectDevice: (deviceId: string) => void;
  onSelectPlace: (place: NearbyPlace | null) => void;
  onRouteToPlace: (place: NearbyPlace) => void;
  onToggleFollow: () => void;
  onMapCenterChange: (center: { lat: number; lng: number }) => void;
  onRouteSummary: (summary: RouteSummary | null) => void;
  onOpenApiPanel: () => void;
}

const DEFAULT_CENTER = { lat: 37.7749, lng: -122.4194 };

function DeviceMarker({
  device,
  isSelected,
  staleAfterMs,
  now,
  onClick,
  onRouteOpen,
}: {
  device: TrackedDevice;
  isSelected: boolean;
  staleAfterMs: number;
  now: number;
  onClick: () => void;
  onRouteOpen: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);

  const loc = device.lastLocation;
  if (!loc) return null;

  const status = getDeviceStatus(device.updatedAt, true, staleAfterMs, now);
  const rotation = loc.heading ?? 0;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: loc.lat, lng: loc.lng }}
        zIndex={isSelected ? 30 : 20}
        title={`${device.label} (${formatCoords(loc.lat, loc.lng)})`}
        onClick={() => {
          onClick();
          setInfoOpen(true);
        }}
      >
        <div
          className="relative flex items-center justify-center cursor-pointer"
          style={{ width: isSelected ? 40 : 32, height: isSelected ? 40 : 32 }}
        >
          <span
            className="absolute inset-0 rounded-full opacity-20"
            style={{ backgroundColor: device.color }}
          />
          <div
            className="relative flex items-center justify-center rounded-full shadow-md border-2 border-white transition-transform duration-200"
            style={{
              width: isSelected ? 28 : 22,
              height: isSelected ? 28 : 22,
              backgroundColor: status === 'idle' ? '#64748B' : device.color,
            }}
          >
            {loc.heading !== null ? (
              <svg
                viewBox="0 0 24 24"
                className="w-3.5 h-3.5 text-white"
                style={{ transform: `rotate(${rotation}deg)` }}
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 3l6.5 16-6.5-3.8L5.5 19 12 3z" />
              </svg>
            ) : (
              <span className="w-2 h-2 rounded-full bg-white" />
            )}
          </div>
          {isSelected && (
            <div className="absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap bg-slate-900 text-white text-[10px] font-medium px-1.5 py-0.5 rounded shadow">
              {device.label}
            </div>
          )}
        </div>
      </AdvancedMarker>

      {infoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={() => setInfoOpen(false)}
        >
          <div className="text-slate-900 p-0.5 space-y-1.5">
            <div className="font-semibold text-sm">{device.label}</div>
            <div className="text-xs text-slate-500">
              {status === 'live' ? 'Live' : 'Idle'} · {formatRelativeTime(device.updatedAt, now)} · {loc.source}
            </div>
            {device.address && (
              <div className="text-xs text-slate-700 leading-snug">
                {device.address}
              </div>
            )}
            <div className="font-mono text-[11px] text-slate-600 tabular-nums">
              {formatCoords(loc.lat, loc.lng, 6)}
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-700 pt-1 border-t border-slate-100 tabular-nums">
              <span>{formatSpeed(loc.speed)}</span>
              <span>{formatHeadingCardinal(loc.heading)}</span>
              {loc.battery !== null && <span>{Math.round(loc.battery)}%</span>}
            </div>
            <button
              type="button"
              onClick={() => {
                setInfoOpen(false);
                onRouteOpen();
              }}
              className="mt-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
            >
              Find nearby places &amp; route
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function PlaceMarker({
  place,
  isSelected,
  onSelect,
  onRouteHere,
}: {
  place: NearbyPlace;
  isSelected: boolean;
  onSelect: () => void;
  onRouteHere: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: place.lat, lng: place.lng }}
        zIndex={isSelected ? 25 : 10}
        title={place.name}
        onClick={onSelect}
      >
        <div
          className={`flex items-center justify-center rounded-full border-2 border-white shadow cursor-pointer transition-transform duration-150 ${
            isSelected
              ? 'w-8 h-8 bg-slate-900 text-white scale-110'
              : 'w-6 h-6 bg-white text-slate-800 hover:scale-110'
          }`}
        >
          <MapPin className={isSelected ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
        </div>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={() => onSelect()}
        >
          <div className="p-0.5 space-y-1.5 text-slate-900">
            <div className="font-semibold text-sm leading-snug">{place.name}</div>
            <div className="text-xs text-slate-500">
              {place.typeLabel}
              {place.rating !== null ? ` · ${place.rating.toFixed(1)}` : ''}
              {place.openNow === true ? ' · Open' : place.openNow === false ? ' · Closed' : ''}
            </div>
            {place.address && (
              <div className="text-xs text-slate-700 leading-snug">{place.address}</div>
            )}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onRouteHere}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                <Route className="w-3.5 h-3.5" />
                Route here
              </button>
              {place.googleMapsUri && (
                <a
                  href={place.googleMapsUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
                >
                  <ExternalLink className="w-3 h-3" />
                  Google Maps
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

/** Imperative trail polylines + accuracy ring stored strictly in refs */
function DeviceTrailsAndAccuracy({
  devices,
  histories,
  selectedDeviceId,
  showTrails,
}: {
  devices: TrackedDevice[];
  histories: Record<string, LocationPoint[]>;
  selectedDeviceId: string | null;
  showTrails: boolean;
}) {
  const map = useMap();
  const polylinesRef = useRef<Record<string, google.maps.Polyline>>({});
  const snappedPolylinesRef = useRef<Record<string, google.maps.Polyline>>({});
  const accuracyCircleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map) return;

    const activeIds: Record<string, boolean> = {};

    devices.forEach((device) => {
      activeIds[device.id] = true;
      const pts = histories[device.id] ?? [];

      // Raw GPS breadcrumb trail
      if (showTrails && pts.length >= 2) {
        const path = pts.map((p) => ({ lat: p.lat, lng: p.lng }));
        if (!polylinesRef.current[device.id]) {
          polylinesRef.current[device.id] = new google.maps.Polyline({
            map,
            path,
            geodesic: true,
            strokeColor: device.color,
            strokeOpacity: device.snappedPath?.length ? 0.3 : 0.85,
            strokeWeight: device.id === selectedDeviceId ? 4 : 2.5,
          });
        } else {
          polylinesRef.current[device.id].setOptions({
            map,
            path,
            strokeColor: device.color,
            strokeOpacity: device.snappedPath?.length ? 0.3 : 0.85,
            strokeWeight: device.id === selectedDeviceId ? 4 : 2.5,
          });
        }
      } else if (polylinesRef.current[device.id]) {
        polylinesRef.current[device.id].setMap(null);
        delete polylinesRef.current[device.id];
      }

      // Roads API snapped street geometry trail
      if (showTrails && device.snappedPath && device.snappedPath.length >= 2) {
        if (!snappedPolylinesRef.current[device.id]) {
          snappedPolylinesRef.current[device.id] = new google.maps.Polyline({
            map,
            path: device.snappedPath,
            geodesic: true,
            strokeColor: device.color,
            strokeOpacity: 0.95,
            strokeWeight: 5,
          });
        } else {
          snappedPolylinesRef.current[device.id].setOptions({
            map,
            path: device.snappedPath,
            strokeColor: device.color,
          });
        }
      } else if (snappedPolylinesRef.current[device.id]) {
        snappedPolylinesRef.current[device.id].setMap(null);
        delete snappedPolylinesRef.current[device.id];
      }
    });

    // Clean up removed devices
    Object.keys(polylinesRef.current).forEach((id) => {
      if (!activeIds[id]) {
        polylinesRef.current[id].setMap(null);
        delete polylinesRef.current[id];
      }
    });
    Object.keys(snappedPolylinesRef.current).forEach((id) => {
      if (!activeIds[id]) {
        snappedPolylinesRef.current[id].setMap(null);
        delete snappedPolylinesRef.current[id];
      }
    });

    // Accuracy circle around selected device
    const selected = devices.find((d) => d.id === selectedDeviceId);
    const loc = selected?.lastLocation;
    if (selected && loc && loc.accuracy && loc.accuracy > 5 && loc.accuracy < 5000) {
      if (!accuracyCircleRef.current) {
        accuracyCircleRef.current = new google.maps.Circle({
          map,
          center: { lat: loc.lat, lng: loc.lng },
          radius: loc.accuracy,
          fillColor: selected.color,
          fillOpacity: 0.1,
          strokeColor: selected.color,
          strokeOpacity: 0.35,
          strokeWeight: 1,
          clickable: false,
        });
      } else {
        accuracyCircleRef.current.setOptions({
          map,
          center: { lat: loc.lat, lng: loc.lng },
          radius: loc.accuracy,
          fillColor: selected.color,
          strokeColor: selected.color,
        });
      }
    } else if (accuracyCircleRef.current) {
      accuracyCircleRef.current.setMap(null);
    }
  }, [map, devices, histories, selectedDeviceId, showTrails]);

  useEffect(() => {
    return () => {
      Object.values(polylinesRef.current).forEach((p) => p.setMap(null));
      Object.values(snappedPolylinesRef.current).forEach((p) => p.setMap(null));
      accuracyCircleRef.current?.setMap(null);
      polylinesRef.current = {};
      snappedPolylinesRef.current = {};
      accuracyCircleRef.current = null;
    };
  }, []);

  return null;
}

/** Modern Routes API layer using routesLib.Route.computeRoutes() */
function LiveRouteLayer({
  origin,
  destination,
  travelMode,
  onRouteSummary,
}: {
  origin: { lat: number; lng: number } | null;
  destination: NearbyPlace | null;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING';
  onRouteSummary: (summary: RouteSummary | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
  } | null>(null);
  const onRouteSummaryRef = useRef(onRouteSummary);
  const destinationNameRef = useRef(destination?.name ?? '');
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);

  useEffect(() => {
    onRouteSummaryRef.current = onRouteSummary;
    destinationNameRef.current = destination?.name ?? '';
    originRef.current = origin;
    destinationRef.current = destination;
  });

  const originKey = origin ? `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}` : '';
  const destKey = destination ? `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}` : '';

  useEffect(() => {
    if (!originKey || !destKey) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onRouteSummaryRef.current(null);
      return;
    }

    if (!map || !routesLib || !originRef.current || !destinationRef.current) return;

    const requestKey = `${originKey}->${destKey}:${travelMode}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      activePromise = routesLib.Route.computeRoutes({
        origin: { lat: originRef.current.lat, lng: originRef.current.lng },
        destination: {
          lat: destinationRef.current.lat,
          lng: destinationRef.current.lng,
        },
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;

        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          onRouteSummaryRef.current(null);
          return;
        }

        const newLines = primaryRoute.createPolylines();
        newLines.forEach((line: google.maps.Polyline) => {
          line.setOptions({
            strokeColor: '#1D4ED8',
            strokeOpacity: 0.9,
            strokeWeight: 6,
          });
          line.setMap(map);
        });
        polylinesRef.current = newLines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 64);
        }

        onRouteSummaryRef.current({
          distanceMeters: primaryRoute.distanceMeters ?? 0,
          durationMillis: primaryRoute.durationMillis ?? 0,
          destinationName: destinationNameRef.current,
          travelMode,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;
        console.error('Route computation failed:', err);
        onRouteSummaryRef.current(null);
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey, travelMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

/** Handles camera follow, focus requests, fit all, traffic layer, and map type */
function MapController({
  devices,
  selectedDeviceId,
  followSelected,
  showTraffic,
  mapTypeId,
  focusRequest,
  fitAllNonce,
  onMapCenterChange,
}: {
  devices: TrackedDevice[];
  selectedDeviceId: string | null;
  followSelected: boolean;
  showTraffic: boolean;
  mapTypeId: 'roadmap' | 'hybrid';
  focusRequest: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  fitAllNonce: number;
  onMapCenterChange: (center: { lat: number; lng: number }) => void;
}) {
  const map = useMap();
  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const lastFocusNonceRef = useRef<number>(0);
  const lastFitAllNonceRef = useRef<number>(0);
  const onCenterRef = useRef(onMapCenterChange);
  useEffect(() => {
    onCenterRef.current = onMapCenterChange;
  });

  // Map type toggle
  useEffect(() => {
    if (map) {
      map.setMapTypeId(mapTypeId);
    }
  }, [map, mapTypeId]);

  // Traffic layer toggle
  useEffect(() => {
    if (!map) return;
    if (showTraffic) {
      if (!trafficLayerRef.current) {
        trafficLayerRef.current = new google.maps.TrafficLayer();
      }
      trafficLayerRef.current.setMap(map);
    } else if (trafficLayerRef.current) {
      trafficLayerRef.current.setMap(null);
    }
    return () => {
      trafficLayerRef.current?.setMap(null);
    };
  }, [map, showTraffic]);

  // Report map center on idle
  useEffect(() => {
    if (!map) return;
    const listener = map.addListener('idle', () => {
      const c = map.getCenter();
      if (c) {
        onCenterRef.current({ lat: c.lat(), lng: c.lng() });
      }
    });
    return () => {
      listener.remove();
    };
  }, [map]);

  // Follow selected live device
  const selectedDevice = devices.find((d) => d.id === selectedDeviceId);
  const selLat = selectedDevice?.lastLocation?.lat;
  const selLng = selectedDevice?.lastLocation?.lng;

  useEffect(() => {
    if (!map || !followSelected || selLat === undefined || selLng === undefined) return;
    map.panTo({ lat: selLat, lng: selLng });
  }, [map, followSelected, selLat, selLng]);

  // Explicit focus requests (place search, device click)
  useEffect(() => {
    if (!map || !focusRequest || focusRequest.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusRequest.nonce;
    map.panTo({ lat: focusRequest.lat, lng: focusRequest.lng });
    if (focusRequest.zoom) {
      map.setZoom(focusRequest.zoom);
    }
  }, [map, focusRequest]);

  // Fit all devices in bounds
  useEffect(() => {
    if (!map || fitAllNonce === 0 || fitAllNonce === lastFitAllNonceRef.current) return;
    lastFitAllNonceRef.current = fitAllNonce;
    const withLoc = devices.filter((d) => d.lastLocation);
    if (withLoc.length === 0) return;
    if (withLoc.length === 1) {
      map.panTo({ lat: withLoc[0].lastLocation!.lat, lng: withLoc[0].lastLocation!.lng });
      map.setZoom(15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    withLoc.forEach((d) => {
      bounds.extend({ lat: d.lastLocation!.lat, lng: d.lastLocation!.lng });
    });
    map.fitBounds(bounds, 72);
  }, [map, devices, fitAllNonce]);

  return null;
}

/** Honest coordinate radar fallback when VITE_GOOGLE_MAPS_API_KEY is not active */
function CoordinateRadarFallback({
  devices,
  histories,
  selectedDeviceId,
  staleAfterMs,
  now,
  reason,
  onSelectDevice,
  onOpenApiPanel,
}: {
  devices: TrackedDevice[];
  histories: Record<string, LocationPoint[]>;
  selectedDeviceId: string | null;
  staleAfterMs: number;
  now: number;
  reason: 'missing-key' | 'auth-error';
  onSelectDevice: (id: string) => void;
  onOpenApiPanel: () => void;
}) {
  const located = useMemo(
    () => devices.filter((d) => d.lastLocation !== null),
    [devices]
  );

  // Project real GPS points into a clean SVG viewport without fabricating street tiles
  const projected = useMemo(() => {
    const allPts: Array<{ lat: number; lng: number }> = [];
    located.forEach((d) => {
      if (d.lastLocation) allPts.push({ lat: d.lastLocation.lat, lng: d.lastLocation.lng });
      (histories[d.id] ?? []).forEach((p) => allPts.push({ lat: p.lat, lng: p.lng }));
    });
    if (allPts.length === 0) return null;

    let minLat = allPts[0].lat;
    let maxLat = allPts[0].lat;
    let minLng = allPts[0].lng;
    let maxLng = allPts[0].lng;
    allPts.forEach((p) => {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    });

    const latSpan = Math.max(maxLat - minLat, 0.004);
    const lngSpan = Math.max(maxLng - minLng, 0.004);
    const pad = 0.25;
    const w = 1000;
    const h = 600;

    const toXY = (lat: number, lng: number) => ({
      x: ((lng - (minLng - lngSpan * pad)) / (lngSpan * (1 + pad * 2))) * w,
      y: (1 - (lat - (minLat - latSpan * pad)) / (latSpan * (1 + pad * 2))) * h,
    });

    return { toXY, w, h, minLat, maxLat, minLng, maxLng };
  }, [located, histories]);

  return (
    <div className="relative w-full h-full bg-slate-100 overflow-hidden flex flex-col">
      {/* Subtle coordinate grid */}
      <div
        className="absolute inset-0 opacity-60 pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Top honest banner */}
      <div className="relative z-10 m-4 self-center max-w-lg bg-white border border-slate-200 rounded-xl shadow-sm px-4 py-3 text-center">
        <p className="text-sm font-semibold text-slate-900">
          {reason === 'auth-error'
            ? 'Google Maps authentication failed'
            : 'Enable Google Maps for streets and real-world places'}
        </p>
        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
          {reason === 'auth-error'
            ? 'Verify that your Google Maps API key is active and restricted to this domain. Live GPS tracking via API and mobile continues below.'
            : 'Finish enabling Google Maps in the setup dialog to load live street tiles, place search, road snapping, and routes. Your live mobile GPS API stream works right now.'}
        </p>
        <div className="mt-2.5 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenApiPanel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Connect mobile / API
          </button>
        </div>
      </div>

      {/* Real live coordinate trail canvas */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-6">
        {located.length === 0 ? (
          <div className="text-center max-w-sm">
            <Navigation className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700">Waiting for live GPS coordinates</p>
            <p className="text-xs text-slate-500 mt-1">
              Click <strong>Track This Device</strong> in the top bar, scan the mobile QR code, or send coordinates to <code className="font-mono text-slate-700">POST /api/locations</code>.
            </p>
          </div>
        ) : (
          projected && (
            <svg
              viewBox={`0 0 ${projected.w} ${projected.h}`}
              className="w-full h-full max-w-4xl max-h-[520px]"
              role="img"
              aria-label="Live GPS coordinate plot"
            >
              {located.map((device) => {
                const trail = histories[device.id] ?? [];
                if (trail.length < 2) return null;
                const d = trail
                  .map((p, idx) => {
                    const pt = projected.toXY(p.lat, p.lng);
                    return `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <path
                    key={`trail-${device.id}`}
                    d={d}
                    fill="none"
                    stroke={device.color}
                    strokeWidth={device.id === selectedDeviceId ? 4 : 2.5}
                    strokeOpacity={0.7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}

              {located.map((device) => {
                const loc = device.lastLocation!;
                const pt = projected.toXY(loc.lat, loc.lng);
                const status = getDeviceStatus(device.updatedAt, true, staleAfterMs, now);
                const isSel = device.id === selectedDeviceId;
                return (
                  <g
                    key={device.id}
                    transform={`translate(${pt.x}, ${pt.y})`}
                    className="cursor-pointer"
                    onClick={() => onSelectDevice(device.id)}
                  >
                    <circle
                      r={isSel ? 20 : 14}
                      fill={device.color}
                      fillOpacity={0.16}
                    />
                    <circle
                      r={isSel ? 9 : 7}
                      fill={status === 'idle' ? '#64748B' : device.color}
                      stroke="#FFFFFF"
                      strokeWidth={2.5}
                    />
                    <text
                      y={-18}
                      textAnchor="middle"
                      className="fill-slate-900 font-semibold"
                      style={{ fontSize: 13 }}
                    >
                      {device.label}
                    </text>
                    <text
                      y={26}
                      textAnchor="middle"
                      className="fill-slate-500 font-mono"
                      style={{ fontSize: 10 }}
                    >
                      {formatCoords(loc.lat, loc.lng, 4)} · {formatDistance(device.totalDistanceMeters)}
                    </text>
                  </g>
                );
              })}
            </svg>
          )
        )}
      </div>
    </div>
  );
}

function LoadedGoogleMap({
  devices,
  histories,
  selectedDeviceId,
  followSelected,
  showTrails,
  places,
  selectedPlace,
  routeOrigin,
  routeDestination,
  travelMode,
  staleAfterMs,
  now,
  focusRequest,
  onSelectDevice,
  onSelectPlace,
  onRouteToPlace,
  onToggleFollow,
  onMapCenterChange,
  onRouteSummary,
  onOpenApiPanel,
}: StreetMapCanvasProps) {
  const apiStatus = useApiLoadingStatus();
  const [showTraffic, setShowTraffic] = useState(false);
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [fitAllNonce, setFitAllNonce] = useState(0);

  const handlePlaceSelect = useCallback(
    (place: NearbyPlace) => {
      onSelectPlace(selectedPlace?.id === place.id ? null : place);
    },
    [selectedPlace, onSelectPlace]
  );

  if (apiStatus === APILoadingStatus.AUTH_FAILURE || apiStatus === APILoadingStatus.FAILED) {
    return (
      <CoordinateRadarFallback
        devices={devices}
        histories={histories}
        selectedDeviceId={selectedDeviceId}
        staleAfterMs={staleAfterMs}
        now={now}
        reason="auth-error"
        onSelectDevice={onSelectDevice}
        onOpenApiPanel={onOpenApiPanel}
      />
    );
  }

  return (
    <div className="relative w-full h-full">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={DEFAULT_CENTER}
        defaultZoom={15}
        gestureHandling="greedy"
        disableDefaultUI={false}
        mapTypeControl={false}
        streetViewControl={true}
        fullscreenControl={false}
        zoomControl={true}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <MapController
          devices={devices}
          selectedDeviceId={selectedDeviceId}
          followSelected={followSelected}
          showTraffic={showTraffic}
          mapTypeId={mapTypeId}
          focusRequest={focusRequest}
          fitAllNonce={fitAllNonce}
          onMapCenterChange={onMapCenterChange}
        />

        <DeviceTrailsAndAccuracy
          devices={devices}
          histories={histories}
          selectedDeviceId={selectedDeviceId}
          showTrails={showTrails}
        />

        <LiveRouteLayer
          origin={routeOrigin}
          destination={routeDestination}
          travelMode={travelMode}
          onRouteSummary={onRouteSummary}
        />

        {places.map((place) => (
          <PlaceMarker
            key={place.id}
            place={place}
            isSelected={selectedPlace?.id === place.id}
            onSelect={() => handlePlaceSelect(place)}
            onRouteHere={() => onRouteToPlace(place)}
          />
        ))}

        {devices.map((device) => (
          <DeviceMarker
            key={device.id}
            device={device}
            isSelected={device.id === selectedDeviceId}
            staleAfterMs={staleAfterMs}
            now={now}
            onClick={() => onSelectDevice(device.id)}
            onRouteOpen={() => onSelectDevice(device.id)}
          />
        ))}
      </GoogleMap>

      {/* Compact floating map controls */}
      <div className="absolute right-3 top-3 z-10 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={onToggleFollow}
          title={followSelected ? 'Stop following device' : 'Follow selected device'}
          aria-label={followSelected ? 'Stop following device' : 'Follow selected device'}
          className={`w-9 h-9 rounded-lg border shadow-sm flex items-center justify-center transition-colors ${
            followSelected
              ? 'bg-blue-600 text-white border-blue-600'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          {followSelected ? (
            <LocateFixed className="w-4 h-4" />
          ) : (
            <Crosshair className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setFitAllNonce((n) => n + 1)}
          title="Fit all tracked devices"
          aria-label="Fit all tracked devices"
          className="w-9 h-9 rounded-lg bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm flex items-center justify-center transition-colors"
        >
          <Maximize2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setShowTraffic((v) => !v)}
          title={showTraffic ? 'Hide live traffic' : 'Show live traffic'}
          aria-label={showTraffic ? 'Hide live traffic' : 'Show live traffic'}
          className={`w-9 h-9 rounded-lg border shadow-sm flex items-center justify-center transition-colors ${
            showTraffic
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Layers className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setMapTypeId((m) => (m === 'roadmap' ? 'hybrid' : 'roadmap'))}
          title={mapTypeId === 'roadmap' ? 'Switch to satellite view' : 'Switch to street map'}
          className="h-9 px-2.5 rounded-lg bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm text-[11px] font-semibold transition-colors whitespace-nowrap"
        >
          {mapTypeId === 'roadmap' ? 'Satellite' : 'Streets'}
        </button>
      </div>
    </div>
  );
}

export function StreetMapCanvas(props: StreetMapCanvasProps) {
  if (!props.hasMapsKey) {
    return (
      <OpenStreetMapView
        devices={props.devices}
        histories={props.histories}
        selectedDeviceId={props.selectedDeviceId}
        followSelected={props.followSelected}
        showTrails={props.showTrails}
        places={props.places}
        selectedPlace={props.selectedPlace}
        routeOrigin={props.routeOrigin}
        routeDestination={props.routeDestination}
        travelMode={props.travelMode}
        staleAfterMs={props.staleAfterMs}
        now={props.now}
        focusRequest={props.focusRequest}
        onSelectDevice={props.onSelectDevice}
        onSelectPlace={props.onSelectPlace}
        onRouteToPlace={props.onRouteToPlace}
        onToggleFollow={props.onToggleFollow}
        onMapCenterChange={props.onMapCenterChange}
        onRouteSummary={props.onRouteSummary}
        onOpenApiPanel={props.onOpenApiPanel}
        notice="Showing OpenStreetMap streets & places · Enable Google Maps in Settings to switch"
      />
    );
  }

  return <LoadedGoogleMap {...props} />;
}
