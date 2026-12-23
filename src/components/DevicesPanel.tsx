import { useState } from 'react';
import {
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Route,
  Smartphone,
  Trash2,
  Eraser,
} from 'lucide-react';
import {
  formatCoords,
  formatDistance,
  formatRelativeTime,
  formatSpeed,
  getDeviceStatus,
  slugifyDeviceId,
} from '../lib/geo';
import type { DeviceCategory, LocationPoint, TrackedDevice } from '../types/tracking';

interface DevicesPanelProps {
  devices: TrackedDevice[];
  histories: Record<string, LocationPoint[]>;
  selectedDeviceId: string | null;
  showTrails: boolean;
  staleAfterMs: number;
  now: number;
  hasMapsKey: boolean;
  onSelectDevice: (id: string) => void;
  onToggleTrails: () => void;
  onRegisterDevice: (id: string, label: string, category: DeviceCategory) => Promise<TrackedDevice>;
  onRemoveDevice: (id: string) => Promise<void>;
  onClearHistory: (id: string) => Promise<void>;
  onSnapToRoads: (id: string) => Promise<void>;
  onOpenMobileLink: (id: string) => void;
}

export function DevicesPanel({
  devices,
  histories,
  selectedDeviceId,
  showTrails,
  staleAfterMs,
  now,
  hasMapsKey,
  onSelectDevice,
  onToggleTrails,
  onRegisterDevice,
  onRemoveDevice,
  onClearHistory,
  onSnapToRoads,
  onOpenMobileLink,
}: DevicesPanelProps) {
  const [filter, setFilter] = useState<'all' | 'live' | 'mobile'>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<DeviceCategory>('mobile');
  const [submitting, setSubmitting] = useState(false);
  const [snappingId, setSnappingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = devices.filter((device) => {
    if (filter === 'live') {
      return getDeviceStatus(device.updatedAt, Boolean(device.lastLocation), staleAfterMs, now) === 'live';
    }
    if (filter === 'mobile') {
      return device.category === 'mobile';
    }
    return true;
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const id = slugifyDeviceId(newLabel);
      const created = await onRegisterDevice(id, newLabel.trim(), newCategory);
      setNewLabel('');
      setShowAddForm(false);
      onSelectDevice(created.id);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to register device.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSnap = async (deviceId: string) => {
    setSnappingId(deviceId);
    setFeedback(null);
    try {
      await onSnapToRoads(deviceId);
      setFeedback('Trail snapped to street geometry.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to snap trail to roads.');
    } finally {
      setSnappingId(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header controls */}
      <div className="px-4 py-3 border-b border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Tracked Devices ({devices.length})
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleTrails}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              {showTrails ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showTrails ? 'Trails' : 'Hidden'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </div>

        {/* Interactive filter control */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'live', label: 'Live' },
              { id: 'mobile', label: 'Mobile' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === item.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {showAddForm && (
          <form onSubmit={handleAdd} className="pt-1 space-y-2">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Device name (e.g. Delivery Van 1)"
              className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
            />
            <div className="flex items-center gap-2">
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as DeviceCategory)}
                className="flex-1 h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="mobile">Mobile Phone</option>
                <option value="vehicle">Vehicle</option>
                <option value="asset">Asset Tracker</option>
                <option value="api">API Client</option>
              </select>
              <button
                type="submit"
                disabled={submitting || !newLabel.trim()}
                className="px-3.5 h-9 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {submitting ? 'Saving...' : 'Create'}
              </button>
            </div>
          </form>
        )}

        {feedback && (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
            {feedback}
          </p>
        )}
      </div>

      {/* Device list */}
      <div className="flex-1 min-h-0 overflow-y-auto panel-scroll divide-y divide-slate-100">
        {filtered.length === 0 ? (
          <div className="p-6 text-center">
            <Smartphone className="w-7 h-7 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-800">
              {devices.length === 0 ? 'No devices connected yet' : 'No matching devices'}
            </p>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {devices.length === 0
                ? 'Start sharing GPS from this device, create a tracker above, or scan a QR code from your phone.'
                : 'Switch the filter back to All to view all registered devices.'}
            </p>
          </div>
        ) : (
          filtered.map((device) => {
            const loc = device.lastLocation;
            const pts = histories[device.id] ?? [];
            const status = getDeviceStatus(device.updatedAt, Boolean(loc), staleAfterMs, now);
            const isSelected = device.id === selectedDeviceId;

            return (
              <div
                key={device.id}
                className={`px-4 py-3.5 transition-colors cursor-pointer ${
                  isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                }`}
                onClick={() => onSelectDevice(device.id)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: status === 'idle' ? '#94A3B8' : device.color }}
                      />
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {device.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                      <span>{status === 'live' ? 'Live' : status === 'idle' ? 'Idle' : 'Waiting for GPS'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{device.category}</span>
                      {loc && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeTime(device.updatedAt, now)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                    {pts.length} pts
                  </span>
                </div>

                {loc ? (
                  <div className="mt-2 space-y-1">
                    {device.address && (
                      <p className="text-xs text-slate-700 truncate">{device.address}</p>
                    )}
                    <div className="text-xs font-mono text-slate-500 tabular-nums">
                      {formatCoords(loc.lat, loc.lng, 5)} · {formatSpeed(loc.speed)} · {formatDistance(device.totalDistanceMeters)}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Send GPS updates to <code className="font-mono text-slate-700">{device.id}</code> via mobile QR or API.
                  </p>
                )}

                <div
                  className="mt-2.5 flex flex-wrap items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onOpenMobileLink(device.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 whitespace-nowrap"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Mobile link</span>
                  </button>

                  {hasMapsKey && pts.length >= 2 && (
                    <button
                      type="button"
                      disabled={snappingId === device.id}
                      onClick={() => {
                        void handleSnap(device.id);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                    >
                      {snappingId === device.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Route className="w-3.5 h-3.5" />
                      )}
                      <span>Snap to streets</span>
                    </button>
                  )}

                  {pts.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        void onClearHistory(device.id);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      <span>Clear trail</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      void onRemoveDevice(device.id);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-800 ml-auto whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
