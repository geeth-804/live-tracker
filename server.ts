import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_HISTORY_POINTS = 500;
const STALE_AFTER_MS = 60_000;

interface LocationPoint {
  lat: number;
  lng: number;
  speed: number | null; // km/h
  heading: number | null; // degrees 0-360
  accuracy: number | null; // meters
  altitude: number | null; // meters
  battery: number | null; // 0-100
  timestamp: number;
  source: 'mobile' | 'browser' | 'api';
}

interface TrackedDevice {
  id: string;
  label: string;
  category: 'mobile' | 'vehicle' | 'asset' | 'api';
  color: string;
  lastLocation: LocationPoint | null;
  totalDistanceMeters: number;
  updatesCount: number;
  createdAt: number;
  updatedAt: number;
  snappedPath?: Array<{ lat: number; lng: number }>;
  address?: string;
}

interface LocationPushPayload {
  deviceId: string;
  label?: string;
  category?: 'mobile' | 'vehicle' | 'asset' | 'api';
  lat: number;
  lng: number;
  speed?: number | null;
  heading?: number | null;
  accuracy?: number | null;
  altitude?: number | null;
  battery?: number | null;
  timestamp?: number;
  source?: 'mobile' | 'browser' | 'api';
}

const DEVICE_PALETTE = [
  '#2563EB', // cobalt
  '#0D9488', // teal
  '#D97706', // amber
  '#DC2626', // crimson
  '#4F46E5', // indigo
  '#059669', // emerald
];

const devices = new Map<string, TrackedDevice>();
const histories = new Map<string, LocationPoint[]>();
let paletteCursor = 0;

function nextColor(): string {
  const color = DEVICE_PALETTE[paletteCursor % DEVICE_PALETTE.length];
  paletteCursor += 1;
  return color;
}

function getServerMapsKey(): string {
  return (
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.VITE_GOOGLE_MAPS_API_KEY?.trim() ||
    ''
  );
}

function getPublicBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL' && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader)
    ? protoHeader[0]
    : protoHeader?.split(',')[0]?.trim() || req.protocol || 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function sanitizeDeviceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeCategory(raw: unknown): 'mobile' | 'vehicle' | 'asset' | 'api' {
  if (raw === 'mobile' || raw === 'vehicle' || raw === 'asset' || raw === 'api') {
    return raw;
  }
  return 'mobile';
}

function sanitizeSource(raw: unknown): 'mobile' | 'browser' | 'api' {
  if (raw === 'mobile' || raw === 'browser' || raw === 'api') {
    return raw;
  }
  return 'api';
}

function finiteOrNull(value: unknown, min?: number, max?: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (min !== undefined && value < min) return null;
  if (max !== undefined && value > max) return null;
  return value;
}

