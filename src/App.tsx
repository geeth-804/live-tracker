import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Code2, MapPin, Navigation, Smartphone } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { StreetMapCanvas } from './components/StreetMapCanvas';
import { PlaceSearchBar } from './components/PlaceSearchBar';
import { DevicesPanel } from './components/DevicesPanel';
import { PlacesPanel } from './components/PlacesPanel';
import { ApiMobilePanel } from './components/ApiMobilePanel';
import { TelemetryBar } from './components/TelemetryBar';
import { MobileBroadcaster } from './components/MobileBroadcaster';
import { useTrackingSocket } from './hooks/useTrackingSocket';
import { formatCoords, haversineMeters, slugifyDeviceId } from './lib/geo';
import type {
  NavTab,
  NearbyPlace,
  ReverseGeocodeResult,
  RouteSummary,
} from './types/tracking';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim();
const DEFAULT_CENTER = { lat: 37.7749, lng: -122.4194 };

function getInitialUrlState(): { mode: 'dashboard' | 'mobile'; deviceId: string } {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') === 'mobile' ? 'mobile' : 'dashboard';
  const rawDevice = params.get('device') ?? '';
  return {
    mode,
    deviceId: rawDevice ? slugifyDeviceId(rawDevice) : 'mobile-1',
  };
}

function getOrCreateBrowserDeviceId(): string {
  try {
    const existing = window.localStorage.getItem('waypulse_browser_device_id');
    if (existing) return existing;
    const generated = `device-${Math.random().toString(36).slice(2, 7)}`;
    window.localStorage.setItem('waypulse_browser_device_id', generated);
    return generated;
  } catch {
    return 'browser-tracker';
  }
}

