export type DeviceCategory = 'mobile' | 'vehicle' | 'asset' | 'api';
export type LocationSource = 'mobile' | 'browser' | 'api';
export type NavTab = 'map' | 'devices' | 'places' | 'api';
export type PlaceCategoryId =
  | 'all'
  | 'streets'
  | 'restaurant'
  | 'cafe'
  | 'gas_station'
  | 'transit_station'
  | 'hospital'
  | 'park';

export interface LocationPoint {
  lat: number;
  lng: number;
  speed: number | null; // km/h
  heading: number | null; // degrees 0-360
  accuracy: number | null; // meters
  altitude: number | null; // meters
  battery: number | null; // 0-100
  timestamp: number;
  source: LocationSource;
}

export interface TrackedDevice {
  id: string;
  label: string;
  category: DeviceCategory;
  color: string;
  lastLocation: LocationPoint | null;
  totalDistanceMeters: number;
  updatesCount: number;
  createdAt: number;
  updatedAt: number;
  snappedPath?: Array<{ lat: number; lng: number }>;
  address?: string;
}

export interface NearbyPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  typeLabel: string;
  rating: number | null;
  ratingCount: number | null;
  openNow: boolean | null;
  googleMapsUri: string | null;
  path?: Array<{ lat: number; lng: number }>;
  segments?: Array<Array<{ lat: number; lng: number }>>;
}

export interface ReverseGeocodeResult {
  formattedAddress: string | null;
  placeId: string | null;
  streetName: string | null;
  neighborhood: string | null;
  city: string | null;
  nearestLandmark: {
    name: string;
    distanceMeters: number | null;
    relationship: string | null;
  } | null;
}

export interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
  destinationName: string;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING';
}

export interface AppConfig {
  hasServerMapsKey: boolean;
  publicBaseUrl: string;
  wsUrl: string;
  staleAfterMs: number;
  endpoints: {
    listDevices: string;
    registerDevice: string;
    pushLocation: string;
    deviceHistory: string;
    reverseGeocode: string;
    snapToRoads: string;
    nearbyPlaces: string;
  };
}

export type ServerMessage =
  | {
      type: 'sync';
      serverTime: number;
      staleAfterMs: number;
      devices: TrackedDevice[];
      histories: Record<string, LocationPoint[]>;
    }
  | {
      type: 'device:updated';
      device: TrackedDevice;
      point: LocationPoint;
    }
  | {
      type: 'device:registered';
      device: TrackedDevice;
    }
  | {
      type: 'device:removed';
      deviceId: string;
    }
  | {
      type: 'history:cleared';
      deviceId: string;
      device: TrackedDevice;
      points: LocationPoint[];
    }
  | {
      type: 'device:snapped';
      deviceId: string;
      snappedPath: Array<{ lat: number; lng: number }>;
    }
  | {
      type: 'location:ack';
      deviceId: string;
      timestamp: number;
      updatesCount: number;
    }
  | {
      type: 'error';
      message: string;
    };