function recordLocation(payload: LocationPushPayload): {
  device: TrackedDevice;
  point: LocationPoint;
} | { error: string } {
  const deviceId = sanitizeDeviceId(payload.deviceId);
  if (!deviceId) {
    return { error: 'deviceId is required (letters, numbers, hyphens, or underscores).' };
  }

  const lat = finiteOrNull(payload.lat, -90, 90);
  const lng = finiteOrNull(payload.lng, -180, 180);
  if (lat === null || lng === null) {
    return { error: 'Valid numeric lat (-90..90) and lng (-180..180) are required.' };
  }

  const now = Date.now();
  const tsRaw = finiteOrNull(payload.timestamp);
  const timestamp = tsRaw && tsRaw > 1_000_000_000_000 && tsRaw <= now + 60_000 ? tsRaw : now;

  const point: LocationPoint = {
    lat: Number(lat.toFixed(7)),
    lng: Number(lng.toFixed(7)),
    speed: finiteOrNull(payload.speed, 0, 500),
    heading: finiteOrNull(payload.heading, 0, 360),
    accuracy: finiteOrNull(payload.accuracy, 0, 50_000),
    altitude: finiteOrNull(payload.altitude, -500, 20_000),
    battery: finiteOrNull(payload.battery, 0, 100),
    timestamp,
    source: sanitizeSource(payload.source),
  };

  let device = devices.get(deviceId);
  if (!device) {
    device = {
      id: deviceId,
      label: sanitizeLabel(payload.label, deviceId),
      category: sanitizeCategory(payload.category),
      color: nextColor(),
      lastLocation: null,
      totalDistanceMeters: 0,
      updatesCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    devices.set(deviceId, device);
  } else {
    if (payload.label) {
      device.label = sanitizeLabel(payload.label, device.label);
    }
    if (payload.category) {
      device.category = sanitizeCategory(payload.category);
    }
  }

  const trail = histories.get(deviceId) ?? [];
  const prev = trail.length > 0 ? trail[trail.length - 1] : null;
  if (prev) {
    const step = haversineMeters(prev.lat, prev.lng, point.lat, point.lng);
    // Ignore sub-meter jitter when accumulating distance
    if (step >= 1.5 && step < 250_000) {
      device.totalDistanceMeters += step;
    }
    // Derive heading if device didn't supply one and moved meaningfully
    if (point.heading === null && step >= 3) {
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      const toDeg = (rad: number) => (rad * 180) / Math.PI;
      const dLng = toRad(point.lng - prev.lng);
      const y = Math.sin(dLng) * Math.cos(toRad(point.lat));
      const x =
        Math.cos(toRad(prev.lat)) * Math.sin(toRad(point.lat)) -
        Math.sin(toRad(prev.lat)) * Math.cos(toRad(point.lat)) * Math.cos(dLng);
      point.heading = (toDeg(Math.atan2(y, x)) + 360) % 360;
    }
  }

  trail.push(point);
  if (trail.length > MAX_HISTORY_POINTS) {
    trail.splice(0, trail.length - MAX_HISTORY_POINTS);
  }
  histories.set(deviceId, trail);

  device.lastLocation = point;
  device.updatesCount += 1;
  device.updatedAt = now;
  // Clear stale snapped path whenever a new raw point arrives
  if (device.snappedPath && device.snappedPath.length > 0) {
    device.snappedPath = undefined;
  }

  return { device, point };
}

function serializeSyncPayload() {
  const historyObj: Record<string, LocationPoint[]> = {};
  for (const [id, pts] of histories.entries()) {
    historyObj[id] = pts;
  }
  return {
    type: 'sync',
    serverTime: Date.now(),
    staleAfterMs: STALE_AFTER_MS,
    devices: Array.from(devices.values()).sort((a, b) => b.updatedAt - a.updatedAt),
    histories: historyObj,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

// Permissive CORS for external mobile/IoT HTTP POST ingestion to /api/locations
app.use('/api', (req: Request, res: Response, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(message: Record<string, unknown>): void {
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

wss.on('connection', (socket: WebSocket) => {
  let isAlive = true;
  socket.on('pong', () => {
    isAlive = true;
  });

  // Immediately push authoritative server snapshot
  socket.send(JSON.stringify(serializeSyncPayload()));

  socket.on('message', (raw: Buffer | string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
    } catch {
      socket.send(JSON.stringify({ type: 'error', message: 'Invalid JSON payload.' }));
      return;
    }

    if (!parsed || typeof parsed !== 'object') return;
    const msg = parsed as { type?: string; payload?: LocationPushPayload };

    if (msg.type === 'sync:request') {
      socket.send(JSON.stringify(serializeSyncPayload()));
      return;
    }

    if (msg.type === 'location:push' && msg.payload) {
      const result = recordLocation(msg.payload);
      if ('error' in result) {
        socket.send(JSON.stringify({ type: 'error', message: result.error }));
        return;
      }
      broadcast({
        type: 'device:updated',
        device: result.device,
        point: result.point,
      });
      socket.send(
        JSON.stringify({
          type: 'location:ack',
          deviceId: result.device.id,
          timestamp: result.point.timestamp,
          updatesCount: result.device.updatesCount,
        })
      );
    }
  });

  const interval = setInterval(() => {
    if (!isAlive) {
      clearInterval(interval);
      socket.terminate();
      return;
    }
    isAlive = false;
    socket.ping();
  }, 30_000);

  socket.on('close', () => clearInterval(interval));
});

// Public configuration endpoint (never leaks secrets)
app.get('/api/config', (req: Request, res: Response) => {
  const baseUrl = getPublicBaseUrl(req);
  const wsProto = baseUrl.startsWith('https://') ? 'wss://' : 'ws://';
  const hostPart = baseUrl.replace(/^https?:\/\//, '');
  res.json({
    hasServerMapsKey: Boolean(getServerMapsKey()),
    publicBaseUrl: baseUrl,
    wsUrl: `${wsProto}${hostPart}/ws`,
    staleAfterMs: STALE_AFTER_MS,
    endpoints: {
      listDevices: `${baseUrl}/api/devices`,
      registerDevice: `${baseUrl}/api/devices`,
      pushLocation: `${baseUrl}/api/locations`,
      deviceHistory: `${baseUrl}/api/locations/:deviceId/history`,
      reverseGeocode: `${baseUrl}/api/maps/reverse-geocode`,
      snapToRoads: `${baseUrl}/api/maps/snap-to-roads`,
      nearbyPlaces: `${baseUrl}/api/maps/nearby-places`,
    },
  });
});

// List devices
app.get('/api/devices', (_req: Request, res: Response) => {
  res.json({
    devices: Array.from(devices.values()).sort((a, b) => b.updatedAt - a.updatedAt),
  });
});

// Register or update a device
app.post('/api/devices', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const id = sanitizeDeviceId(body.id ?? body.deviceId);
  if (!id) {
    res.status(400).json({ error: 'A valid device id is required.' });
    return;
  }

  const now = Date.now();
  let device = devices.get(id);
  if (!device) {
    device = {
      id,
      label: sanitizeLabel(body.label, id),
      category: sanitizeCategory(body.category),
      color: nextColor(),
      lastLocation: null,
      totalDistanceMeters: 0,
      updatesCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    devices.set(id, device);
  } else {
    device.label = sanitizeLabel(body.label, device.label);
    if (body.category) device.category = sanitizeCategory(body.category);
    device.updatedAt = now;
  }

  broadcast({ type: 'device:registered', device });
  res.status(201).json({ device });
});

// Remove device and history
app.delete('/api/devices/:deviceId', (req: Request, res: Response) => {
  const id = sanitizeDeviceId(req.params.deviceId);
  if (!id || !devices.has(id)) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  devices.delete(id);
  histories.delete(id);
  broadcast({ type: 'device:removed', deviceId: id });
  res.json({ ok: true, deviceId: id });
});

// Ingest live GPS location via REST API
app.post('/api/locations', (req: Request, res: Response) => {
  const body = req.body ?? {};
  const result = recordLocation({
    deviceId: body.deviceId ?? body.id,
    label: body.label,
    category: body.category,
    lat: Number(body.lat ?? body.latitude),
    lng: Number(body.lng ?? body.longitude),
    speed: body.speed === null || body.speed === undefined ? null : Number(body.speed),
    heading: body.heading === null || body.heading === undefined ? null : Number(body.heading),
    accuracy: body.accuracy === null || body.accuracy === undefined ? null : Number(body.accuracy),
    altitude: body.altitude === null || body.altitude === undefined ? null : Number(body.altitude),
    battery: body.battery === null || body.battery === undefined ? null : Number(body.battery),
    timestamp: body.timestamp === undefined ? undefined : Number(body.timestamp),
    source: body.source ?? 'api',
  });

  if ('error' in result) {
    res.status(400).json({ error: result.error });
    return;
  }

  broadcast({
    type: 'device:updated',
    device: result.device,
    point: result.point,
  });

  res.status(200).json({
    ok: true,
    device: result.device,
    point: result.point,
  });
});

// Fetch recorded trail history for a device
app.get('/api/locations/:deviceId/history', (req: Request, res: Response) => {
  const id = sanitizeDeviceId(req.params.deviceId);
  if (!id || !devices.has(id)) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  res.json({
    deviceId: id,
    points: histories.get(id) ?? [],
    snappedPath: devices.get(id)?.snappedPath ?? null,
  });
});

// Clear trail history for a device
app.delete('/api/locations/:deviceId/history', (req: Request, res: Response) => {
  const id = sanitizeDeviceId(req.params.deviceId);
  if (!id || !devices.has(id)) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  const device = devices.get(id)!;
  const keepPoint = device.lastLocation ? [device.lastLocation] : [];
  histories.set(id, keepPoint);
  device.totalDistanceMeters = 0;
  device.snappedPath = undefined;
  device.updatedAt = Date.now();

  broadcast({ type: 'history:cleared', deviceId: id, device, points: keepPoint });
  res.json({ ok: true, deviceId: id });
});

// Server-side proxy: Google Geocoding REST API (reverse geocoding + address descriptors)
app.post('/api/maps/reverse-geocode', async (req: Request, res: Response) => {
  const key = getServerMapsKey();
  if (!key) {
    res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'KEY_MISSING',
    });
    return;
  }

  const lat = finiteOrNull(Number(req.body?.lat), -90, 90);
  const lng = finiteOrNull(Number(req.body?.lng), -180, 180);
  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  try {
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('latlng', `${lat},${lng}`);
    url.searchParams.set('extra_computations', 'ADDRESS_DESCRIPTORS');
    url.searchParams.set('key', key);

    const apiRes = await fetch(url.toString());
    const data = (await apiRes.json()) as {
      status?: string;
      error_message?: string;
      results?: Array<{
        formatted_address?: string;
        place_id?: string;
        address_components?: Array<{
          long_name: string;
          short_name: string;
          types: string[];
        }>;
      }>;
      address_descriptor?: {
        landmarks?: Array<{
          display_name?: { text?: string };
          straight_line_distance_meters?: number;
          spatial_relationship?: string;
        }>;
        areas?: Array<{
          display_name?: { text?: string };
          containment?: string;
        }>;
      };
    };

    if (apiRes.status === 429 || data.status === 'OVER_QUERY_LIMIT') {
      res.status(429).json({
        error: 'Geocoding API quota exceeded.',
        status: data.status ?? 'RESOURCE_EXHAUSTED',
      });
      return;
    }

    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      res.status(502).json({
        error: data.error_message || `Geocoding failed with status ${data.status}.`,
        status: data.status,
      });
      return;
    }

    const first = data.results?.[0];
    const routeComp = first?.address_components?.find((c) => c.types.includes('route'));
    const localityComp = first?.address_components?.find((c) => c.types.includes('locality'));
    const neighborhoodComp = first?.address_components?.find(
      (c) => c.types.includes('neighborhood') || c.types.includes('sublocality')
    );

    const landmark = data.address_descriptor?.landmarks?.[0];
    const area = data.address_descriptor?.areas?.[0];

    const deviceId = sanitizeDeviceId(req.body?.deviceId);
    if (deviceId && devices.has(deviceId) && first?.formatted_address) {
      const dev = devices.get(deviceId)!;
      dev.address = first.formatted_address;
    }

    res.json({
      formattedAddress: first?.formatted_address ?? null,
      placeId: first?.place_id ?? null,
      streetName: routeComp?.long_name ?? null,
      neighborhood: neighborhoodComp?.long_name ?? area?.display_name?.text ?? null,
      city: localityComp?.long_name ?? null,
      nearestLandmark: landmark?.display_name?.text
        ? {
            name: landmark.display_name.text,
            distanceMeters: landmark.straight_line_distance_meters ?? null,
            relationship: landmark.spatial_relationship ?? null,
          }
        : null,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Reverse geocoding request failed.',
    });
  }
});

// Server-side proxy: Google Roads API (Snap GPS trail to real streets)
app.post('/api/maps/snap-to-roads', async (req: Request, res: Response) => {
  const key = getServerMapsKey();
  if (!key) {
    res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'KEY_MISSING',
    });
    return;
  }

  const deviceId = sanitizeDeviceId(req.body?.deviceId);
  let inputPoints: Array<{ lat: number; lng: number }> = [];

  if (deviceId && histories.has(deviceId)) {
    inputPoints = (histories.get(deviceId) ?? []).slice(-100).map((p) => ({
      lat: p.lat,
      lng: p.lng,
    }));
  } else if (Array.isArray(req.body?.points)) {
    inputPoints = req.body.points
      .slice(-100)
      .filter(
        (p: unknown): p is { lat: number; lng: number } =>
          typeof p === 'object' &&
          p !== null &&
          finiteOrNull((p as { lat?: number }).lat, -90, 90) !== null &&
          finiteOrNull((p as { lng?: number }).lng, -180, 180) !== null
      );
  }

  if (inputPoints.length < 2) {
    res.status(400).json({ error: 'At least 2 GPS points are required to snap to roads.' });
    return;
  }

  try {
    const pathParam = inputPoints.map((p) => `${p.lat},${p.lng}`).join('|');
    const url = new URL('https://roads.googleapis.com/v1/snapToRoads');
    url.searchParams.set('path', pathParam);
    url.searchParams.set('interpolate', 'true');
    url.searchParams.set('key', key);

    const apiRes = await fetch(url.toString());
    const data = (await apiRes.json()) as {
      snappedPoints?: Array<{
        location: { latitude: number; longitude: number };
        originalIndex?: number;
        placeId?: string;
      }>;
      error?: { code?: number; message?: string; status?: string };
    };

    if (!apiRes.ok || data.error) {
      res.status(apiRes.status === 429 ? 429 : 502).json({
        error: data.error?.message || 'Roads API snapToRoads failed.',
        status: data.error?.status || 'ERROR',
      });
      return;
    }

    const snappedPath = (data.snappedPoints ?? []).map((pt) => ({
      lat: pt.location.latitude,
      lng: pt.location.longitude,
    }));

    if (deviceId && devices.has(deviceId)) {
      const dev = devices.get(deviceId)!;
      dev.snappedPath = snappedPath;
      broadcast({ type: 'device:snapped', deviceId, snappedPath });
    }

    res.json({ snappedPath, count: snappedPath.length });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Roads API request failed.',
    });
  }
});

