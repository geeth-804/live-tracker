import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import type { NearbyPlace } from '../types/tracking';

interface PlaceSearchBarProps {
  hasMapsKey: boolean;
  biasCenter: { lat: number; lng: number };
  placeholder?: string;
  onPlaceSelect: (place: NearbyPlace, viewport?: google.maps.LatLngBounds | null) => void;
}

function GooglePlaceSearchBar({
  biasCenter,
  placeholder = 'Search streets, addresses, or places...',
  onPlaceSelect,
}: Omit<PlaceSearchBarProps, 'hasMapsKey'>) {
  const placesLib = useMapsLibrary('places');
  const [inputValue, setInputValue] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  const { suggestions, isLoading, error, retry, resetSession } =
    useAutocompleteSuggestions(inputValue, {
      locationBias: {
        center: biasCenter,
        radius: 25_000,
      },
    });

  const handleSelect = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      const place = suggestion.placePrediction.toPlace();
      try {
        await place.fetchFields({
          fields: [
            'id',
            'displayName',
            'formattedAddress',
            'location',
            'viewport',
            'primaryTypeDisplayName',
            'rating',
            'userRatingCount',
            'googleMapsURI',
          ],
        });
        if (place.location) {
          onPlaceSelect(
            {
              id: place.id || suggestion.placePrediction.placeId || String(Date.now()),
              name: place.displayName || suggestion.placePrediction.text?.text || 'Selected place',
              address: place.formattedAddress || '',
              lat: place.location.lat(),
              lng: place.location.lng(),
              typeLabel: place.primaryTypeDisplayName || 'Place',
              rating: place.rating ?? null,
              ratingCount: place.userRatingCount ?? null,
              openNow: null,
              googleMapsUri: place.googleMapsURI ?? null,
            },
            place.viewport ?? null
          );
        }
        setInputValue('');
        setIsOpen(false);
        resetSession();
      } catch (err) {
        console.error('Failed to fetch place details:', err);
      }
    },
    [placesLib, onPlaceSelect, resetSession]
  );

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          aria-label="Search streets and real-world places"
          className="w-full h-10 pl-9 pr-9 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 transition-colors"
        />
        {isLoading ? (
          <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3" />
        ) : (
          inputValue && (
            <button
              type="button"
              onClick={() => {
                setInputValue('');
                setIsOpen(false);
                resetSession();
              }}
              aria-label="Clear search"
              className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )
        )}
      </div>

      {isOpen && (error || suggestions.length > 0) && (
        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden z-[600] max-h-72 overflow-y-auto">
          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50 flex items-center justify-between gap-2">
              <span>Unable to fetch place suggestions.</span>
              <button
                type="button"
                onClick={retry}
                className="font-semibold underline whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {suggestions.map((suggestion) => {
            const pred = suggestion.placePrediction;
            if (!pred) return null;
            const mainText = pred.mainText?.text || pred.text?.text || '';
            const secondaryText = pred.secondaryText?.text || '';
            return (
              <button
                key={pred.placeId || mainText}
                type="button"
                onClick={() => {
                  void handleSelect(suggestion);
                }}
                className="w-full text-left px-3 py-2.5 flex items-start gap-2.5 hover:bg-slate-50 border-b border-slate-100 last:border-b-0 transition-colors"
              >
                <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {mainText}
                  </div>
                  {secondaryText && (
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {secondaryText}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function OsmPlaceSearchBar({
  biasCenter,
  placeholder = 'Search streets, addresses, or places...',
  onPlaceSelect,
}: Omit<PlaceSearchBarProps, 'hasMapsKey'>) {
  const [inputValue, setInputValue] = useState('');
  const [results, setResults] = useState<NearbyPlace[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastQueryRef = useRef<string>('');

  const trimmed = inputValue.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || lastQueryRef.current === trimmed) return;
      lastQueryRef.current = trimmed;
      setIsLoading(true);
      setError(null);

      const url = `/api/osm/search?q=${encodeURIComponent(trimmed)}&lat=${biasCenter.lat}&lng=${biasCenter.lng}`;
      fetch(url)
        .then(async (res) => {
          if (!res.ok) throw new Error('Search unavailable');
          return (await res.json()) as { places: NearbyPlace[] };
        })
        .then((data) => {
          if (cancelled) return;
          setResults(data.places ?? []);
          setIsLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setResults([]);
          setError('Unable to search streets right now.');
          setIsLoading(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, biasCenter.lat, biasCenter.lng]);

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            lastQueryRef.current = '';
            setInputValue(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          aria-label="Search streets and real-world places"
          className="w-full h-10 pl-9 pr-9 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 transition-colors"
        />
        {isLoading ? (
          <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3" />
        ) : (
          inputValue && (
            <button
              type="button"
              onClick={() => {
                lastQueryRef.current = '';
                setInputValue('');
                setResults([]);
                setIsOpen(false);
              }}
              aria-label="Clear search"
              className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )
        )}
      </div>

      {isOpen && (error || results.length > 0) && (
        <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden z-[600] max-h-72 overflow-y-auto">
          {error && (
            <div className="p-3 text-xs text-red-700 bg-red-50">{error}</div>
          )}
          {results.map((place) => (
            <button
              key={place.id}
              type="button"
              onClick={() => {
                onPlaceSelect(place, null);
                setInputValue('');
                setResults([]);
                setIsOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 flex items-start gap-2.5 hover:bg-slate-50 border-b border-slate-100 last:border-b-0 transition-colors"
            >
              <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 truncate">
                  {place.name}
                </div>
                <div className="text-xs text-slate-500 truncate mt-0.5">
                  {place.address}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PlaceSearchBar(props: PlaceSearchBarProps) {
  if (!props.hasMapsKey) {
    return (
      <OsmPlaceSearchBar
        biasCenter={props.biasCenter}
        placeholder={props.placeholder}
        onPlaceSelect={props.onPlaceSelect}
      />
    );
  }
  return (
    <GooglePlaceSearchBar
      biasCenter={props.biasCenter}
      placeholder={props.placeholder}
      onPlaceSelect={props.onPlaceSelect}
    />
  );
}
