import { useEffect, useState, useCallback, type FormEvent } from 'react';
import {
  Play,
  CheckCircle2,
  SkipForward,
  RotateCcw,
  UserX,
  QrCode,
  UserPlus,
  Megaphone,
  Tv,
} from 'lucide-react';
import { apiRequest, statusLabel, statusColorClass } from '../lib/api';
import { getSocket } from '../lib/socket';
import type {
  Appointment,
  Branch,
  Organization,
  QueueSummary,
  QueueToken,
  SafeUser,
  Service,
} from '../types';
import { LiveBoardModal } from './LiveBoardModal';

interface WorkspacePayload {
  organization: Organization;
  organizations: Organization[];
  branches: Branch[];
  services: Service[];
  tokens: QueueToken[];
  appointments: Appointment[];
  queueSummaries: Record<string, QueueSummary>;
  today: string;
}

interface StaffConsoleProps {
  user: SafeUser;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function StaffConsole({ user, onToast }: StaffConsoleProps) {
  const [selectedOrgId, setSelectedOrgId] = useState<string>(user.organizationId || '');
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'queue' | 'appointments' | 'qr'>('queue');
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [selectedCounter, setSelectedCounter] = useState<string>(user.assignedCounter || '');
  const [busy, setBusy] = useState(false);

  // Walk-in form
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');

  // QR check-in
  const [qrCodeInput, setQrCodeInput] = useState('');
  const [qrResult, setQrResult] = useState<{ type: 'token' | 'appointment'; label: string; name: string } | null>(null);

  const [boardOpen, setBoardOpen] = useState(false);

  const loadWorkspace = useCallback(async (orgOverride?: string) => {
    try {
      const target = orgOverride ?? selectedOrgId;
      const query = target ? `?organizationId=${encodeURIComponent(target)}` : '';
      const data = await apiRequest<WorkspacePayload>(`/api/staff/workspace${query}`);
      setWorkspace(data);
      if (!selectedOrgId && data.organization) setSelectedOrgId(data.organization.id);
      setSelectedServiceId((prev) => {
        if (prev && data.services.some((s) => s.id === prev)) return prev;
        const firstQueue = data.services.find((s) => s.bookingMode === 'queue');
        return firstQueue?.id || data.services[0]?.id || '';
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load counter workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedOrgId, onToast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    const socket = getSocket();
    const refresh = () => loadWorkspace();
    socket.on('queue:updated', refresh);
    socket.on('appointment:updated', refresh);
    return () => {
      socket.off('queue:updated', refresh);
      socket.off('appointment:updated', refresh);
    };
  }, [loadWorkspace]);

  const activeService = workspace?.services.find((s) => s.id === selectedServiceId) || null;
  const activeBranch = activeService
    ? workspace?.branches.find((b) => b.id === activeService.branchId)
    : undefined;
  const effectiveCounter = selectedCounter || activeService?.counters[0] || 'Counter 1';

  const serviceTokens = workspace?.tokens.filter((t) => t.serviceId === activeService?.id) || [];
  const currentToken =
    serviceTokens.find((t) => t.status === 'serving') ||
    serviceTokens.find((t) => t.status === 'called') ||
    null;
  const waitingTokens = serviceTokens.filter((t) => t.status === 'waiting');
  const skippedTokens = serviceTokens.filter((t) => t.status === 'skipped');
  const summary = activeService ? workspace?.queueSummaries[activeService.id] : null;

  const handleCallNext = async () => {
    if (!activeService) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ token: QueueToken }>(`/api/staff/services/${activeService.id}/call-next`, {
        method: 'POST',
        body: JSON.stringify({ counter: effectiveCounter }),
      });
      onToast(`Called ${res.token.tokenCode} to ${effectiveCounter}.`, 'success');
      await loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to call next token.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTokenAction = async (
    tokenId: string,
    action: 'recall' | 'start' | 'complete' | 'skip' | 'no_show' | 'check_in'
  ) => {
    setBusy(true);
    try {
      await apiRequest(`/api/staff/tokens/${tokenId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, counter: effectiveCounter }),
      });
      onToast(`Token updated: ${action.replace('_', ' ')}.`, 'success');
      await loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAppointmentAction = async (
    aptId: string,
    action: 'check_in' | 'start' | 'complete' | 'no_show' | 'cancel'
  ) => {
    setBusy(true);
    try {
      await apiRequest(`/api/staff/appointments/${aptId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, counter: effectiveCounter }),
      });
      onToast(`Appointment updated: ${action.replace('_', ' ')}.`, 'success');
      await loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleWalkIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeService || !walkInName.trim()) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ token: QueueToken }>('/api/staff/walk-in', {
        method: 'POST',
        body: JSON.stringify({
          serviceId: activeService.id,
          customerName: walkInName.trim(),
          customerPhone: walkInPhone.trim() || undefined,
        }),
      });
      setWalkInName('');
      setWalkInPhone('');
      onToast(`Issued walk-in token ${res.token.tokenCode}.`, 'success');
      await loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not add walk-in.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQrSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!qrCodeInput.trim()) return;
    setBusy(true);
    setQrResult(null);
    try {
      const res = await apiRequest<{ type: 'token' | 'appointment'; record: { tokenCode?: string; referenceCode?: string; customerName: string } }>('/api/staff/qr-checkin', {
        method: 'POST',
        body: JSON.stringify({ code: qrCodeInput.trim() }),
      });
      const label = res.record.tokenCode || res.record.referenceCode || 'Pass';
      setQrResult({ type: res.type, label, name: res.record.customerName });
      setQrCodeInput('');
      onToast(`Checked in ${label} (${res.record.customerName}).`, 'success');
      await loadWorkspace();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'QR check-in failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="h-10 w-64 bg-slate-100 rounded animate-pulse" />
        <div className="h-64 bg-slate-100 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!workspace || !workspace.organization) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center">
        <h2 className="font-display text-xl font-semibold text-slate-900">No organization assigned</h2>
        <p className="text-sm text-slate-600 mt-2">Ask an administrator to assign your staff account to an approved organization.</p>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-64px)] bg-slate-50/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Console Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <p className="text-xs text-slate-500">
              Staff Counter Console · {workspace.organization.name} · {workspace.today}
            </p>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Daily Service Operations
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {user.role === 'super_admin' && workspace.organizations.length > 1 && (
              <select
                value={selectedOrgId}
                onChange={(e) => {
                  setSelectedOrgId(e.target.value);
                  loadWorkspace(e.target.value);
                }}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {workspace.organizations.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              <button
                onClick={() => setActiveTab('queue')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${activeTab === 'queue' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Live Queue
              </button>
              <button
                onClick={() => setActiveTab('appointments')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${activeTab === 'appointments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Appointments ({workspace.appointments.length})
              </button>
              <button
                onClick={() => setActiveTab('qr')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${activeTab === 'qr' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                QR Check-In
              </button>
            </div>

            {activeService?.bookingMode === 'queue' && (
              <button
                onClick={() => setBoardOpen(true)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Tv className="w-3.5 h-3.5" /> Lobby Board
              </button>
            )}
          </div>
        </div>

        {activeTab === 'queue' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-6">
            {/* Left Sidebar: Service & Counter Selector */}
            <aside className="lg:col-span-3 space-y-5">
              <div>
                <p className="text-xs font-medium text-slate-600 mb-2">Queue Services</p>
                <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
                  {workspace.services
                    .filter((s) => s.bookingMode === 'queue')
                    .map((srv) => {
                      const sum = workspace.queueSummaries[srv.id];
                      const active = srv.id === selectedServiceId;
                      return (
                        <button
                          key={srv.id}
                          onClick={() => {
                            setSelectedServiceId(srv.id);
                            setSelectedCounter(srv.counters[0] || 'Counter 1');
                          }}
                          className={`w-full text-left px-4 py-3 transition-colors ${active ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                        >
                          <p className={`text-sm font-medium ${active ? 'text-blue-900' : 'text-slate-900'}`}>
                            {srv.name}
                          </p>
                          <p className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
                            {sum?.waitingCount ?? 0} waiting · Now {sum?.nowServingToken || '—'}
                          </p>
                        </button>
                      );
                    })}
                </div>
              </div>

              {activeService && (
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">Active Counter</label>
                  <select
                    value={effectiveCounter}
                    onChange={(e) => setSelectedCounter(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {activeService.counters.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Walk-in Quick Issue */}
              {activeService && activeService.bookingMode === 'queue' && (
                <form onSubmit={handleWalkIn} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-slate-500" /> Issue Walk-In Token
                  </h3>
                  <input
                    type="text"
                    required
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="Customer name"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <input
                    type="tel"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2 text-xs font-medium text-slate-800 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    Add Walk-In
                  </button>
                </form>
              )}
            </aside>

            {/* Main Counter Stage */}
            <div className="lg:col-span-9 space-y-6">
              {activeService && activeService.bookingMode === 'queue' ? (
                <>
                  <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6">
                      <div>
                        <p className="text-xs text-slate-500">
                          {activeService.name} · {effectiveCounter} · {activeBranch?.name || 'Branch'}
                        </p>
                        {currentToken ? (
                          <>
                            <div className="flex items-baseline gap-4 mt-2">
                              <span className="font-mono text-5xl sm:text-6xl font-bold tracking-tight tabular-nums text-slate-900">
                                {currentToken.tokenCode}
                              </span>
                              <span className={`text-sm font-medium ${statusColorClass(currentToken.status)}`}>
                                {statusLabel(currentToken.status)}
                              </span>
                            </div>
                            <p className="text-sm text-slate-700 mt-2">
                              {currentToken.customerName} · <span className="font-mono text-xs text-slate-500">{currentToken.customerPhone}</span>
                            </p>
                          </>
                        ) : (
                          <div className="mt-3">
                            <p className="font-mono text-4xl font-semibold text-slate-300">Ready</p>
                            <p className="text-sm text-slate-500 mt-1">
                              Call the next waiting token to begin serving at {effectiveCounter}.
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-2 shrink-0">
                        <button
                          disabled={busy || waitingTokens.length === 0}
                          onClick={handleCallNext}
                          className="px-5 py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
                        >
                          <Megaphone className="w-4 h-4" /> Call Next ({waitingTokens.length})
                        </button>
                      </div>
                    </div>

                    {currentToken && (
                      <div className="flex flex-wrap items-center gap-2 pt-6 mt-6 border-t border-slate-200">
                        {currentToken.status === 'called' && (
                          <button
                            disabled={busy}
                            onClick={() => handleTokenAction(currentToken.id, 'start')}
                            className="px-4 py-2 bg-emerald-700 text-white text-xs font-medium rounded-md hover:bg-emerald-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" /> Start Service
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => handleTokenAction(currentToken.id, 'complete')}
                          className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-md hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Complete
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => handleTokenAction(currentToken.id, 'recall')}
                          className="px-3.5 py-2 border border-slate-300 text-slate-700 text-xs font-medium rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Recall
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => handleTokenAction(currentToken.id, 'skip')}
                          className="px-3.5 py-2 border border-amber-300 text-amber-800 text-xs font-medium rounded-md hover:bg-amber-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <SkipForward className="w-3.5 h-3.5" /> Skip
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => handleTokenAction(currentToken.id, 'no_show')}
                          className="px-3.5 py-2 border border-red-200 text-red-700 text-xs font-medium rounded-md hover:bg-red-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <UserX className="w-3.5 h-3.5" /> No-Show
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-6 pt-6 mt-6 border-t border-slate-100">
                      <div>
                        <p className="text-xs text-slate-500">Waiting</p>
                        <p className="font-mono text-xl font-semibold tabular-nums text-slate-900 mt-0.5">{summary?.waitingCount ?? 0}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Skipped</p>
                        <p className="font-mono text-xl font-semibold tabular-nums text-amber-700 mt-0.5">{summary?.skippedCount ?? 0}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Completed Today</p>
                        <p className="font-mono text-xl font-semibold tabular-nums text-emerald-700 mt-0.5">{summary?.completedCount ?? 0}</p>
                      </div>
                    </div>
                  </div>

                  {/* Waiting List Table */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-slate-900">Waiting Queue</h2>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">{waitingTokens.length} waiting</span>
                    </div>
                    {waitingTokens.length === 0 ? (
                      <p className="px-6 py-8 text-sm text-slate-500 text-center">Queue is clear. Waiting customers will appear live.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="text-left font-medium px-6 py-2.5">Token</th>
                              <th className="text-left font-medium px-4 py-2.5">Customer</th>
                              <th className="text-left font-medium px-4 py-2.5">Source</th>
                              <th className="text-left font-medium px-4 py-2.5">Check-In</th>
                              <th className="text-right font-medium px-6 py-2.5">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {waitingTokens.map((t) => (
                              <tr key={t.id} className="hover:bg-slate-50/70">
                                <td className="px-6 py-3 font-mono font-semibold tabular-nums text-slate-900">{t.tokenCode}</td>
                                <td className="px-4 py-3 text-slate-800">{t.customerName}</td>
                                <td className="px-4 py-3 text-xs text-slate-500">{t.source === 'qr_venue' ? 'Venue QR' : t.source === 'walk_in' ? 'Walk-In' : 'Remote'}</td>
                                <td className="px-4 py-3 text-xs">{t.checkedIn ? <span className="text-emerald-700 font-medium">Checked In</span> : <span className="text-slate-500">En route</span>}</td>
                                <td className="px-6 py-3 text-right">
                                  <button
                                    onClick={() => handleTokenAction(t.id, t.checkedIn ? 'start' : 'check_in')}
                                    className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                                  >
                                    {t.checkedIn ? 'Serve Now' : 'Check In'}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Skipped Tokens */}
                  {skippedTokens.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-6 py-3.5 border-b border-slate-200">
                        <h3 className="font-display text-sm font-semibold text-amber-800">Skipped Tokens</h3>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {skippedTokens.map((t) => (
                          <div key={t.id} className="px-6 py-3 flex items-center justify-between gap-4">
                            <div>
                              <span className="font-mono font-semibold tabular-nums text-slate-900">{t.tokenCode}</span>
                              <span className="text-sm text-slate-600 ml-3">{t.customerName}</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <button
                                onClick={() => handleTokenAction(t.id, 'recall')}
                                className="text-xs font-medium text-blue-700 hover:underline"
                              >
                                Recall
                              </button>
                              <button
                                onClick={() => handleTokenAction(t.id, 'no_show')}
                                className="text-xs font-medium text-red-700 hover:underline"
                              >
                                No-Show
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                  No live queue service is configured for this organization yet.
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'appointments' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden mt-6">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">Scheduled Appointments</h2>
            </div>
            {workspace.appointments.length === 0 ? (
              <p className="p-10 text-center text-sm text-slate-500">No appointments booked yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-6 py-3">Ref</th>
                      <th className="text-left font-medium px-4 py-3">Customer</th>
                      <th className="text-left font-medium px-4 py-3">Service</th>
                      <th className="text-left font-medium px-4 py-3">Date &amp; Time</th>
                      <th className="text-left font-medium px-4 py-3">Status</th>
                      <th className="text-right font-medium px-6 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workspace.appointments.map((apt) => {
                      const srv = workspace.services.find((s) => s.id === apt.serviceId);
                      return (
                        <tr key={apt.id} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3 font-mono font-semibold text-slate-900 tabular-nums">{apt.referenceCode}</td>
                          <td className="px-4 py-3 text-slate-800">{apt.customerName}</td>
                          <td className="px-4 py-3 text-slate-600">{srv?.name || 'Service'}</td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">{apt.date} · {apt.timeSlot}</td>
                          <td className={`px-4 py-3 text-xs font-medium ${statusColorClass(apt.status)}`}>{statusLabel(apt.status)}</td>
                          <td className="px-6 py-3 text-right space-x-3 whitespace-nowrap">
                            {apt.status === 'confirmed' && (
                              <button onClick={() => handleAppointmentAction(apt.id, 'check_in')} className="text-xs font-medium text-blue-700 hover:underline">Check In</button>
                            )}
                            {apt.status === 'checked_in' && (
                              <button onClick={() => handleAppointmentAction(apt.id, 'start')} className="text-xs font-medium text-emerald-700 hover:underline">Start</button>
                            )}
                            {['checked_in', 'serving'].includes(apt.status) && (
                              <button onClick={() => handleAppointmentAction(apt.id, 'complete')} className="text-xs font-medium text-slate-900 hover:underline">Complete</button>
                            )}
                            {['confirmed', 'checked_in'].includes(apt.status) && (
                              <button onClick={() => handleAppointmentAction(apt.id, 'no_show')} className="text-xs font-medium text-red-700 hover:underline">No-Show</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'qr' && (
          <div className="max-w-xl mx-auto mt-10 bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2 text-slate-900 mb-2">
              <QrCode className="w-5 h-5 text-blue-700" />
              <h2 className="font-display text-lg font-semibold">QR Pass Check-In</h2>
            </div>
            <p className="text-xs text-slate-600 mb-6 leading-relaxed">
              Scan a customer pass with a handheld QR reader or enter the payload, token number (e.g. <span className="font-mono">G-016</span>), or appointment reference (e.g. <span className="font-mono">SQ-A101</span>).
            </p>
            <form onSubmit={handleQrSubmit} className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={qrCodeInput}
                onChange={(e) => setQrCodeInput(e.target.value)}
                placeholder="SMARTQ:TOK:... or G-016"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 whitespace-nowrap"
              >
                Verify &amp; Check In
              </button>
            </form>
            {qrResult && (
              <div className="mt-6 p-4 rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-900">
                Checked in {qrResult.type} <span className="font-mono font-semibold">{qrResult.label}</span> for {qrResult.name}.
              </div>
            )}
          </div>
        )}
      </div>

      {boardOpen && activeService && (
        <LiveBoardModal
          organization={workspace.organization}
          branch={activeBranch}
          service={activeService}
          onClose={() => setBoardOpen(false)}
        />
      )}
    </div>
  );
}