// Server-side proxy: Google Places API (New) Nearby Search
app.post('/api/maps/nearby-places', async (req: Request, res: Response) => {
  const key = getServerMapsKey();
  if (!key) {
    res.status(503).json({
      error: 'Google Maps API key is not configured on the server.',
      code: 'KEY_MISSING',
    });
    return;
  }

  const lat = finiteOrNull(Number(req.body?.lat), -90, 90);
  const lng = finiteOrNull(Number(req.body?.lng), -180, 180);
  const radius = finiteOrNull(Number(req.body?.radius ?? 1500), 100, 50_000) ?? 1500;
  const includedTypes = Array.isArray(req.body?.includedTypes)
    ? req.body.includedTypes.filter((t: unknown): t is string => typeof t === 'string').slice(0, 5)
    : undefined;

  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  try {
    const payload: Record<string, unknown> = {
      maxResultCount: 12,
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius,
        },
      },
      rankPreference: 'DISTANCE',
    };
    if (includedTypes && includedTypes.length > 0) {
      payload.includedTypes = includedTypes;
    }

    const apiRes = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask':
          'places.id,places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName,places.rating,places.userRatingCount,places.googleMapsUri,places.currentOpeningHours.openNow',
      },
      body: JSON.stringify(payload),
    });

    const data = (await apiRes.json()) as {
      places?: Array<{
        id: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude: number; longitude: number };
        primaryTypeDisplayName?: { text?: string };
        rating?: number;
        userRatingCount?: number;
        googleMapsUri?: string;
        currentOpeningHours?: { openNow?: boolean };
      }>;
      error?: { message?: string; status?: string };
    };

    if (!apiRes.ok || data.error) {
      res.status(apiRes.status === 429 ? 429 : 502).json({
        error: data.error?.message || 'Nearby places search failed.',
        status: data.error?.status || 'ERROR',
      });
      return;
    }

    const places = (data.places ?? [])
      .filter((p) => p.location)
      .map((p) => ({
        id: p.id,
        name: p.displayName?.text ?? 'Unnamed place',
        address: p.formattedAddress ?? '',
        lat: p.location!.latitude,
        lng: p.location!.longitude,
        typeLabel: p.primaryTypeDisplayName?.text ?? 'Place',
        rating: p.rating ?? null,
        ratingCount: p.userRatingCount ?? null,
        openNow: p.currentOpeningHours?.openNow ?? null,
        googleMapsUri: p.googleMapsUri ?? null,
      }));

    res.json({ places });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Nearby places request failed.',
    });
  }
});

