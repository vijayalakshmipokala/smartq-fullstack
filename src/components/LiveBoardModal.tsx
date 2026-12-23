import { useEffect, useState, useCallback } from 'react';
import { X, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { Organization, Branch, Service, QueueSummary } from '../types';
import { QrCodeView } from './QrCodeView';

interface BoardResponse {
  service: { id: string; name: string; prefix: string; counters: string[]; avgDurationMin: number };
  summary: QueueSummary;
  serving: Array<{ tokenCode: string; status: string; counter: string }>;
  waiting: Array<{ tokenCode: string; checkedIn: boolean }>;
  skipped: Array<{ tokenCode: string }>;
}

interface LiveBoardModalProps {
  organization: Organization;
  branch?: Branch;
  service: Service;
  onClose: () => void;
}

export function LiveBoardModal({ organization, branch, service, onClose }: LiveBoardModalProps) {
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const loadBoard = useCallback(async () => {
    try {
      const data = await apiRequest<BoardResponse>(`/api/services/${service.id}/board`);
      setBoard(data);
      setLastUpdated(new Date());
    } finally {
      setLoading(false);
    }
  }, [service.id]);

  useEffect(() => {
    loadBoard();
    const socket = getSocket();
    const handler = (evt: { serviceId?: string }) => {
      if (evt.serviceId === service.id) {
        loadBoard();
      }
    };
    socket.on('queue:updated', handler);
    return () => {
      socket.off('queue:updated', handler);
    };
  }, [service.id, loadBoard]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-4 md:p-8">
      <div className="w-full max-w-6xl bg-slate-900 text-white rounded-xl border border-slate-800 overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 gap-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-400 truncate">
              {organization.name} · {branch?.name || 'Main Branch'} · Lobby Display
            </p>
            <h2 className="text-xl md:text-2xl font-display font-semibold tracking-tight truncate">
              {service.name}
            </h2>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline font-mono text-xs text-slate-400 tabular-nums">
              Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <button
              onClick={loadBoard}
              className="p-2 rounded-md border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label="Refresh display board"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="px-3 py-2 rounded-md border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <X className="w-4 h-4" /> Close
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800 overflow-y-auto">
          <div className="lg:col-span-7 p-6 md:p-10 flex flex-col justify-between bg-slate-950/60">
            <div>
              <p className="text-sm text-slate-400 mb-3">Now Serving</p>
              {loading ? (
                <div className="h-32 rounded-lg bg-slate-800/50 animate-pulse" />
              ) : board?.serving && board.serving.length > 0 ? (
                <div className="space-y-4">
                  {board.serving.map((item) => (
                    <div
                      key={item.tokenCode}
                      className="flex items-baseline justify-between border-b border-slate-800 pb-4 last:border-b-0"
                    >
                      <div>
                        <span className="font-mono text-5xl md:text-7xl font-bold tracking-tight tabular-nums text-white">
                          {item.tokenCode}
                        </span>
                        <p className="text-sm text-emerald-400 mt-1">
                          {item.status === 'called' ? 'Please proceed now' : 'In service'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-slate-400">Counter</p>
                        <p className="font-display text-2xl md:text-3xl font-semibold text-blue-400">
                          {item.counter}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-12">
                  <p className="font-mono text-4xl text-slate-600">—</p>
                  <p className="text-sm text-slate-400 mt-2">No token is actively called right now.</p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-6 pt-8 mt-8 border-t border-slate-800">
              <div>
                <p className="text-xs text-slate-400">Waiting</p>
                <p className="font-mono text-2xl font-semibold tabular-nums mt-1">{board?.summary.waitingCount ?? 0}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Estimated Wait</p>
                <p className="font-mono text-2xl font-semibold tabular-nums mt-1">{board?.summary.estimatedWaitMin ?? 0}m</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Served Today</p>
                <p className="font-mono text-2xl font-semibold tabular-nums mt-1">{board?.summary.completedCount ?? 0}</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 p-6 md:p-8 flex flex-col justify-between gap-6">
            <div>
              <h3 className="font-display text-base font-semibold text-white mb-4">Up Next</h3>
              {board?.waiting && board.waiting.length > 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  {board.waiting.map((tok, i) => (
                    <div
                      key={tok.tokenCode}
                      className="flex items-center justify-between px-3 py-2.5 rounded-md border border-slate-800 bg-slate-950/50"
                    >
                      <span className="font-mono text-lg font-semibold tabular-nums">{tok.tokenCode}</span>
                      <span className="text-xs text-slate-400 tabular-nums">#{i + 1}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400">The waiting queue is currently empty.</p>
              )}

              {board?.skipped && board.skipped.length > 0 && (
                <div className="mt-6 pt-5 border-t border-slate-800">
                  <p className="text-xs text-amber-400 mb-2">Skipped (See Desk to Recall)</p>
                  <div className="flex flex-wrap gap-3 font-mono text-sm text-slate-300 tabular-nums">
                    {board.skipped.map((s) => (
                      <span key={s.tokenCode}>{s.tokenCode}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {branch && (
              <div className="flex items-center gap-4 pt-6 border-t border-slate-800">
                <QrCodeView value={branch.qrVenueCode} size={84} className="shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white">Join from your phone</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Scan at arrival or enter venue code <span className="font-mono text-slate-200">{branch.qrVenueCode}</span>.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
