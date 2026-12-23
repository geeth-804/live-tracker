import { Navigation, Square } from 'lucide-react';
import type { NavTab } from '../types/tracking';

interface TopBarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  isTrackingSelf: boolean;
  onToggleTrackSelf: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'map', label: 'Live Map' },
  { id: 'devices', label: 'Devices' },
  { id: 'places', label: 'Places' },
  { id: 'api', label: 'API & Mobile' },
];

export function TopBar({
  activeTab,
  onTabChange,
  isTrackingSelf,
  onToggleTrackSelf,
}: TopBarProps) {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-4 md:px-6 flex items-center justify-between gap-8 z-30">
      {/* Zone 1: Single text element wordmark */}
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onTabChange('map');
        }}
        className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
      >
        Waypulse
      </a>

      {/* Zone 2: Clean single-line text navigation links */}
      <nav
        aria-label="Primary"
        className="hidden md:flex items-center gap-6 h-full"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`relative h-full px-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-sm ${
                isActive
                  ? 'text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action button */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onToggleTrackSelf}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
            isTrackingSelf
              ? 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600'
              : 'bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-blue-600'
          }`}
        >
          {isTrackingSelf ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop Tracking</span>
            </>
          ) : (
            <>
              <Navigation className="w-3.5 h-3.5" />
              <span>Track This Device</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