// ---------------------------------------------------------------------------
// OpenStreetMap endpoints (strictly used ONLY when no Google Maps key is set,
// keeping Google Maps and non-Google data completely separated).
// ---------------------------------------------------------------------------
const OSM_USER_AGENT = 'WaypulseLiveTracker/1.0 (https://waypulse.app)';

app.get('/api/osm/search', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) {
    res.json({ places: [] });
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '7');
    url.searchParams.set('addressdetails', '1');

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const d = 0.35;
      url.searchParams.set('viewbox', `${lng - d},${lat + d},${lng + d},${lat - d}`);
      url.searchParams.set('bounded', '0');
    }

    const apiRes = await fetch(url.toString(), {
      headers: { 'User-Agent': OSM_USER_AGENT, 'Accept-Language': 'en' },
    });
    if (!apiRes.ok) {
      res.status(502).json({ error: 'Street search service unavailable.' });
      return;
    }

    const rows = (await apiRes.json()) as Array<{
      place_id: number;
      lat: string;
      lon: string;
      name?: string;
      display_name: string;
      type?: string;
      class?: string;
    }>;

    const places = rows.map((row) => ({
      id: `osm-${row.place_id}`,
      name: row.name || row.display_name.split(',')[0] || 'Location',
      address: row.display_name,
      lat: Number(row.lat),
      lng: Number(row.lon),
      typeLabel: (row.type || row.class || 'Place').replace(/_/g, ' '),
      rating: null,
      ratingCount: null,
      openNow: null,
      googleMapsUri: null,
    }));

    res.json({ places });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Street search failed.',
    });
  }
});

