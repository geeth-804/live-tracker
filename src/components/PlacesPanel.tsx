import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Route } from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { formatDistance, haversineMeters } from '../lib/geo';
import type { NearbyPlace, PlaceCategoryId } from '../types/tracking';

interface PlacesPanelProps {
  hasMapsKey: boolean;
  searchCenter: { lat: number; lng: number };
  searchCenterLabel: string;
  places: NearbyPlace[];
  selectedPlaceId: string | null;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING';
  onTravelModeChange: (mode: 'DRIVING' | 'WALKING' | 'BICYCLING') => void;
  onPlacesChange: (places: NearbyPlace[]) => void;
  onSelectPlace: (place: NearbyPlace) => void;
  onRouteToPlace: (place: NearbyPlace) => void;
}

const CATEGORIES: Array<{ id: PlaceCategoryId; label: string; types: string[] }> = [
  { id: 'streets', label: 'Streets', types: [] },
  { id: 'all', label: 'All Nearby', types: [] },
  { id: 'restaurant', label: 'Restaurants', types: ['restaurant'] },
  { id: 'cafe', label: 'Cafes', types: ['cafe'] },
  { id: 'gas_station', label: 'Fuel & EV', types: ['gas_station', 'electric_vehicle_charging_station'] },
  { id: 'transit_station', label: 'Transit', types: ['transit_station'] },
  { id: 'hospital', label: 'Hospitals', types: ['hospital'] },
  { id: 'park', label: 'Parks', types: ['park'] },
];