export default function App() {
  const initialUrl = useMemo(getInitialUrlState, []);
  const [viewMode, setViewMode] = useState<'dashboard' | 'mobile'>(initialUrl.mode);
  const [pairDeviceId, setPairDeviceId] = useState(initialUrl.deviceId);
  const [activeTab, setActiveTab] = useState<NavTab>('map');

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [followSelected, setFollowSelected] = useState(true);
  const [showTrails, setShowTrails] = useState(true);
  const [showTelemetryBar, setShowTelemetryBar] = useState(true);
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number }>(DEFAULT_CENTER);
  const [focusRequest, setFocusRequest] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    nonce: number;
  } | null>(null);

  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<NearbyPlace | null>(null);
  const [routeDestination, setRouteDestination] = useState<NearbyPlace | null>(null);
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'WALKING' | 'BICYCLING'>('DRIVING');
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);

  const [geocode, setGeocode] = useState<ReverseGeocodeResult | null>(null);
  const lastGeocodeRef = useRef<{ deviceId: string; lat: number; lng: number; at: number } | null>(null);

  // Browser live GPS tracking state (100% real navigator.geolocation)
  const [isTrackingSelf, setIsTrackingSelf] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const selfDeviceIdRef = useRef<string>(getOrCreateBrowserDeviceId());

  // 1-second UI tick purely to keep relative timestamps ("5s ago") accurate
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const {
    devices,
    histories,
    connected,
    staleAfterMs,
    config,
    pushLocation,
    registerDevice,
    removeDevice,
    clearHistory,
    snapToRoads,
    reverseGeocode,
  } = useTrackingSocket();

  const hasMapsKey = Boolean(MAPS_API_KEY);
  const hasServerGeocode = Boolean(config?.hasServerMapsKey || hasMapsKey);

  // Auto-select first device when one arrives and none is selected
  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices[0].id);
    } else if (
      selectedDeviceId &&
      devices.length > 0 &&
      !devices.some((d) => d.id === selectedDeviceId)
    ) {
      setSelectedDeviceId(devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? null,
    [devices, selectedDeviceId]
  );

  // Throttled reverse geocoding for the selected device's real street address
  useEffect(() => {
    const loc = selectedDevice?.lastLocation;
    if (!selectedDevice || !loc) {
      setGeocode(null);
      return;
    }

    const last = lastGeocodeRef.current;
    const movedMeters = last
      ? haversineMeters(last.lat, last.lng, loc.lat, loc.lng)
      : Infinity;
    const sameDevice = last?.deviceId === selectedDevice.id;
    const elapsedMs = last ? Date.now() - last.at : Infinity;

    if (sameDevice && movedMeters < 45 && elapsedMs < 30_000) {
      return;
    }

    let cancelled = false;
    lastGeocodeRef.current = {
      deviceId: selectedDevice.id,
      lat: loc.lat,
      lng: loc.lng,
      at: Date.now(),
    };

    reverseGeocode(loc.lat, loc.lng, selectedDevice.id, !hasServerGeocode)
      .then((res) => {
        if (!cancelled) setGeocode(res);
      })
      .catch(() => {
        // Ignore transient reverse-geocoding errors
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedDevice?.id,
    selectedDevice?.lastLocation?.lat,
    selectedDevice?.lastLocation?.lng,
    hasServerGeocode,
    reverseGeocode,
  ]);

  const stopTrackingSelf = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTrackingSelf(false);
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const toggleTrackSelf = useCallback(() => {
    if (isTrackingSelf) {
      stopTrackingSelf();
      return;
    }
    setGpsError(null);
    if (!('geolocation' in navigator)) {
      setGpsError('Geolocation is not supported in this browser.');
      return;
    }

    const deviceId = selfDeviceIdRef.current;
    setSelectedDeviceId(deviceId);
    setShowTelemetryBar(true);
    setFollowSelected(true);
    setIsTrackingSelf(true);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const speedKmh =
          pos.coords.speed !== null && Number.isFinite(pos.coords.speed)
            ? Number((pos.coords.speed * 3.6).toFixed(1))
            : null;
        const headingDeg =
          pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
            ? Math.round(pos.coords.heading)
            : null;

        void pushLocation({
          deviceId,
          label: 'This Device',
          category: 'mobile',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          speed: speedKmh,
          heading: headingDeg,
          accuracy: pos.coords.accuracy ?? null,
          altitude: pos.coords.altitude ?? null,
          timestamp: pos.timestamp || Date.now(),
          source: 'browser',
        }).catch((err) => {
          setGpsError(err instanceof Error ? err.message : 'Unable to send GPS update.');
        });
      },
      (err) => {
        setGpsError(err.message || 'Location permission denied.');
        stopTrackingSelf();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 15_000,
      }
    );
  }, [isTrackingSelf, stopTrackingSelf, pushLocation]);

  const handleSelectDevice = useCallback(
    (id: string) => {
      setSelectedDeviceId(id);
      setShowTelemetryBar(true);
      const found = devices.find((d) => d.id === id);
      if (found?.lastLocation) {
        setFocusRequest({
          lat: found.lastLocation.lat,
          lng: found.lastLocation.lng,
          zoom: 16,
          nonce: Date.now(),
        });
      }
    },
    [devices]
  );

  const handleSearchPlaceSelect = useCallback((place: NearbyPlace) => {
    setSelectedPlace(place);
    setPlaces((prev) => {
      const exists = prev.some((p) => p.id === place.id);
      return exists ? prev : [place, ...prev.slice(0, 14)];
    });
    setFollowSelected(false);
    setFocusRequest({
      lat: place.lat,
      lng: place.lng,
      zoom: 16,
      nonce: Date.now(),
    });
  }, []);

  const handleRouteToPlace = useCallback(
    (place: NearbyPlace) => {
      setSelectedPlace(place);
      setRouteDestination(place);
      setShowTelemetryBar(true);
      setFollowSelected(false);
    },
    []
  );

  const handleOpenMobileMode = useCallback((deviceId: string) => {
    const safeId = slugifyDeviceId(deviceId);
    setPairDeviceId(safeId);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('mode', 'mobile');
    nextUrl.searchParams.set('device', safeId);
    window.history.pushState({}, '', nextUrl.toString());
    setViewMode('mobile');
  }, []);

  const handleBackToMap = useCallback(() => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete('mode');
    window.history.pushState({}, '', nextUrl.toString());
    setViewMode('dashboard');
  }, []);

  const searchCenter = selectedDevice?.lastLocation
    ? { lat: selectedDevice.lastLocation.lat, lng: selectedDevice.lastLocation.lng }
    : mapCenter;

  const searchCenterLabel = selectedDevice?.lastLocation
    ? selectedDevice.label
    : formatCoords(mapCenter.lat, mapCenter.lng, 3);

  const routeOrigin = routeDestination
    ? selectedDevice?.lastLocation
      ? { lat: selectedDevice.lastLocation.lat, lng: selectedDevice.lastLocation.lng }
      : mapCenter
    : null;

  if (viewMode === 'mobile') {
    return (
      <MobileBroadcaster
        initialDeviceId={pairDeviceId}
        connected={connected}
        hasMapsKey={hasServerGeocode}
        onPushLocation={pushLocation}
        onReverseGeocode={reverseGeocode}
        onBackToMap={handleBackToMap}
      />
    );
  }

  const workspace = (
    <div className="h-dvh w-full flex flex-col bg-slate-50 overflow-hidden">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        isTrackingSelf={isTrackingSelf}
        onToggleTrackSelf={toggleTrackSelf}
      />

      {gpsError && (
        <div
          role="alert"
          className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-700 flex items-center justify-between gap-3 shrink-0"
        >
          <span>{gpsError}</span>
          <button
            type="button"
            onClick={() => setGpsError(null)}
            className="font-semibold underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Docked Side Panel (shown on desktop, or when non-map tab active on mobile) */}
        <aside
          className={`bg-white border-b md:border-b-0 md:border-r border-slate-200 shrink-0 flex flex-col min-h-0 overflow-hidden ${
            activeTab === 'map'
              ? 'hidden md:flex md:w-[360px] lg:w-[380px]'
              : 'w-full h-[52%] md:h-auto md:w-[360px] lg:w-[380px]'
          }`}
        >
        {/* Real Street & Place Search Bar */}
          <div className="p-3 border-b border-slate-200 shrink-0">
            <PlaceSearchBar
              hasMapsKey={hasMapsKey}
              biasCenter={searchCenter}
              onPlaceSelect={handleSearchPlaceSelect}
            />
          </div>

          {/* Panel Body */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'places' ? (
              <PlacesPanel
                hasMapsKey={hasMapsKey}
                searchCenter={searchCenter}
                searchCenterLabel={searchCenterLabel}
                places={places}
                selectedPlaceId={selectedPlace?.id ?? null}
                travelMode={travelMode}
                onTravelModeChange={setTravelMode}
                onPlacesChange={setPlaces}
                onSelectPlace={(place) => {
                  setSelectedPlace(place);
                  setFollowSelected(false);
                  setFocusRequest({
                    lat: place.lat,
                    lng: place.lng,
                    zoom: 16,
                    nonce: Date.now(),
                  });
                }}
                onRouteToPlace={handleRouteToPlace}
              />
            ) : activeTab === 'api' ? (
              <ApiMobilePanel
                config={config}
                devices={devices}
                activeDeviceId={pairDeviceId}
                onActiveDeviceIdChange={setPairDeviceId}
                onOpenMobileMode={handleOpenMobileMode}
                onPushLocation={pushLocation}
                onAfterApiPush={(id) => {
                  setSelectedDeviceId(id);
                  setShowTelemetryBar(true);
                  setFollowSelected(true);
                }}
              />
            ) : (
              <DevicesPanel
                devices={devices}
                histories={histories}
                selectedDeviceId={selectedDeviceId}
                showTrails={showTrails}
                staleAfterMs={staleAfterMs}
                now={now}
                hasMapsKey={hasServerGeocode}
                onSelectDevice={handleSelectDevice}
                onToggleTrails={() => setShowTrails((v) => !v)}
                onRegisterDevice={registerDevice}
                onRemoveDevice={async (id) => {
                  await removeDevice(id);
                  if (selectedDeviceId === id) setSelectedDeviceId(null);
                }}
                onClearHistory={clearHistory}
                onSnapToRoads={async (id) => {
                  await snapToRoads(id);
                }}
                onOpenMobileLink={handleOpenMobileMode}
              />
            )}
          </div>
        </aside>

        {/* Full-Bleed Live Street Map Viewport */}
        <section className="relative flex-1 min-h-0 min-w-0 h-full">
          <StreetMapCanvas
            hasMapsKey={hasMapsKey}
            devices={devices}
            histories={histories}
            selectedDeviceId={selectedDeviceId}
            followSelected={followSelected}
            showTrails={showTrails}
            places={places}
            selectedPlace={selectedPlace}
            routeOrigin={routeOrigin}
            routeDestination={routeDestination}
            travelMode={travelMode}
            staleAfterMs={staleAfterMs}
            now={now}
            focusRequest={focusRequest}
            onSelectDevice={handleSelectDevice}
            onSelectPlace={setSelectedPlace}
            onRouteToPlace={handleRouteToPlace}
            onToggleFollow={() => setFollowSelected((v) => !v)}
            onMapCenterChange={setMapCenter}
            onRouteSummary={setRouteSummary}
            onOpenApiPanel={() => setActiveTab('api')}
          />

          {/* Floating bottom-left telemetry readout for active device */}
          {selectedDevice && showTelemetryBar && (
            <div className="absolute left-3 right-3 sm:right-auto bottom-3 z-10">
              <TelemetryBar
                device={selectedDevice}
                geocode={geocode}
                routeSummary={routeSummary}
                staleAfterMs={staleAfterMs}
                now={now}
                onClearRoute={() => {
                  setRouteDestination(null);
                  setRouteSummary(null);
                }}
                onClose={() => setShowTelemetryBar(false)}
              />
            </div>
          )}
        </section>
      </main>

      {/* Compact mobile navigation bar (keeps aggregate sticky chrome < 15% of mobile viewport) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden h-14 shrink-0 bg-white border-t border-slate-200 grid grid-cols-4 z-30"
      >
        {(
          [
            { id: 'map', label: 'Map', icon: Navigation },
            { id: 'devices', label: 'Devices', icon: Smartphone },
            { id: 'places', label: 'Places', icon: MapPin },
            { id: 'api', label: 'API', icon: Code2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-blue-600' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  if (!hasMapsKey) {
    return workspace;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'marker', 'routes']}
      language="en"
      region="US"
    >
      {workspace}
    </APIProvider>
  );
}