app.post('/api/osm/reverse-geocode', async (req: Request, res: Response) => {
  const lat = finiteOrNull(Number(req.body?.lat), -90, 90);
  const lng = finiteOrNull(Number(req.body?.lng), -180, 180);
  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');

    const apiRes = await fetch(url.toString(), {
      headers: { 'User-Agent': OSM_USER_AGENT, 'Accept-Language': 'en' },
    });
    if (!apiRes.ok) {
      res.status(502).json({ error: 'Reverse geocoding service unavailable.' });
      return;
    }

    const data = (await apiRes.json()) as {
      place_id?: number;
      display_name?: string;
      address?: {
        road?: string;
        neighbourhood?: string;
        suburb?: string;
        city?: string;
        town?: string;
        village?: string;
      };
    };

    const deviceId = sanitizeDeviceId(req.body?.deviceId);
    if (deviceId && devices.has(deviceId) && data.display_name) {
      devices.get(deviceId)!.address = data.display_name;
    }

    res.json({
      formattedAddress: data.display_name ?? null,
      placeId: data.place_id ? `osm-${data.place_id}` : null,
      streetName: data.address?.road ?? null,
      neighborhood: data.address?.neighbourhood ?? data.address?.suburb ?? null,
      city: data.address?.city ?? data.address?.town ?? data.address?.village ?? null,
      nearestLandmark: null,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Reverse geocoding failed.',
    });
  }
});

