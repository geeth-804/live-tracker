import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, ExternalLink, LocateFixed, Send } from 'lucide-react';
import { slugifyDeviceId } from '../lib/geo';
import type { AppConfig, TrackedDevice } from '../types/tracking';
import type { PushLocationInput } from '../hooks/useTrackingSocket';

interface ApiMobilePanelProps {
  config: AppConfig | null;
  devices: TrackedDevice[];
  activeDeviceId: string;
  onActiveDeviceIdChange: (id: string) => void;
  onOpenMobileMode: (deviceId: string) => void;
  onPushLocation: (payload: PushLocationInput) => Promise<unknown>;
  onAfterApiPush: (deviceId: string) => void;
}

export function ApiMobilePanel({
  config,
  devices,
  activeDeviceId,
  onActiveDeviceIdChange,
  onOpenMobileMode,
  onPushLocation,
  onAfterApiPush,
}: ApiMobilePanelProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'fetch' | 'ws'>('curl');
  const [testLat, setTestLat] = useState('');
  const [testLng, setTestLng] = useState('');
  const [testSpeed, setTestSpeed] = useState('32');
  const [testHeading, setTestHeading] = useState('90');
  const [testStatus, setTestStatus] = useState<{ kind: 'ok' | 'error'; msg: string } | null>(null);
  const [sending, setSending] = useState(false);

  const safeId = slugifyDeviceId(activeDeviceId || 'mobile-1');
  const baseUrl = config?.publicBaseUrl || window.location.origin;
  const wsUrl =
    config?.wsUrl ||
    `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
  const mobileUrl = `${baseUrl}/?mode=mobile&device=${encodeURIComponent(safeId)}`;
  const postEndpoint = `${baseUrl}/api/locations`;

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const curlSnippet = `curl -X POST "${postEndpoint}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "deviceId": "${safeId}",
    "label": "Mobile Tracker",
    "lat": ${testLat || '37.7749'},
    "lng": ${testLng || '-122.4194'},
    "speed": ${Number(testSpeed) || 0},
    "heading": ${Number(testHeading) || 0},
    "source": "api"
  }'`;

  const fetchSnippet = `await fetch("${postEndpoint}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    deviceId: "${safeId}",
    label: "Mobile Tracker",
    lat: ${testLat || '37.7749'},
    lng: ${testLng || '-122.4194'},
    speed: ${Number(testSpeed) || 0},
    heading: ${Number(testHeading) || 0},
    source: "api"
  })
});`;

  const wsSnippet = `const ws = new WebSocket("${wsUrl}");
ws.onopen = () => {
  ws.send(JSON.stringify({
    type: "location:push",
    payload: {
      deviceId: "${safeId}",
      lat: ${testLat || '37.7749'},
      lng: ${testLng || '-122.4194'},
      speed: ${Number(testSpeed) || 0},
      heading: ${Number(testHeading) || 0},
      source: "mobile"
    }
  }));
};`;

  const activeSnippet =
    snippetTab === 'curl'
      ? curlSnippet
      : snippetTab === 'fetch'
      ? fetchSnippet
      : wsSnippet;

  const fillMyGps = () => {
    setTestStatus(null);
    if (!('geolocation' in navigator)) {
      setTestStatus({ kind: 'error', msg: 'Geolocation is not supported in this browser.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setTestLat(pos.coords.latitude.toFixed(6));
        setTestLng(pos.coords.longitude.toFixed(6));
        if (pos.coords.speed !== null && Number.isFinite(pos.coords.speed)) {
          setTestSpeed((pos.coords.speed * 3.6).toFixed(1));
        }
        if (pos.coords.heading !== null && Number.isFinite(pos.coords.heading)) {
          setTestHeading(String(Math.round(pos.coords.heading)));
        }
      },
      (err) => {
        setTestStatus({ kind: 'error', msg: err.message || 'Location permission denied.' });
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const handleTestSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestStatus(null);
    const lat = Number(testLat);
    const lng = Number(testLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setTestStatus({ kind: 'error', msg: 'Enter valid latitude (-90 to 90) and longitude (-180 to 180).' });
      return;
    }
    setSending(true);
    try {
      await onPushLocation({
        deviceId: safeId,
        label: devices.find((d) => d.id === safeId)?.label || safeId,
        category: 'api',
        lat,
        lng,
        speed: testSpeed !== '' ? Number(testSpeed) : null,
        heading: testHeading !== '' ? Number(testHeading) : null,
        source: 'api',
      });
      setTestStatus({ kind: 'ok', msg: `Location sent to ${safeId}.` });
      onAfterApiPush(safeId);
    } catch (err) {
      setTestStatus({
        kind: 'error',
        msg: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto panel-scroll divide-y divide-slate-200">
      {/* Section 1: Mobile QR Pairing */}
      <div className="p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Pair a Mobile Phone
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Scan this code on your smartphone to stream live GPS directly onto the map.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="pair-device-id" className="text-xs font-medium text-slate-700 block">
            Device ID
          </label>
          <input
            id="pair-device-id"
            type="text"
            value={activeDeviceId}
            onChange={(e) => onActiveDeviceIdChange(e.target.value)}
            placeholder="e.g. phone-alex"
            className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
          />
        </div>

        <div className="flex items-center gap-4 pt-1">
          <div className="p-2.5 bg-white border border-slate-200 rounded-xl shrink-0">
            <QRCodeSVG
              value={mobileUrl}
              size={104}
              level="M"
              fgColor="#0F172A"
              bgColor="#FFFFFF"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-mono text-slate-600 break-all leading-snug">
              {mobileUrl}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => copyText('mobile-url', mobileUrl)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                {copiedKey === 'mobile-url' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy link</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => onOpenMobileMode(safeId)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open mobile view</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Tracking REST & WebSocket API */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Tracking API</h2>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            {(
              [
                { id: 'curl', label: 'cURL' },
                { id: 'fetch', label: 'Fetch' },
                { id: 'ws', label: 'WS' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSnippetTab(t.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  snippetTab === t.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto">
          <button
            type="button"
            onClick={() => copyText('snippet', activeSnippet)}
            aria-label="Copy API snippet"
            className="absolute right-2 top-2 p-1.5 text-slate-300 hover:text-white bg-slate-800 rounded"
          >
            {copiedKey === 'snippet' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <pre className="text-[11px] font-mono leading-relaxed pr-8 whitespace-pre">
            {activeSnippet}
          </pre>
        </div>

        <div className="text-xs text-slate-600 space-y-1">
          <div className="flex justify-between gap-2 font-mono">
            <span className="text-slate-500">POST</span>
            <span className="text-slate-800 truncate">/api/locations</span>
          </div>
          <div className="flex justify-between gap-2 font-mono">
            <span className="text-slate-500">GET</span>
            <span className="text-slate-800 truncate">/api/devices</span>
          </div>
          <div className="flex justify-between gap-2 font-mono">
            <span className="text-slate-500">GET</span>
            <span className="text-slate-800 truncate">/api/locations/:id/history</span>
          </div>
          <div className="flex justify-between gap-2 font-mono">
            <span className="text-slate-500">WSS</span>
            <span className="text-slate-800 truncate">/ws</span>
          </div>
        </div>
      </div>

      {/* Section 3: Live API Push Form */}
      <form onSubmit={handleTestSend} className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Send Coordinate Update</h2>
          <button
            type="button"
            onClick={fillMyGps}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            <span>Use my GPS</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Latitude</label>
            <input
              type="text"
              inputMode="decimal"
              value={testLat}
              onChange={(e) => setTestLat(e.target.value)}
              placeholder="37.7749"
              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Longitude</label>
            <input
              type="text"
              inputMode="decimal"
              value={testLng}
              onChange={(e) => setTestLng(e.target.value)}
              placeholder="-122.4194"
              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Speed (km/h)</label>
            <input
              type="number"
              min="0"
              max="500"
              step="0.1"
              value={testSpeed}
              onChange={(e) => setTestSpeed(e.target.value)}
              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block mb-1">Heading (deg)</label>
            <input
              type="number"
              min="0"
              max="360"
              value={testHeading}
              onChange={(e) => setTestHeading(e.target.value)}
              className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={sending}
          className="w-full h-9 inline-flex items-center justify-center gap-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{sending ? 'Sending...' : 'Push to live map'}</span>
        </button>

        {testStatus && (
          <p
            className={`text-xs rounded-md px-2.5 py-1.5 ${
              testStatus.kind === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {testStatus.msg}
          </p>
        )}
      </form>
    </div>
  );
}
