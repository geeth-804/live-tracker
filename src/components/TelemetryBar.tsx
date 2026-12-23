import { X, Route } from 'lucide-react';
import {
  formatCoords,
  formatDistance,
  formatDuration,
  formatHeadingCardinal,
  formatRelativeTime,
  formatSpeed,
  getDeviceStatus,
} from '../lib/geo';
import type { ReverseGeocodeResult, RouteSummary, TrackedDevice } from '../types/tracking';

interface TelemetryBarProps {
  device: TrackedDevice;
  geocode: ReverseGeocodeResult | null;
  routeSummary: RouteSummary | null;
  staleAfterMs: number;
  now: number;
  onClearRoute: () => void;
  onClose: () => void;
}

export function TelemetryBar({
  device,
  geocode,
  routeSummary,
  staleAfterMs,
  now,
  onClearRoute,
  onClose,
}: TelemetryBarProps) {
  const loc = device.lastLocation;
  const status = getDeviceStatus(device.updatedAt, Boolean(loc), staleAfterMs, now);
  const statusLabel =
    status === 'live' ? 'Live' : status === 'idle' ? 'Idle' : 'Awaiting GPS';
  const streetLine =
    geocode?.formattedAddress || device.address || (loc ? formatCoords(loc.lat, loc.lng) : 'No coordinates received yet');

  return (
    <div className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-md px-4 py-3 w-full max-w-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {status === 'live' && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-emerald-600 shrink-0"
              />
            )}
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {device.label}
            </h3>
            <span className="text-xs text-slate-500 whitespace-nowrap">
              {statusLabel}
            </span>
            {loc && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-xs text-slate-500 whitespace-nowrap tabular-nums">
                  {formatRelativeTime(device.updatedAt, now)}
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-0.5 truncate">
            {streetLine}
            {geocode?.nearestLandmark?.name && (
              <span className="text-slate-400">
                {' '}· near {geocode.nearestLandmark.name}
              </span>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Hide device readout"
          className="p-1 text-slate-400 hover:text-slate-700 rounded transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {loc && (
        <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <div className="text-slate-500">Speed</div>
            <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
              {formatSpeed(loc.speed)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Heading</div>
            <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
              {formatHeadingCardinal(loc.heading)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Trail</div>
            <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
              {formatDistance(device.totalDistanceMeters)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Accuracy</div>
            <div className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
              {loc.accuracy !== null ? `±${Math.round(loc.accuracy)} m` : '--'}
            </div>
          </div>
        </div>
      )}

      {routeSummary && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Route className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="text-slate-700 truncate">
              To <strong className="font-medium text-slate-900">{routeSummary.destinationName}</strong>
              {' · '}
              <span className="font-mono tabular-nums">{formatDistance(routeSummary.distanceMeters)}</span>
              {' · '}
              <span className="font-mono tabular-nums">{formatDuration(routeSummary.durationMillis)}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClearRoute}
            className="text-blue-600 hover:text-blue-800 font-medium whitespace-nowrap shrink-0"
          >
            Clear route
          </button>
        </div>
      )}
    </div>
  );
}