app.post('/api/osm/nearby-places', async (req: Request, res: Response) => {
  const lat = finiteOrNull(Number(req.body?.lat), -90, 90);
  const lng = finiteOrNull(Number(req.body?.lng), -180, 180);
  const radius = finiteOrNull(Number(req.body?.radius ?? 1500), 200, 5000) ?? 1500;
  const category = typeof req.body?.category === 'string' ? req.body.category : 'all';

  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  const filterClause = (() => {
    switch (category) {
      case 'restaurant':
        return `node["amenity"="restaurant"](around:${radius},${lat},${lng});`;
      case 'cafe':
        return `node["amenity"="cafe"](around:${radius},${lat},${lng});`;
      case 'gas_station':
        return `node["amenity"~"fuel|charging_station"](around:${radius},${lat},${lng});`;
      case 'transit_station':
        return `node["public_transport"="station"](around:${radius},${lat},${lng});node["railway"="station"](around:${radius},${lat},${lng});`;
      case 'hospital':
        return `node["amenity"~"hospital|clinic"](around:${radius},${lat},${lng});`;
      case 'park':
        return `node["leisure"="park"](around:${radius},${lat},${lng});way["leisure"="park"](around:${radius},${lat},${lng});`;
      default:
        return `node["amenity"~"restaurant|cafe|fuel|hospital|pharmacy|bank"](around:${radius},${lat},${lng});node["tourism"~"attraction|museum|viewpoint"](around:${radius},${lat},${lng});`;
    }
  })();

  const query = `[out:json][timeout:12];(${filterClause});out center 20;`;

  try {
    const apiRes = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': OSM_USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
    });

    if (!apiRes.ok) {
      res.status(502).json({ error: 'Nearby places service is temporarily busy.' });
      return;
    }

    const data = (await apiRes.json()) as {
      elements?: Array<{
        id: number;
        type: string;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string>;
      }>;
    };

    const places = (data.elements ?? [])
      .filter((el) => (el.lat ?? el.center?.lat) !== undefined && (el.lon ?? el.center?.lon) !== undefined && el.tags?.name)
      .slice(0, 15)
      .map((el) => {
        const elLat = (el.lat ?? el.center!.lat);
        const elLng = (el.lon ?? el.center!.lon);
        const street = [el.tags?.['addr:housenumber'], el.tags?.['addr:street']]
          .filter(Boolean)
          .join(' ');
        const city = el.tags?.['addr:city'] || '';
        const typeRaw = el.tags?.amenity || el.tags?.leisure || el.tags?.tourism || el.tags?.railway || 'place';
        return {
          id: `osm-${el.type}-${el.id}`,
          name: el.tags!.name,
          address: [street, city].filter(Boolean).join(', ') || `${elLat.toFixed(5)}, ${elLng.toFixed(5)}`,
          lat: elLat,
          lng: elLng,
          typeLabel: typeRaw.replace(/_/g, ' '),
          rating: null,
          ratingCount: null,
          openNow: null,
          googleMapsUri: null,
        };
      });

    res.json({ places });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Nearby places request failed.',
    });
  }
});

