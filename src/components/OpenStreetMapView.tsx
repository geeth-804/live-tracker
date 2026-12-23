import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, LocateFixed, Maximize2, Navigation, Route } from 'lucide-react';
import {
  formatCoords,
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

interface OpenStreetMapViewProps {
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
  notice?: string;
}

const DEFAULT_CENTER: [number, number] = [37.7749, -122.4194];
const DEFAULT_ZOOM = 15;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeDeviceIcon(device: TrackedDevice, isSelected: boolean, isIdle: boolean): L.DivIcon {
  const size = isSelected ? 36 : 28;
  const inner = isSelected ? 26 : 20;
  const bg = isIdle ? '#64748B' : device.color;
  const heading = device.lastLocation?.heading;
  const arrow =
    heading !== null && heading !== undefined
      ? `<svg viewBox="0 0 24 24" width="13" height="13" fill="#ffffff" style="transform:rotate(${heading}deg)"><path d="M12 3l6.5 16-6.5-3.8L5.5 19 12 3z"/></svg>`
      : `<span style="width:7px;height:7px;border-radius:9999px;background:#fff;display:block"></span>`;
  const labelHtml = isSelected
    ? `<div style="position:absolute;top:${size + 2}px;left:50%;transform:translateX(-50%);white-space:nowrap;background:#0F172A;color:#fff;font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px;box-shadow:0 1px 3px rgba(0,0,0,0.25)">${escapeHtml(device.label)}</div>`
    : '';

  return L.divIcon({
    className: 'waypulse-device-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center">
      <span style="position:absolute;inset:0;border-radius:9999px;background:${device.color};opacity:0.2"></span>
      <span style="position:relative;width:${inner}px;height:${inner}px;border-radius:9999px;background:${bg};border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center">${arrow}</span>
      ${labelHtml}
    </div>`,
  });
}

function makePlaceIcon(isSelected: boolean): L.DivIcon {
  const size = isSelected ? 28 : 22;
  const bg = isSelected ? '#0F172A' : '#FFFFFF';
  const color = isSelected ? '#FFFFFF' : '#1E293B';
  return L.divIcon({
    className: 'waypulse-place-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};color:${color};border:2px solid ${isSelected ? '#FFFFFF' : '#CBD5E1'};box-shadow:0 2px 5px rgba(15,23,42,0.2);display:flex;align-items:center;justify-content:center">
      <svg viewBox="0 0 24 24" width="${isSelected ? 14 : 12}" height="${isSelected ? 14 : 12}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
    </div>`,
  });
}

export function OpenStreetMapView({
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
  notice,
}: OpenStreetMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayersRef = useRef<L.TileLayer[]>([]);
  const deviceMarkersRef = useRef<Record<string, L.Marker>>({});
  const trailLinesRef = useRef<Record<string, L.Polyline>>({});
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const placeMarkersRef = useRef<Record<string, L.Marker>>({});
  const placeStreetLinesRef = useRef<L.Polyline[]>([]);
  const overlayStreetsRef = useRef<L.Polyline[]>([]);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const lastFocusNonceRef = useRef<number>(0);
  const lastRouteKeyRef = useRef<string | null>(null);
  const lastOverlayKeyRef = useRef<string | null>(null);

  const [mapStyle, setMapStyle] = useState<'streets' | 'light' | 'satellite'>('streets');
  const [showStreetOverlay, setShowStreetOverlay] = useState(false);
  const [overlayLoading, setOverlayLoading] = useState(false);
  const [mapIdleCenter, setMapIdleCenter] = useState<{ lat: number; lng: number }>({
    lat: DEFAULT_CENTER[0],
    lng: DEFAULT_CENTER[1],
  });
  const [locating, setLocating] = useState(false);

  const onCenterRef = useRef(onMapCenterChange);
  const onSelectDeviceRef = useRef(onSelectDevice);
  const onSelectPlaceRef = useRef(onSelectPlace);
  const onRouteToPlaceRef = useRef(onRouteToPlace);
  const onRouteSummaryRef = useRef(onRouteSummary);
  useEffect(() => {
    onCenterRef.current = onMapCenterChange;
    onSelectDeviceRef.current = onSelectDevice;
    onSelectPlaceRef.current = onSelectPlace;
    onRouteToPlaceRef.current = onRouteToPlace;
    onRouteSummaryRef.current = onRouteSummary;
  });

  // Initialize Leaflet map at crisp street zoom (15) with full street names
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    const osmLayer = L.tileLayer(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }
    ).addTo(map);

    baseLayersRef.current = [osmLayer];
    mapRef.current = map;

    map.on('moveend', () => {
      const c = map.getCenter();
      setMapIdleCenter({ lat: c.lat, lng: c.lng });
      onCenterRef.current({ lat: c.lat, lng: c.lng });
    });

    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayersRef.current = [];
      deviceMarkersRef.current = {};
      trailLinesRef.current = {};
      placeMarkersRef.current = {};
      placeStreetLinesRef.current = [];
      overlayStreetsRef.current = [];
      accuracyCircleRef.current = null;
      routeLineRef.current = null;
    };
  }, []);

  // Switch between high-contrast Streets (OSM), Light (CARTO Voyager), and Satellite + Street Labels (Esri)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    baseLayersRef.current.forEach((l) => map.removeLayer(l));
    baseLayersRef.current = [];

    if (mapStyle === 'satellite') {
      const imagery = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19,
        }
      ).addTo(map);
      const roadsOverlay = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19 }
      ).addTo(map);
      const labelsOverlay = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19 }
      ).addTo(map);
      baseLayersRef.current = [imagery, roadsOverlay, labelsOverlay];
    } else if (mapStyle === 'light') {
      const voyager = L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
        {
          attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
          subdomains: 'abcd',
          maxZoom: 19,
        }
      ).addTo(map);
      baseLayersRef.current = [voyager];
    } else {
      const osm = L.tileLayer(
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }
      ).addTo(map);
      baseLayersRef.current = [osm];
    }
  }, [mapStyle]);

  // Interactive highlighted street overlay fetched from /api/osm/streets
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const clearOverlay = () => {
      overlayStreetsRef.current.forEach((line) => map.removeLayer(line));
      overlayStreetsRef.current = [];
    };

    if (!showStreetOverlay) {
      clearOverlay();
      lastOverlayKeyRef.current = null;
      return;
    }

    const key = `${mapIdleCenter.lat.toFixed(3)},${mapIdleCenter.lng.toFixed(3)}`;
    if (lastOverlayKeyRef.current === key) return;
    lastOverlayKeyRef.current = key;

    let cancelled = false;
    setOverlayLoading(true);

    fetch('/api/osm/streets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: mapIdleCenter.lat,
        lng: mapIdleCenter.lng,
        radius: 650,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { streets?: NearbyPlace[] } | null) => {
        if (cancelled || !data?.streets) return;
        clearOverlay();

        data.streets.forEach((street) => {
          const segs = street.segments ?? (street.path ? [street.path] : []);
          segs.forEach((seg) => {
            if (seg.length < 2) return;
            const line = L.polyline(
              seg.map((pt) => [pt.lat, pt.lng] as [number, number]),
              {
                color: '#2563EB',
                weight: 4,
                opacity: 0.45,
              }
            ).addTo(map);

            line.bindTooltip(`${street.name} (${street.typeLabel})`, {
              sticky: true,
              direction: 'top',
            });

            line.on('mouseover', () => {
              line.setStyle({ weight: 6, opacity: 0.9, color: '#1D4ED8' });
            });
            line.on('mouseout', () => {
              line.setStyle({ weight: 4, opacity: 0.45, color: '#2563EB' });
            });
            line.on('click', () => {
              onSelectPlaceRef.current(street);
            });

            overlayStreetsRef.current.push(line);
          });
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setOverlayLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showStreetOverlay, mapIdleCenter.lat, mapIdleCenter.lng]);

  // Sync live device markers, trails, and accuracy ring
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds: Record<string, boolean> = {};

    devices.forEach((device) => {
      const loc = device.lastLocation;
      if (!loc) return;
      activeIds[device.id] = true;

      const isSelected = device.id === selectedDeviceId;
      const status = getDeviceStatus(device.updatedAt, true, staleAfterMs, now);
      const icon = makeDeviceIcon(device, isSelected, status === 'idle');

      const popupHtml = `
        <div style="min-width:190px;font-family:'Plus Jakarta Sans',sans-serif;color:#0F172A">
          <div style="font-weight:600;font-size:13px">${escapeHtml(device.label)}</div>
          <div style="font-size:11px;color:#64748B;margin-top:2px">
            ${status === 'live' ? 'Live' : 'Idle'} · ${escapeHtml(formatRelativeTime(device.updatedAt, now))} · ${escapeHtml(loc.source)}
          </div>
          ${device.address ? `<div style="font-size:11px;color:#334155;margin-top:4px;line-height:1.35">${escapeHtml(device.address)}</div>` : ''}
          <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#475569;margin-top:5px">
            ${escapeHtml(formatCoords(loc.lat, loc.lng, 6))}
          </div>
          <div style="font-size:11px;color:#334155;margin-top:5px;padding-top:5px;border-top:1px solid #E2E8F0">
            ${escapeHtml(formatSpeed(loc.speed))} · ${escapeHtml(formatHeadingCardinal(loc.heading))}
            ${loc.battery !== null ? ` · ${Math.round(loc.battery)}%` : ''}
          </div>
        </div>`;

      if (!deviceMarkersRef.current[device.id]) {
        const marker = L.marker([loc.lat, loc.lng], {
          icon,
          zIndexOffset: isSelected ? 600 : 300,
        })
          .addTo(map)
          .bindPopup(popupHtml);
        marker.on('click', () => {
          onSelectDeviceRef.current(device.id);
        });
        deviceMarkersRef.current[device.id] = marker;
      } else {
        const marker = deviceMarkersRef.current[device.id];
        marker.setLatLng([loc.lat, loc.lng]);
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelected ? 600 : 300);
        marker.setPopupContent(popupHtml);
      }

      // Breadcrumb trail
      const pts = histories[device.id] ?? [];
      if (showTrails && pts.length >= 2) {
        const coords: L.LatLngExpression[] = pts.map((p) => [p.lat, p.lng]);
        if (!trailLinesRef.current[device.id]) {
          trailLinesRef.current[device.id] = L.polyline(coords, {
            color: device.color,
            weight: isSelected ? 4 : 2.5,
            opacity: 0.85,
          }).addTo(map);
        } else {
          trailLinesRef.current[device.id].setLatLngs(coords);
          trailLinesRef.current[device.id].setStyle({
            color: device.color,
            weight: isSelected ? 4 : 2.5,
          });
        }
      } else if (trailLinesRef.current[device.id]) {
        map.removeLayer(trailLinesRef.current[device.id]);
        delete trailLinesRef.current[device.id];
      }
    });

    Object.keys(deviceMarkersRef.current).forEach((id) => {
      if (!activeIds[id]) {
        map.removeLayer(deviceMarkersRef.current[id]);
        delete deviceMarkersRef.current[id];
      }
    });
    Object.keys(trailLinesRef.current).forEach((id) => {
      if (!activeIds[id]) {
        map.removeLayer(trailLinesRef.current[id]);
        delete trailLinesRef.current[id];
      }
    });

    // Accuracy circle around selected device
    const selected = devices.find((d) => d.id === selectedDeviceId);
    const selLoc = selected?.lastLocation;
    if (selected && selLoc && selLoc.accuracy && selLoc.accuracy > 5 && selLoc.accuracy < 5000) {
      if (!accuracyCircleRef.current) {
        accuracyCircleRef.current = L.circle([selLoc.lat, selLoc.lng], {
          radius: selLoc.accuracy,
          color: selected.color,
          weight: 1,
          opacity: 0.4,
          fillColor: selected.color,
          fillOpacity: 0.1,
        }).addTo(map);
      } else {
        accuracyCircleRef.current.setLatLng([selLoc.lat, selLoc.lng]);
        accuracyCircleRef.current.setRadius(selLoc.accuracy);
        accuracyCircleRef.current.setStyle({
          color: selected.color,
          fillColor: selected.color,
        });
      }
    } else if (accuracyCircleRef.current) {
      map.removeLayer(accuracyCircleRef.current);
      accuracyCircleRef.current = null;
    }
  }, [devices, histories, selectedDeviceId, showTrails, staleAfterMs, now]);

  // Sync real-world place markers AND highlight street polyline geometry when a street is selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds: Record<string, boolean> = {};

    // Clear previous selected-street highlight lines
    placeStreetLinesRef.current.forEach((l) => map.removeLayer(l));
    placeStreetLinesRef.current = [];

    places.forEach((place) => {
      activeIds[place.id] = true;
      const isSelected = selectedPlace?.id === place.id;
      const isStreet = Boolean(place.segments?.length || place.path?.length);

      // Highlight full real street geometry when a street is selected
      if (isSelected && isStreet) {
        const segs = place.segments ?? (place.path ? [place.path] : []);
        segs.forEach((seg) => {
          if (seg.length < 2) return;
          const highlight = L.polyline(
            seg.map((pt) => [pt.lat, pt.lng] as [number, number]),
            {
              color: '#1D4ED8',
              weight: 7,
              opacity: 0.85,
            }
          ).addTo(map);
          placeStreetLinesRef.current.push(highlight);
        });
      }

      const icon = makePlaceIcon(isSelected);

      const container = document.createElement('div');
      container.style.cssText = "min-width:190px;font-family:'Plus Jakarta Sans',sans-serif;color:#0F172A";
      const title = document.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:13px';
      title.textContent = place.name;
      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:11px;color:#64748B;margin-top:2px;text-transform:capitalize';
      meta.textContent = place.typeLabel;
      const addr = document.createElement('div');
      addr.style.cssText = 'font-size:11px;color:#334155;margin-top:4px;line-height:1.35';
      addr.textContent = place.address;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Route here';
      btn.style.cssText =
        'margin-top:8px;padding:4px 10px;background:#2563EB;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer';
      btn.onclick = () => onRouteToPlaceRef.current(place);

      container.appendChild(title);
      container.appendChild(meta);
      if (place.address) container.appendChild(addr);
      container.appendChild(btn);

      if (!placeMarkersRef.current[place.id]) {
        const marker = L.marker([place.lat, place.lng], {
          icon,
          zIndexOffset: isSelected ? 500 : 150,
        })
          .addTo(map)
          .bindPopup(container);
        marker.on('click', () => {
          onSelectPlaceRef.current(place);
        });
        placeMarkersRef.current[place.id] = marker;
      } else {
        const marker = placeMarkersRef.current[place.id];
        marker.setLatLng([place.lat, place.lng]);
        marker.setIcon(icon);
        marker.setZIndexOffset(isSelected ? 500 : 150);
        marker.setPopupContent(container);
      }

      if (isSelected) {
        placeMarkersRef.current[place.id].openPopup();
      }
    });

    Object.keys(placeMarkersRef.current).forEach((id) => {
      if (!activeIds[id]) {
        map.removeLayer(placeMarkersRef.current[id]);
        delete placeMarkersRef.current[id];
      }
    });
  }, [places, selectedPlace]);

  // Follow selected live device
  const selectedDevice = devices.find((d) => d.id === selectedDeviceId);
  const selLat = selectedDevice?.lastLocation?.lat;
  const selLng = selectedDevice?.lastLocation?.lng;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !followSelected || selLat === undefined || selLng === undefined) return;
    map.panTo([selLat, selLng], { animate: true });
  }, [followSelected, selLat, selLng]);

  // Explicit focus requests (place selection, street click, device click)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusRequest || focusRequest.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusRequest.nonce;
    map.setView([focusRequest.lat, focusRequest.lng], focusRequest.zoom ?? map.getZoom(), {
      animate: true,
    });
  }, [focusRequest]);

  // Street-by-street route calculation via /api/osm/route
  const originKey = routeOrigin ? `${routeOrigin.lat.toFixed(4)},${routeOrigin.lng.toFixed(4)}` : '';
  const destKey = routeDestination
    ? `${routeDestination.lat.toFixed(5)},${routeDestination.lng.toFixed(5)}`
    : '';
  const destName = routeDestination?.name ?? '';

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!originKey || !destKey || !routeOrigin || !routeDestination) {
      if (routeLineRef.current) {
        map.removeLayer(routeLineRef.current);
        routeLineRef.current = null;
      }
      lastRouteKeyRef.current = null;
      onRouteSummaryRef.current(null);
      return;
    }

    const requestKey = `${originKey}->${destKey}:${travelMode}`;
    if (lastRouteKeyRef.current === requestKey) return;
    lastRouteKeyRef.current = requestKey;

    let cancelled = false;
    fetch('/api/osm/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: routeOrigin,
        destination: { lat: routeDestination.lat, lng: routeDestination.lng },
        travelMode,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            path?: Array<{ lat: number; lng: number }>;
            distanceMeters?: number;
            durationMillis?: number;
          } | null
        ) => {
          if (cancelled || !data?.path?.length) return;
          const latLngs: L.LatLngExpression[] = data.path.map((p) => [p.lat, p.lng]);
          if (routeLineRef.current) {
            routeLineRef.current.setLatLngs(latLngs);
          } else {
            routeLineRef.current = L.polyline(latLngs, {
              color: '#1D4ED8',
              weight: 5,
              opacity: 0.9,
            }).addTo(map);
          }
          map.fitBounds(routeLineRef.current.getBounds(), { padding: [56, 56] });
          onRouteSummaryRef.current({
            distanceMeters: data.distanceMeters ?? 0,
            durationMillis: data.durationMillis ?? 0,
            destinationName: destName,
            travelMode,
          });
        }
      )
      .catch(() => {
        if (!cancelled) onRouteSummaryRef.current(null);
      });

    return () => {
      cancelled = true;
    };
  }, [originKey, destKey, travelMode, destName, routeOrigin, routeDestination]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const withLoc = devices.filter((d) => d.lastLocation);
    if (withLoc.length === 0) {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: true });
      return;
    }
    if (withLoc.length === 1) {
      map.setView([withLoc[0].lastLocation!.lat, withLoc[0].lastLocation!.lng], 16, {
        animate: true,
      });
      return;
    }
    const bounds = L.latLngBounds(
      withLoc.map((d) => [d.lastLocation!.lat, d.lastLocation!.lng] as [number, number])
    );
    map.fitBounds(bounds, { padding: [64, 64] });
  };

  const handleLocateMe = () => {
    if (!('geolocation' in navigator) || !mapRef.current) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        mapRef.current?.setView([pos.coords.latitude, pos.coords.longitude], 16, {
          animate: true,
        });
      },
      () => {
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const cycleStyle = () => {
    setMapStyle((s) =>
      s === 'streets' ? 'satellite' : s === 'satellite' ? 'light' : 'streets'
    );
  };

  const styleLabel =
    mapStyle === 'streets' ? 'Satellite' : mapStyle === 'satellite' ? 'Light' : 'Streets';

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full z-0" />

      {notice && (
        <div className="absolute left-14 right-24 top-3 z-[400] flex justify-center pointer-events-none">
          <div className="pointer-events-auto bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg shadow-sm px-3 py-1.5 text-xs text-slate-700">
            {notice}
          </div>
        </div>
      )}

      {/* Floating map controls */}
      <div className="absolute right-3 top-3 z-[400] flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={handleLocateMe}
          title="Center on my location"
          aria-label="Center on my location"
          className={`w-9 h-9 rounded-lg border shadow-sm flex items-center justify-center transition-colors ${
            locating
              ? 'bg-blue-50 text-blue-700 border-blue-200'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Navigation className="w-4 h-4" />
        </button>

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
          onClick={handleFitAll}
          title="Fit all tracked devices"
          aria-label="Fit all tracked devices"
          className="w-9 h-9 rounded-lg bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm flex items-center justify-center transition-colors"
        >
          <Maximize2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setShowStreetOverlay((v) => !v)}
          title={showStreetOverlay ? 'Hide highlighted street names' : 'Highlight nearby streets'}
          className={`h-9 px-2.5 rounded-lg border shadow-sm inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
            showStreetOverlay
              ? 'bg-blue-600 text-white border-blue-600'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Route className="w-3.5 h-3.5" />
          <span>{overlayLoading ? 'Loading...' : 'Streets'}</span>
        </button>

        <button
          type="button"
          onClick={cycleStyle}
          title={`Switch map style to ${styleLabel}`}
          className="h-9 px-2.5 rounded-lg bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-sm text-[11px] font-semibold transition-colors whitespace-nowrap"
        >
          {styleLabel}
        </button>
      </div>
    </div>
  );
}