function PlacesPanelView({
  searchCenter,
  searchCenterLabel,
  places,
  selectedPlaceId,
  travelMode,
  category,
  categories,
  isLoading,
  error,
  onCategoryChange,
  onRefresh,
  onTravelModeChange,
  onSelectPlace,
  onRouteToPlace,
}: {
  searchCenter: { lat: number; lng: number };
  searchCenterLabel: string;
  places: NearbyPlace[];
  selectedPlaceId: string | null;
  travelMode: 'DRIVING' | 'WALKING' | 'BICYCLING';
  category: PlaceCategoryId;
  categories: Array<{ id: PlaceCategoryId; label: string; types: string[] }>;
  isLoading: boolean;
  error: string | null;
  onCategoryChange: (cat: PlaceCategoryId) => void;
  onRefresh: () => void;
  onTravelModeChange: (mode: 'DRIVING' | 'WALKING' | 'BICYCLING') => void;
  onSelectPlace: (place: NearbyPlace) => void;
  onRouteToPlace: (place: NearbyPlace) => void;
}) {
  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">Nearby Places</h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              Around {searchCenterLabel}
            </p>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onRefresh}
            aria-label="Refresh nearby places"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onCategoryChange(cat.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                category === cat.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-xs text-slate-500">Route mode</span>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            {(
              [
                { id: 'DRIVING', label: 'Drive' },
                { id: 'WALKING', label: 'Walk' },
                { id: 'BICYCLING', label: 'Bike' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => onTravelModeChange(mode.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  travelMode === mode.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto panel-scroll divide-y divide-slate-100">
        {isLoading && places.length === 0 ? (
          <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Searching real-world places...</span>
          </div>
        ) : error ? (
          <div className="p-4 m-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="font-semibold underline"
            >
              Try again
            </button>
          </div>
        ) : places.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No places found in this area. Try panning the map or choosing another category.
          </div>
        ) : (
          places.map((place) => {
            const dist = haversineMeters(
              searchCenter.lat,
              searchCenter.lng,
              place.lat,
              place.lng
            );
            const isSelected = place.id === selectedPlaceId;
            return (
              <div
                key={place.id}
                onClick={() => onSelectPlace(place)}
                className={`px-4 py-3 cursor-pointer transition-colors ${
                  isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {place.name}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 tabular-nums capitalize">
                    <span>{place.typeLabel}</span>
                    {place.rating !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {place.rating.toFixed(1)}
                          {place.ratingCount ? ` (${place.ratingCount})` : ''}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{formatDistance(dist)}</span>
                  </div>
                </div>

                {place.address && (
                  <p className="text-xs text-slate-600 mt-1 truncate">{place.address}</p>
                )}

                <div
                  className="mt-2 flex items-center gap-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onRouteToPlace(place)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 whitespace-nowrap"
                  >
                    <Route className="w-3.5 h-3.5" />
                    <span>Route here</span>
                  </button>
                  {place.googleMapsUri && (
                    <a
                      href={place.googleMapsUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open in Maps</span>
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function GooglePlacesPanel(props: Omit<PlacesPanelProps, 'hasMapsKey'>) {
  const placesLib = useMapsLibrary('places');
  const [category, setCategory] = useState<PlaceCategoryId>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const onPlacesChangeRef = useRef(props.onPlacesChange);
  useEffect(() => {
    onPlacesChangeRef.current = props.onPlacesChange;
  });

  const centerKey = `${props.searchCenter.lat.toFixed(3)},${props.searchCenter.lng.toFixed(3)}`;

  const fetchNearby = useCallback(
    async (force = false) => {
      if (!placesLib) return;
      const catDef = CATEGORIES.find((c) => c.id === category) ?? CATEGORIES[0];
      const reqKey = `${centerKey}:${category}`;
      if (!force && lastFetchedKeyRef.current === reqKey) return;
      lastFetchedKeyRef.current = reqKey;

      setIsLoading(true);
      setError(null);

      try {
        const request: google.maps.places.SearchNearbyRequest = {
          fields: [
            'id',
            'displayName',
            'formattedAddress',
            'location',
            'primaryTypeDisplayName',
            'rating',
            'userRatingCount',
            'googleMapsURI',
            'regularOpeningHours',
          ],
          locationRestriction: {
            center: { lat: props.searchCenter.lat, lng: props.searchCenter.lng },
            radius: 1800,
          },
          maxResultCount: 15,
          rankPreference: placesLib.SearchNearbyRankPreference.DISTANCE,
          ...(catDef.types.length > 0 ? { includedTypes: catDef.types } : {}),
        };

        const { places: results } = await placesLib.Place.searchNearby(request);
        const mapped: NearbyPlace[] = (results ?? [])
          .filter((p) => p.location)
          .map((p) => ({
            id: p.id || `${p.location!.lat()},${p.location!.lng()}`,
            name: p.displayName || 'Unnamed place',
            address: p.formattedAddress || '',
            lat: p.location!.lat(),
            lng: p.location!.lng(),
            typeLabel: p.primaryTypeDisplayName || 'Place',
            rating: p.rating ?? null,
            ratingCount: p.userRatingCount ?? null,
            openNow: null,
            googleMapsUri: p.googleMapsURI ?? null,
          }));
        onPlacesChangeRef.current(mapped);
      } catch (err) {
        console.error('Nearby places search failed:', err);
        setError('Unable to load nearby real-world places right now.');
      } finally {
        setIsLoading(false);
      }
    },
    [placesLib, category, centerKey, props.searchCenter.lat, props.searchCenter.lng]
  );

  useEffect(() => {
    if (!placesLib) return;
    void fetchNearby(false);
  }, [placesLib, category, centerKey, fetchNearby]);

  return (
    <PlacesPanelView
      searchCenter={props.searchCenter}
      searchCenterLabel={props.searchCenterLabel}
      places={props.places}
      selectedPlaceId={props.selectedPlaceId}
      travelMode={props.travelMode}
      category={category}
      categories={CATEGORIES.filter((c) => c.id !== 'streets')}
      isLoading={isLoading}
      error={error}
      onCategoryChange={setCategory}
      onRefresh={() => {
        void fetchNearby(true);
      }}
      onTravelModeChange={props.onTravelModeChange}
      onSelectPlace={props.onSelectPlace}
      onRouteToPlace={props.onRouteToPlace}
    />
  );
}

function OsmPlacesPanel(props: Omit<PlacesPanelProps, 'hasMapsKey'>) {
  const [category, setCategory] = useState<PlaceCategoryId>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const onPlacesChangeRef = useRef(props.onPlacesChange);
  useEffect(() => {
    onPlacesChangeRef.current = props.onPlacesChange;
  });

  const centerKey = `${props.searchCenter.lat.toFixed(3)},${props.searchCenter.lng.toFixed(3)}`;

  const fetchNearby = useCallback(
    async (force = false) => {
      const reqKey = `${centerKey}:${category}`;
      if (!force && lastFetchedKeyRef.current === reqKey) return;
      lastFetchedKeyRef.current = reqKey;

      setIsLoading(true);
      setError(null);

      try {
        if (category === 'streets') {
          const res = await fetch('/api/osm/streets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              lat: props.searchCenter.lat,
              lng: props.searchCenter.lng,
              radius: 750,
            }),
          });
          const data = (await res.json()) as { streets?: NearbyPlace[]; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Unable to load nearby streets.');
          }
          onPlacesChangeRef.current(data.streets ?? []);
        } else {
          const res = await fetch('/api/osm/nearby-places', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              lat: props.searchCenter.lat,
              lng: props.searchCenter.lng,
              radius: 1500,
              category,
            }),
          });
          const data = (await res.json()) as { places?: NearbyPlace[]; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Unable to load nearby places.');
          }
          onPlacesChangeRef.current(data.places ?? []);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load nearby places.');
      } finally {
        setIsLoading(false);
      }
    },
    [category, centerKey, props.searchCenter.lat, props.searchCenter.lng]
  );

  useEffect(() => {
    void fetchNearby(false);
  }, [category, centerKey, fetchNearby]);

  return (
    <PlacesPanelView
      searchCenter={props.searchCenter}
      searchCenterLabel={props.searchCenterLabel}
      places={props.places}
      selectedPlaceId={props.selectedPlaceId}
      travelMode={props.travelMode}
      category={category}
      categories={CATEGORIES}
      isLoading={isLoading}
      error={error}
      onCategoryChange={setCategory}
      onRefresh={() => {
        void fetchNearby(true);
      }}
      onTravelModeChange={props.onTravelModeChange}
      onSelectPlace={props.onSelectPlace}
      onRouteToPlace={props.onRouteToPlace}
    />
  );
}

export function PlacesPanel(props: PlacesPanelProps) {
  if (!props.hasMapsKey) {
    return (
      <OsmPlacesPanel
        searchCenter={props.searchCenter}
        searchCenterLabel={props.searchCenterLabel}
        places={props.places}
        selectedPlaceId={props.selectedPlaceId}
        travelMode={props.travelMode}
        onTravelModeChange={props.onTravelModeChange}
        onPlacesChange={props.onPlacesChange}
        onSelectPlace={props.onSelectPlace}
        onRouteToPlace={props.onRouteToPlace}
      />
    );
  }
  return (
    <GooglePlacesPanel
      searchCenter={props.searchCenter}
      searchCenterLabel={props.searchCenterLabel}
      places={props.places}
      selectedPlaceId={props.selectedPlaceId}
      travelMode={props.travelMode}
      onTravelModeChange={props.onTravelModeChange}
      onPlacesChange={props.onPlacesChange}
      onSelectPlace={props.onSelectPlace}
      onRouteToPlace={props.onRouteToPlace}
    />
  );
}