app.post('/api/osm/streets', async (req: Request, res: Response) => {
  const lat = finiteOrNull(Number(req.body?.lat), -90, 90);
  const lng = finiteOrNull(Number(req.body?.lng), -180, 180);
  const radius = finiteOrNull(Number(req.body?.radius ?? 750), 200, 2000) ?? 750;

  if (lat === null || lng === null) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }

  const query = `[out:json][timeout:12];way["highway"~"primary|secondary|tertiary|residential|living_street|pedestrian|unclassified"]["name"](around:${radius},${lat},${lng});out geom 60;`;

  try {
    const apiRes = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': OSM_USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
    });

    if (!apiRes.ok) {
      res.status(502).json({ error: 'Street geometry service is temporarily busy.' });
      return;
    }

    const data = (await apiRes.json()) as {
      elements?: Array<{
        id: number;
        tags?: Record<string, string>;
        geometry?: Array<{ lat: number; lon: number }>;
      }>;
    };

    const byName = new Map<
      string,
      {
        id: string;
        name: string;
        roadType: string;
        segments: Array<Array<{ lat: number; lng: number }>>;
        bestPoint: { lat: number; lng: number };
        bestDist: number;
      }
    >();

    for (const el of data.elements ?? []) {
      const name = el.tags?.name?.trim();
      const geom = el.geometry;
      if (!name || !geom || geom.length < 2) continue;

      const pathPts = geom.map((pt) => ({ lat: pt.lat, lng: pt.lon }));
      const mid = pathPts[Math.floor(pathPts.length / 2)];
      const dist = haversineMeters(lat, lng, mid.lat, mid.lng);
      const roadType = (el.tags?.highway || 'street').replace(/_/g, ' ');

      const existing = byName.get(name);
      if (!existing) {
        byName.set(name, {
          id: `osm-street-${el.id}`,
          name,
          roadType,
          segments: [pathPts],
          bestPoint: mid,
          bestDist: dist,
        });
      } else {
        existing.segments.push(pathPts);
        if (dist < existing.bestDist) {
          existing.bestDist = dist;
          existing.bestPoint = mid;
        }
      }
    }

    const streets = Array.from(byName.values())
      .sort((a, b) => a.bestDist - b.bestDist)
      .slice(0, 25)
      .map((s) => ({
        id: s.id,
        name: s.name,
        address: `${s.roadType.charAt(0).toUpperCase() + s.roadType.slice(1)} · ${s.segments.length} ${s.segments.length === 1 ? 'segment' : 'segments'}`,
        lat: s.bestPoint.lat,
        lng: s.bestPoint.lng,
        typeLabel: s.roadType,
        rating: null,
        ratingCount: null,
        openNow: null,
        googleMapsUri: null,
        path: s.segments.flat(),
        segments: s.segments,
      }));

    res.json({ streets });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Street geometry lookup failed.',
    });
  }
});

