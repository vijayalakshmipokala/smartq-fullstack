import { useState, useEffect, useCallback } from 'react';
import {
  Search,
  QrCode,
  ArrowRight,
  Clock,
  Calendar,
  Tv,
  X,
  ArrowLeft,
  Bell,
  Check,
} from 'lucide-react';
import { apiRequest, statusLabel, statusColorClass } from '../lib/api';
import { getSocket } from '../lib/socket';
import type {
  Appointment,
  BootstrapPayload,
  Branch,
  NotificationRecord,
  Organization,
  OrganizationCategory,
  QueueToken,
  SafeUser,
  Service,
  TimeSlot,
} from '../types';
import { QrCodeView } from './QrCodeView';
import { LiveBoardModal } from './LiveBoardModal';

interface CustomerPortalProps {
  data: BootstrapPayload;
  user: SafeUser | null;
  activeSection: 'discover' | 'passes';
  onSetSection: (section: 'discover' | 'passes') => void;
  onRequestSignIn: () => void;
  onRefreshBootstrap: () => void;
  socketConnected: boolean;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const CATEGORIES: Array<'All' | OrganizationCategory> = ['All', 'Clinic', 'Bank', 'Salon', 'Government'];

function VenueImage({ org }: { org: Organization }) {
  const [failed, setFailed] = useState(false);
  if (failed || !org.imageUrl) {
    return (
      <div className="w-full h-full bg-slate-100 flex flex-col items-center justify-center p-6 text-center">
        <span className="font-display text-lg font-semibold text-slate-700">{org.name}</span>
        <span className="text-xs text-slate-500 mt-1">{org.category} · {org.city}</span>
      </div>
    );
  }
  return (
    <img
      src={org.imageUrl}
      alt={`${org.name} interior`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function CustomerPortal({
  data,
  user,
  activeSection,
  onSetSection,
  onRequestSignIn,
  onRefreshBootstrap,
  socketConnected,
  onToast,
}: CustomerPortalProps) {
  const [category, setCategory] = useState<'All' | OrganizationCategory>('All');
  const [search, setSearch] = useState('');
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  // Modals
  const [boardTarget, setBoardTarget] = useState<{ org: Organization; branch?: Branch; service: Service } | null>(null);
  const [bookingService, setBookingService] = useState<Service | null>(null);
  const [bookingDate, setBookingDate] = useState(data.today);
  const [bookingSlots, setBookingSlots] = useState<TimeSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [bookingNotes, setBookingNotes] = useState('');
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  const [qrCheckinOpen, setQrCheckinOpen] = useState(false);
  const [qrVenueInput, setQrVenueInput] = useState('');
  const [qrVenueResult, setQrVenueResult] = useState<{ organization: Organization; branch: Branch; services: Service[] } | null>(null);
  const [qrError, setQrError] = useState('');
  const [passQrModal, setPassQrModal] = useState<{ code: string; payload: string; title: string; subtitle: string } | null>(null);

  // Customer personal records
  const [myTokens, setMyTokens] = useState<QueueToken[]>([]);
  const [myAppointments, setMyAppointments] = useState<Appointment[]>([]);
  const [myNotifications, setMyNotifications] = useState<NotificationRecord[]>([]);
  const [passesLoading, setPassesLoading] = useState(false);

  const loadMyPasses = useCallback(async () => {
    if (!user) {
      setMyTokens([]);
      setMyAppointments([]);
      setMyNotifications([]);
      return;
    }
    setPassesLoading(true);
    try {
      const res = await apiRequest<{
        tokens: QueueToken[];
        appointments: Appointment[];
        notifications: NotificationRecord[];
      }>('/api/my/passes');
      setMyTokens(res.tokens);
      setMyAppointments(res.appointments);
      setMyNotifications(res.notifications);
    } catch {
      // Quietly ignore if session ended
    } finally {
      setPassesLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadMyPasses();
  }, [loadMyPasses, activeSection]);

  useEffect(() => {
    const socket = getSocket();
    const onQueue = () => {
      if (user) loadMyPasses();
    };
    const onAppt = () => {
      if (user) loadMyPasses();
    };
    const onNote = (note: NotificationRecord) => {
      if (user && note.userId === user.id) {
        setMyNotifications((prev) => [note, ...prev.slice(0, 39)]);
        onToast(`${note.title}: ${note.message}`, 'info');
      }
    };
    socket.on('queue:updated', onQueue);
    socket.on('appointment:updated', onAppt);
    socket.on('notification:new', onNote);
    return () => {
      socket.off('queue:updated', onQueue);
      socket.off('appointment:updated', onAppt);
      socket.off('notification:new', onNote);
    };
  }, [user, loadMyPasses, onToast]);

  const loadSlots = useCallback(async (serviceId: string, date: string) => {
    setSlotsLoading(true);
    setSelectedSlot('');
    try {
      const res = await apiRequest<{ slots: TimeSlot[] }>(`/api/services/${serviceId}/slots?date=${date}`);
      setBookingSlots(res.slots);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load available time slots.', 'error');
    } finally {
      setSlotsLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (bookingService) {
      loadSlots(bookingService.id, bookingDate);
    }
  }, [bookingService, bookingDate, loadSlots]);

  useEffect(() => {
    if (rescheduleTarget) {
      loadSlots(rescheduleTarget.serviceId, bookingDate);
    }
  }, [rescheduleTarget, bookingDate, loadSlots]);

  const filteredOrgs = data.organizations.filter((org) => {
    const matchCat = category === 'All' || org.category === category;
    const q = search.trim().toLowerCase();
    if (!q) return matchCat;
    const branchMatch = data.branches.some(
      (b) => b.organizationId === org.id && (b.name.toLowerCase().includes(q) || b.address.toLowerCase().includes(q))
    );
    const serviceMatch = data.services.some(
      (s) => s.organizationId === org.id && s.name.toLowerCase().includes(q)
    );
    return (
      matchCat &&
      (org.name.toLowerCase().includes(q) ||
        org.city.toLowerCase().includes(q) ||
        org.category.toLowerCase().includes(q) ||
        branchMatch ||
        serviceMatch)
    );
  });

  const selectedOrg = selectedOrgId ? data.organizations.find((o) => o.id === selectedOrgId) || null : null;
  const orgBranches = selectedOrg ? data.branches.filter((b) => b.organizationId === selectedOrg.id) : [];
  const activeBranch = selectedBranchId ? orgBranches.find((b) => b.id === selectedBranchId) || orgBranches[0] : orgBranches[0];
  const branchServices = activeBranch ? data.services.filter((s) => s.branchId === activeBranch.id && s.active) : [];

  const handleJoinQueue = async (service: Service, source: 'remote' | 'qr_venue' = 'remote') => {
    if (!user) {
      onToast('Verify your phone number to receive a live queue token.', 'info');
      onRequestSignIn();
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: QueueToken }>('/api/queues/join', {
        method: 'POST',
        body: JSON.stringify({ serviceId: service.id, source }),
      });
      onToast(`Issued token ${res.token.tokenCode} for ${service.name}.`, 'success');
      setQrCheckinOpen(false);
      await loadMyPasses();
      onRefreshBootstrap();
      onSetSection('passes');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to join queue.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBookAppointment = async () => {
    if (!bookingService || !selectedSlot) return;
    if (!user) {
      onRequestSignIn();
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ appointment: Appointment }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          serviceId: bookingService.id,
          date: bookingDate,
          timeSlot: selectedSlot,
          notes: bookingNotes || undefined,
        }),
      });
      onToast(`Appointment ${res.appointment.referenceCode} confirmed for ${bookingDate} at ${selectedSlot}.`, 'success');
      setBookingService(null);
      setBookingNotes('');
      await loadMyPasses();
      onSetSection('passes');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to book appointment.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReschedule = async () => {
    if (!rescheduleTarget || !selectedSlot) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/appointments/${rescheduleTarget.id}/reschedule`, {
        method: 'PATCH',
        body: JSON.stringify({ date: bookingDate, timeSlot: selectedSlot }),
      });
      onToast(`Rescheduled ${rescheduleTarget.referenceCode} to ${bookingDate} at ${selectedSlot}.`, 'success');
      setRescheduleTarget(null);
      await loadMyPasses();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to reschedule.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelToken = async (tok: QueueToken) => {
    try {
      await apiRequest(`/api/tokens/${tok.id}/cancel`, { method: 'POST' });
      onToast(`Token ${tok.tokenCode} cancelled.`, 'info');
      await loadMyPasses();
      onRefreshBootstrap();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not cancel token.', 'error');
    }
  };

  const handleCancelAppointment = async (apt: Appointment) => {
    try {
      await apiRequest(`/api/appointments/${apt.id}/cancel`, { method: 'POST' });
      onToast(`Appointment ${apt.referenceCode} cancelled.`, 'info');
      await loadMyPasses();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not cancel appointment.', 'error');
    }
  };

  const handleMarkNotificationsRead = async () => {
    try {
      await apiRequest('/api/my/notifications/read-all', { method: 'POST' });
      setMyNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  };

  const handleLookupVenueQr = async (codeOverride?: string) => {
    const code = (codeOverride ?? qrVenueInput).trim();
    if (!code) return;
    setQrError('');
    setQrVenueResult(null);
    try {
      const res = await apiRequest<{ organization: Organization; branch: Branch; services: Service[] }>(
        `/api/venue/${encodeURIComponent(code)}`
      );
      setQrVenueResult(res);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Venue QR code not found.');
    }
  };

  const unreadCount = myNotifications.filter((n) => !n.read).length;
  const heroOrg = data.organizations[0];

  if (activeSection === 'passes') {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Customer Workspace · Real-Time Sync</p>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900 mt-1">
              My Queue Passes &amp; Appointments
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => onSetSection('discover')}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Browse Services
            </button>
            <button
              onClick={() => setQrCheckinOpen(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" /> Venue QR Join
            </button>
          </div>
        </div>

        {!user ? (
          <div className="py-20 text-center max-w-md mx-auto">
            <h2 className="font-display text-xl font-semibold text-slate-900">Verify your phone to view passes</h2>
            <p className="text-sm text-slate-600 mt-2">
              Your live tokens, QR check-in passes, upcoming appointments, and turn notifications appear here in real time.
            </p>
            <button
              onClick={onRequestSignIn}
              className="mt-6 px-5 py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 transition-colors"
            >
              Verify Phone Number
            </button>
          </div>
        ) : passesLoading && myTokens.length === 0 && myAppointments.length === 0 ? (
          <div className="py-12 space-y-4">
            <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
            <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 mt-8">
            <div className="lg:col-span-8 space-y-10">
              <section>
                <div className="flex items-baseline justify-between mb-4">
                  <h2 className="font-display text-lg font-semibold text-slate-900">Live Queue Tokens</h2>
                  <span className="text-xs text-slate-500 tabular-nums">{myTokens.length} total</span>
                </div>
                {myTokens.length === 0 ? (
                  <div className="py-10 px-6 border border-dashed border-slate-300 rounded-lg text-center">
                    <p className="text-sm text-slate-600">You have not joined any live queues yet.</p>
                    <button
                      onClick={() => onSetSection('discover')}
                      className="mt-3 text-xs font-medium text-blue-700 hover:underline"
                    >
                      Find a service to join remotely
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                    {myTokens.map((tok) => {
                      const org = data.organizations.find((o) => o.id === tok.organizationId);
                      const srv = data.services.find((s) => s.id === tok.serviceId);
                      const branch = data.branches.find((b) => b.id === tok.branchId);
                      return (
                        <div key={tok.id} className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex items-baseline gap-3">
                              <span className="font-mono text-2xl font-bold tabular-nums text-slate-900">
                                {tok.tokenCode}
                              </span>
                              <span className={`text-xs font-medium ${statusColorClass(tok.status)}`}>
                                {statusLabel(tok.status)}
                              </span>
                              {tok.counter && (
                                <span className="text-xs text-slate-600">· {tok.counter}</span>
                              )}
                            </div>
                            <p className="text-sm font-medium text-slate-800 mt-1">
                              {srv?.name || 'Service'} — {org?.name || 'Venue'}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {branch?.name || 'Branch'} · Now serving{' '}
                              <span className="font-mono text-slate-700">{tok.queueSummary?.nowServingToken || '—'}</span>
                              {tok.status === 'waiting' && (
                                <>
                                  {' '}· <span className="tabular-nums">{tok.aheadCount ?? 0} ahead</span> · ~
                                  <span className="tabular-nums">{tok.estimatedWaitMin ?? 0} min</span>
                                </>
                              )}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() =>
                                setPassQrModal({
                                  code: tok.tokenCode,
                                  payload: tok.qrPayload,
                                  title: `${srv?.name || 'Queue Token'}`,
                                  subtitle: `${org?.name || ''} · ${branch?.name || ''}`,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <QrCode className="w-3.5 h-3.5" /> Show QR
                            </button>
                            {['waiting', 'skipped'].includes(tok.status) && (
                              <button
                                onClick={() => handleCancelToken(tok)}
                                className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 whitespace-nowrap"
                              >
                                Leave
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section>
                <div className="flex items-baseline justify-between mb-4">
                  <h2 className="font-display text-lg font-semibold text-slate-900">Appointments</h2>
                  <span className="text-xs text-slate-500 tabular-nums">{myAppointments.length} total</span>
                </div>
                {myAppointments.length === 0 ? (
                  <div className="py-10 px-6 border border-dashed border-slate-300 rounded-lg text-center">
                    <p className="text-sm text-slate-600">No time-slot appointments booked yet.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                    {myAppointments.map((apt) => {
                      const org = data.organizations.find((o) => o.id === apt.organizationId);
                      const srv = data.services.find((s) => s.id === apt.serviceId);
                      const branch = data.branches.find((b) => b.id === apt.branchId);
                      return (
                        <div key={apt.id} className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex items-baseline gap-3">
                              <span className="font-mono text-base font-semibold tabular-nums text-slate-900">
                                {apt.referenceCode}
                              </span>
                              <span className={`text-xs font-medium ${statusColorClass(apt.status)}`}>
                                {statusLabel(apt.status)}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-slate-800 mt-1">
                              {srv?.name || 'Service'} — {org?.name || 'Venue'}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                              {apt.date} at {apt.timeSlot} · {branch?.name || 'Branch'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() =>
                                setPassQrModal({
                                  code: apt.referenceCode,
                                  payload: apt.qrPayload,
                                  title: `${srv?.name || 'Appointment'}`,
                                  subtitle: `${apt.date} at ${apt.timeSlot} · ${org?.name || ''}`,
                                })
                              }
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <QrCode className="w-3.5 h-3.5" /> QR Pass
                            </button>
                            {['confirmed', 'checked_in'].includes(apt.status) && (
                              <>
                                <button
                                  onClick={() => {
                                    setBookingDate(apt.date);
                                    setRescheduleTarget(apt);
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Reschedule
                                </button>
                                <button
                                  onClick={() => handleCancelAppointment(apt)}
                                  className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 whitespace-nowrap"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            <aside className="lg:col-span-4">
              <div className="border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-display text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <Bell className="w-4 h-4 text-slate-500" />
                    Alerts {unreadCount > 0 && <span className="font-mono text-xs text-blue-700">({unreadCount})</span>}
                  </h3>
                  {unreadCount > 0 && (
                    <button
                      onClick={handleMarkNotificationsRead}
                      className="text-xs text-slate-500 hover:text-slate-900 inline-flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" /> Mark read
                    </button>
                  )}
                </div>
                {myNotifications.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    SMS and in-app confirmations appear here when you book or when your token approaches the front of the line.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                    {myNotifications.map((n) => (
                      <div key={n.id} className="py-3 first:pt-0 last:pb-0">
                        <p className={`text-xs font-medium ${n.read ? 'text-slate-600' : 'text-slate-900'}`}>
                          {n.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{n.message}</p>
                        <p className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
                          {n.channel.toUpperCase()} · {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {!selectedOrg ? (
        <>
          {/* Hero Split */}
          <section className="border-b border-slate-200 bg-slate-50/70">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
                <div className="lg:col-span-6 flex flex-col justify-center">
                  <p className="text-xs text-slate-500 mb-3">
                    Clinics · Banks · Salons · Civic Centers
                  </p>
                  <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.08] text-balance">
                    Step out of the waiting line and keep your place live.
                  </h1>
                  <p className="text-base text-slate-600 mt-5 max-w-xl leading-relaxed">
                    Join remote queues with real-time token tracking, reserve time-slot appointments with guaranteed capacity, or check in at the door with a venue QR code.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-8">
                    <a
                      href="#organizations"
                      className="px-5 py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      Browse Organizations <ArrowRight className="w-4 h-4" />
                    </a>
                    <button
                      onClick={() => setQrCheckinOpen(true)}
                      className="px-5 py-2.5 bg-white text-slate-900 text-sm font-medium border border-slate-300 rounded-md hover:bg-slate-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <QrCode className="w-4 h-4 text-slate-600" /> Enter Venue QR
                    </button>
                  </div>
                </div>
                <div className="lg:col-span-6">
                  <div className="aspect-[16/10] lg:aspect-auto lg:h-full min-h-[280px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                    {heroOrg && <VenueImage org={heroOrg} />}
                  </div>
                </div>
              </div>

              {/* Full-width KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-10 mt-10 border-t border-slate-200">
                <div>
                  <p className="text-xs text-slate-500">Approved Venues</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">
                    {data.stats.approvedOrganizations}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Active Services</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">
                    {data.stats.totalServices}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Customers Waiting Now</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">
                    {data.stats.activeTokens}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Live Sync Status</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-600' : 'bg-amber-500'}`}
                      aria-hidden="true"
                    />
                    <p className="font-mono text-sm font-medium text-slate-800">
                      {socketConnected ? 'Socket Connected' : 'Reconnecting'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Organizations Directory */}
          <section id="organizations" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                  Discover Service Locations
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Select an organization to inspect live queue wait times, lobby boards, or open appointment slots.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search venue, city, or service"
                    className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setCategory(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                        category === cat
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredOrgs.length === 0 ? (
              <div className="py-16 text-center border border-dashed border-slate-300 rounded-lg">
                <p className="text-sm text-slate-600">No organizations match your search criteria.</p>
                <button
                  onClick={() => { setCategory('All'); setSearch(''); }}
                  className="mt-3 text-xs font-medium text-blue-700 hover:underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {filteredOrgs.map((org) => {
                  const orgServs = data.services.filter((s) => s.organizationId === org.id);
                  const waitingTotal = orgServs.reduce(
                    (sum, s) => sum + (data.queueSummaries[s.id]?.waitingCount ?? 0),
                    0
                  );
                  const firstLive = orgServs.find((s) => s.bookingMode === 'queue');
                  const firstLiveSum = firstLive ? data.queueSummaries[firstLive.id] : null;
                  const brCount = data.branches.filter((b) => b.organizationId === org.id).length;

                  return (
                    <article
                      key={org.id}
                      onClick={() => {
                        setSelectedOrgId(org.id);
                        setSelectedBranchId(null);
                      }}
                      className="group cursor-pointer border border-slate-200 rounded-xl overflow-hidden hover:border-slate-400 transition-colors flex flex-col"
                    >
                      <div className="aspect-[16/9] bg-slate-100 overflow-hidden">
                        <VenueImage org={org} />
                      </div>
                      <div className="p-6 flex flex-col flex-1">
                        <p className="text-xs text-slate-500">
                          {org.category} · {org.city} · {brCount} {brCount === 1 ? 'branch' : 'branches'}
                        </p>
                        <h3 className="font-display text-xl font-semibold text-slate-900 mt-1.5 group-hover:text-blue-700 transition-colors">
                          {org.name}
                        </h3>
                        <p className="text-sm text-slate-600 mt-2 line-clamp-2 flex-1">
                          {org.description}
                        </p>
                        <div className="flex items-center justify-between pt-4 mt-5 border-t border-slate-100 text-xs">
                          <span className="font-mono text-slate-700 tabular-nums">
                            {firstLiveSum?.nowServingToken
                              ? `Now serving ${firstLiveSum.nowServingToken}`
                              : 'Appointments open'}
                            {' · '}
                            {waitingTotal} waiting
                          </span>
                          <span className="font-medium text-blue-700 inline-flex items-center gap-1 whitespace-nowrap">
                            View services <ArrowRight className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* How It Works */}
          <section className="border-t border-slate-200 bg-slate-50/50 py-14">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900 mb-8">
                One platform across every queue mode
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
                <div>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">01</p>
                  <h3 className="font-display text-base font-semibold text-slate-900 mt-2">
                    Live Queue Tokens
                  </h3>
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                    Customers claim a digital token remotely or by scanning the entrance QR code, track Now Serving live, and arrive right as their turn approaches.
                  </p>
                </div>
                <div>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">02</p>
                  <h3 className="font-display text-base font-semibold text-slate-900 mt-2">
                    Time-Slot Appointments
                  </h3>
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                    Structured capacity controls prevent overbooking. Guests book, reschedule, or cancel directly and check in fast with a scannable pass.
                  </p>
                </div>
                <div>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">03</p>
                  <h3 className="font-display text-base font-semibold text-slate-900 mt-2">
                    Unified Counter &amp; Admin Oversight
                  </h3>
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                    Staff call next, recall skipped tokens, and mark no-shows from one console while administrators track throughput, staff accounts, and audit logs.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </>
      ) : (
        /* Organization Detail & Services View */
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <button
            onClick={() => setSelectedOrgId(null)}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5 mb-6"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to all organizations
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pb-8 border-b border-slate-200 items-stretch">
            <div className="lg:col-span-5 aspect-[16/9] lg:aspect-auto min-h-[220px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <VenueImage org={selectedOrg} />
            </div>
            <div className="lg:col-span-7 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  {selectedOrg.category} · {selectedOrg.city} · {selectedOrg.contactPhone}
                </p>
                <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900 mt-1">
                  {selectedOrg.name}
                </h1>
                <p className="text-sm text-slate-600 mt-3 max-w-2xl leading-relaxed">
                  {selectedOrg.description}
                </p>
              </div>
              {activeBranch && (
                <div className="flex flex-wrap items-center justify-between gap-4 pt-5 mt-6 border-t border-slate-200">
                  <div className="text-xs text-slate-600">
                    <p className="font-medium text-slate-900">{activeBranch.name}</p>
                    <p className="mt-0.5">{activeBranch.address} · Hours {activeBranch.hours}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs text-slate-500">Venue QR: {activeBranch.qrVenueCode}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {orgBranches.length > 1 && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit mt-6">
              {orgBranches.map((br) => (
                <button
                  key={br.id}
                  onClick={() => setSelectedBranchId(br.id)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    activeBranch?.id === br.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {br.name}
                </button>
              ))}
            </div>
          )}

          <div className="mt-8">
            <h2 className="font-display text-lg font-semibold text-slate-900 mb-4">
              Available Services ({branchServices.length})
            </h2>
            {branchServices.length === 0 ? (
              <p className="text-sm text-slate-500 py-8">No active services configured at this branch yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {branchServices.map((srv) => {
                  const sum = data.queueSummaries[srv.id];
                  const dep = data.departments.find((d) => d.id === srv.departmentId);
                  return (
                    <div
                      key={srv.id}
                      className="py-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
                    >
                      <div className="min-w-0 max-w-2xl">
                        <p className="text-xs text-slate-500">
                          {dep?.name || 'General'} · {srv.bookingMode === 'queue' ? 'Live Queue' : 'Time-Slot Appointment'} · Avg {srv.avgDurationMin} min
                        </p>
                        <h3 className="font-display text-lg font-semibold text-slate-900 mt-1">
                          {srv.name}
                        </h3>
                        <p className="text-sm text-slate-600 mt-1">{srv.description}</p>
                        <p className="text-xs text-slate-500 mt-2">
                          Counters: {srv.counters.join(', ')} · Open {srv.openTime}–{srv.closeTime}
                        </p>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-6 shrink-0">
                        {srv.bookingMode === 'queue' && sum ? (
                          <div className="flex items-center gap-6 text-right">
                            <div>
                              <p className="text-[11px] text-slate-500">Now Serving</p>
                              <p className="font-mono text-xl font-bold tabular-nums text-slate-900">
                                {sum.nowServingToken || '—'}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] text-slate-500">Waiting / Est.</p>
                              <p className="font-mono text-sm font-medium tabular-nums text-slate-700 mt-1">
                                {sum.waitingCount} · ~{sum.estimatedWaitMin}m
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="text-right">
                            <p className="text-[11px] text-slate-500">Slot Capacity</p>
                            <p className="font-mono text-sm font-medium tabular-nums text-slate-700 mt-1">
                              {srv.slotCapacity} per {srv.slotDurationMin}m slot
                            </p>
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          {srv.bookingMode === 'queue' ? (
                            <>
                              <button
                                onClick={() => setBoardTarget({ org: selectedOrg, branch: activeBranch, service: srv })}
                                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Tv className="w-3.5 h-3.5" /> Board
                              </button>
                              <button
                                disabled={submitting}
                                onClick={() => handleJoinQueue(srv, 'remote')}
                                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Clock className="w-3.5 h-3.5" /> Join Queue
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => {
                                if (!user) {
                                  onToast('Verify your phone number to reserve an appointment slot.', 'info');
                                  onRequestSignIn();
                                  return;
                                }
                                setBookingDate(data.today);
                                setBookingService(srv);
                              }}
                              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Calendar className="w-3.5 h-3.5" /> Book Slot
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Lobby Display Board Modal */}
      {boardTarget && (
        <LiveBoardModal
          organization={boardTarget.org}
          branch={boardTarget.branch}
          service={boardTarget.service}
          onClose={() => setBoardTarget(null)}
        />
      )}

      {/* Book or Reschedule Appointment Modal */}
      {(bookingService || rescheduleTarget) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {rescheduleTarget ? `Reschedule ${rescheduleTarget.referenceCode}` : `Book ${bookingService?.name}`}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Select an available date and time slot.</p>
              </div>
              <button
                onClick={() => { setBookingService(null); setRescheduleTarget(null); }}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Date</label>
                <input
                  type="date"
                  min={data.today}
                  value={bookingDate}
                  onChange={(e) => setBookingDate(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Available Time Slots</label>
                {slotsLoading ? (
                  <div className="grid grid-cols-3 gap-2">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <div key={i} className="h-11 bg-slate-100 rounded-md animate-pulse" />
                    ))}
                  </div>
                ) : bookingSlots.length === 0 ? (
                  <p className="text-xs text-slate-500">No slots configured for this date.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                    {bookingSlots.map((slot) => {
                      const disabled = slot.available <= 0;
                      const active = selectedSlot === slot.timeSlot;
                      return (
                        <button
                          key={slot.timeSlot}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelectedSlot(slot.timeSlot)}
                          className={`px-3 py-2 rounded-md border text-center transition-colors ${
                            active
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : disabled
                              ? 'border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed'
                              : 'border-slate-300 text-slate-800 hover:border-slate-900'
                          }`}
                        >
                          <p className="font-mono text-xs font-semibold tabular-nums">{slot.timeSlot}</p>
                          <p className={`text-[10px] tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                            {disabled ? 'Full' : `${slot.available} left`}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!rescheduleTarget && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Notes (optional)</label>
                  <input
                    type="text"
                    value={bookingNotes}
                    onChange={(e) => setBookingNotes(e.target.value)}
                    placeholder="Reason for visit or desk preference"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <button
                disabled={!selectedSlot || submitting}
                onClick={rescheduleTarget ? handleReschedule : handleBookAppointment}
                className="w-full py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                {submitting
                  ? 'Saving...'
                  : rescheduleTarget
                  ? `Confirm Move to ${selectedSlot || 'Slot'}`
                  : `Confirm Appointment${selectedSlot ? ` · ${selectedSlot}` : ''}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Venue QR Join Modal */}
      {qrCheckinOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="font-display text-lg font-semibold text-slate-900">Venue QR Queue Join</h3>
              <button
                onClick={() => { setQrCheckinOpen(false); setQrVenueResult(null); setQrError(''); }}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Enter the venue QR code posted at the branch entrance to check in immediately and join a live queue.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={qrVenueInput}
                  onChange={(e) => setQrVenueInput(e.target.value)}
                  placeholder="e.g. SQ-HARBOR-DT"
                  className="flex-1 px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  onClick={() => handleLookupVenueQr()}
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-md hover:bg-slate-800 whitespace-nowrap"
                >
                  Look Up
                </button>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
                <span>Sample codes:</span>
                {data.branches.slice(0, 3).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => { setQrVenueInput(b.qrVenueCode); handleLookupVenueQr(b.qrVenueCode); }}
                    className="font-mono text-blue-700 hover:underline"
                  >
                    {b.qrVenueCode}
                  </button>
                ))}
              </div>

              {qrError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {qrError}
                </p>
              )}

              {qrVenueResult && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{qrVenueResult.organization.name}</p>
                    <p className="text-xs text-slate-500">{qrVenueResult.branch.name}</p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {qrVenueResult.services
                      .filter((s) => s.bookingMode === 'queue')
                      .map((s) => (
                        <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                          <span className="text-sm text-slate-800">{s.name}</span>
                          <button
                            onClick={() => handleJoinQueue(s, 'qr_venue')}
                            className="px-3 py-1.5 bg-blue-700 text-white text-xs font-medium rounded-md hover:bg-blue-800 whitespace-nowrap"
                          >
                            Join Now
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Personal Pass QR Modal */}
      {passQrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xs bg-white rounded-xl border border-slate-200 p-6 text-center">
            <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">{passQrModal.code}</p>
            <p className="text-sm font-medium text-slate-800 mt-1">{passQrModal.title}</p>
            <p className="text-xs text-slate-500 mt-0.5">{passQrModal.subtitle}</p>
            <div className="flex justify-center my-5">
              <QrCodeView value={passQrModal.payload} size={184} />
            </div>
            <p className="font-mono text-[11px] text-slate-500 mb-4 break-all">{passQrModal.payload}</p>
            <button
              onClick={() => setPassQrModal(null)}
              className="w-full py-2 border border-slate-300 text-slate-700 text-xs font-medium rounded-md hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