app.post('/api/osm/route', async (req: Request, res: Response) => {
  const originLat = finiteOrNull(Number(req.body?.origin?.lat), -90, 90);
  const originLng = finiteOrNull(Number(req.body?.origin?.lng), -180, 180);
  const destLat = finiteOrNull(Number(req.body?.destination?.lat), -90, 90);
  const destLng = finiteOrNull(Number(req.body?.destination?.lng), -180, 180);
  const mode = req.body?.travelMode;
  const profile =
    mode === 'WALKING' ? 'foot' : mode === 'BICYCLING' ? 'bike' : 'driving';

  if (originLat === null || originLng === null || destLat === null || destLng === null) {
    res.status(400).json({ error: 'Valid origin and destination coordinates are required.' });
    return;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/${profile}/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson`;
    const apiRes = await fetch(url, {
      headers: { 'User-Agent': OSM_USER_AGENT },
    });
    if (!apiRes.ok) {
      res.status(502).json({ error: 'Routing service unavailable.' });
      return;
    }

    const data = (await apiRes.json()) as {
      code?: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: Array<[number, number]> };
      }>;
    };

    const route = data.routes?.[0];
    if (!route) {
      res.status(404).json({ error: 'No street route found.' });
      return;
    }

    const pathPoints = route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
    res.json({
      path: pathPoints,
      distanceMeters: route.distance,
      durationMillis: route.duration * 1000,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Route calculation failed.',
    });
  }
});

// Mount Vite middleware in dev, or serve static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Waypulse live tracking server listening on http://localhost:${PORT}`);
  });
}

void startServer();
