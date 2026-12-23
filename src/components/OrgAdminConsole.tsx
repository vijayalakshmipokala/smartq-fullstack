import { useEffect, useState, useCallback, type FormEvent } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Plus, QrCode } from 'lucide-react';
import { apiRequest, statusLabel, statusColorClass } from '../lib/api';
import type {
  AnalyticsPayload,
  AuditLog,
  BookingMode,
  Branch,
  Department,
  Organization,
  SafeUser,
  Service,
} from '../types';
import { QrCodeView } from './QrCodeView';

interface OrgOverviewPayload {
  organization: Organization;
  organizations: Organization[];
  branches: Branch[];
  departments: Department[];
  services: Service[];
  staff: SafeUser[];
  analytics: AnalyticsPayload;
  auditLogs: AuditLog[];
}

interface OrgAdminConsoleProps {
  user: SafeUser;
  onCatalogRefresh: () => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type AdminSection = 'reports' | 'branches' | 'services' | 'staff' | 'audit';

export function OrgAdminConsole({ user, onCatalogRefresh, onToast }: OrgAdminConsoleProps) {
  const [selectedOrgId, setSelectedOrgId] = useState(user.organizationId || '');
  const [overview, setOverview] = useState<OrgOverviewPayload | null>(null);
  const [section, setSection] = useState<AdminSection>('reports');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Branch form
  const [brName, setBrName] = useState('');
  const [brAddress, setBrAddress] = useState('');
  const [brPhone, setBrPhone] = useState('');
  const [brHours, setBrHours] = useState('09:00 – 17:00');

  // Department form
  const [depBranchId, setDepBranchId] = useState('');
  const [depName, setDepName] = useState('');
  const [depDesc, setDepDesc] = useState('');

  // Service form
  const [srvBranchId, setSrvBranchId] = useState('');
  const [srvDepId, setSrvDepId] = useState('');
  const [srvName, setSrvName] = useState('');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvPrefix, setSrvPrefix] = useState('Q');
  const [srvMode, setSrvMode] = useState<BookingMode>('queue');
  const [srvDuration, setSrvDuration] = useState(10);
  const [srvDailyCap, setSrvDailyCap] = useState(80);
  const [srvSlotMin, setSrvSlotMin] = useState(30);
  const [srvSlotCap, setSrvSlotCap] = useState(2);
  const [srvCounters, setSrvCounters] = useState('Counter 1, Counter 2');

  // Staff form
  const [stName, setStName] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stPassword, setStPassword] = useState('');
  const [stRole, setStRole] = useState<'staff' | 'org_admin'>('staff');
  const [stCounter, setStCounter] = useState('Counter 1');

  const loadOverview = useCallback(async (orgOverride?: string) => {
    try {
      const target = orgOverride ?? selectedOrgId;
      const q = target ? `?organizationId=${encodeURIComponent(target)}` : '';
      const data = await apiRequest<OrgOverviewPayload>(`/api/org-admin/overview${q}`);
      setOverview(data);
      if (!selectedOrgId && data.organization) setSelectedOrgId(data.organization.id);
      if (!depBranchId && data.branches[0]) setDepBranchId(data.branches[0].id);
      if (!srvBranchId && data.branches[0]) setSrvBranchId(data.branches[0].id);
      if (!srvDepId && data.departments[0]) setSrvDepId(data.departments[0].id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load organization dashboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedOrgId, depBranchId, srvBranchId, srvDepId, onToast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleAddBranch = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/org-admin/branches', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: selectedOrgId,
          name: brName,
          address: brAddress,
          phone: brPhone,
          hours: brHours,
        }),
      });
      setBrName(''); setBrAddress(''); setBrPhone('');
      onToast('Branch created with unique Venue QR code.', 'success');
      onCatalogRefresh();
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create branch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDepartment = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/org-admin/departments', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: selectedOrgId,
          branchId: depBranchId,
          name: depName,
          description: depDesc,
        }),
      });
      setDepName(''); setDepDesc('');
      onToast('Department added.', 'success');
      onCatalogRefresh();
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create department.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddService = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const counters = srvCounters.split(',').map((c) => c.trim()).filter(Boolean);
      await apiRequest('/api/org-admin/services', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: selectedOrgId,
          branchId: srvBranchId,
          departmentId: srvDepId,
          name: srvName,
          description: srvDesc,
          prefix: srvPrefix,
          bookingMode: srvMode,
          avgDurationMin: Number(srvDuration),
          dailyCapacity: Number(srvDailyCap),
          slotDurationMin: Number(srvSlotMin),
          slotCapacity: Number(srvSlotCap),
          counters: counters.length ? counters : ['Counter 1'],
        }),
      });
      setSrvName(''); setSrvDesc('');
      onToast('Service published.', 'success');
      onCatalogRefresh();
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create service.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleService = async (srv: Service) => {
    try {
      await apiRequest(`/api/org-admin/services/${srv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !srv.active }),
      });
      onCatalogRefresh();
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handleAddStaff = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/org-admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: selectedOrgId,
          name: stName,
          email: stEmail,
          password: stPassword,
          role: stRole,
          assignedCounter: stCounter,
        }),
      });
      setStName(''); setStEmail(''); setStPassword('');
      onToast('Staff account created.', 'success');
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create staff account.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStaff = async (member: SafeUser) => {
    try {
      await apiRequest(`/api/org-admin/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !member.active }),
      });
      await loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-10 space-y-6">
        <div className="h-10 w-64 bg-slate-100 rounded animate-pulse" />
        <div className="h-64 bg-slate-100 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!overview || !overview.organization) {
    return <div className="p-12 text-center text-sm text-slate-500">Organization data unavailable.</div>;
  }

  const navItems: Array<{ id: AdminSection; label: string }> = [
    { id: 'reports', label: 'Overview & Reports' },
    { id: 'branches', label: 'Branches & QR' },
    { id: 'services', label: 'Services' },
    { id: 'staff', label: 'Staff Accounts' },
    { id: 'audit', label: 'Audit Records' },
  ];

  return (
    <div className="min-h-[calc(100vh-64px)] bg-slate-50/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <aside className="lg:col-span-3 space-y-6">
          <div>
            <p className="text-xs text-slate-500">Organization Admin</p>
            <h1 className="font-display text-lg font-semibold text-slate-900 mt-0.5">
              {overview.organization.name}
            </h1>
            <p className={`text-xs font-medium mt-1 ${statusColorClass(overview.organization.status)}`}>
              {statusLabel(overview.organization.status)}
            </p>
          </div>

          {user.role === 'super_admin' && overview.organizations.length > 1 && (
            <select
              value={selectedOrgId}
              onChange={(e) => {
                setSelectedOrgId(e.target.value);
                loadOverview(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              {overview.organizations.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          )}

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                className={`text-left px-3.5 py-2 text-sm rounded-md whitespace-nowrap transition-colors ${
                  section === item.id
                    ? 'bg-slate-900 text-white font-medium'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </aside>

        <div className="lg:col-span-9 space-y-6">
          {overview.organization.status === 'pending' && (
            <div className="px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
              Your organization is currently pending Super Admin approval. You can configure branches and services now; they will appear publicly once approved.
            </div>
          )}

          {section === 'reports' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs text-slate-500">Queue Tokens</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{overview.analytics.totalTokens}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs text-slate-500">Appointments</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{overview.analytics.totalAppointments}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs text-slate-500">Avg Wait Time</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{overview.analytics.avgWaitMin}m</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs text-slate-500">Avg Service Time</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{overview.analytics.avgServiceMin}m</p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-base font-semibold text-slate-900 mb-1">Volume by Service</h2>
                <p className="text-xs text-slate-500 mb-6">Completed vs active tokens and appointments across all branches.</p>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.analytics.serviceBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                      <Tooltip />
                      <Bar dataKey="completed" name="Completed" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="active" name="Active" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h3 className="font-display text-sm font-semibold text-slate-900">Service Throughput Summary</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-6 py-2.5">Service</th>
                        <th className="text-left font-medium px-4 py-2.5">Mode</th>
                        <th className="text-right font-medium px-4 py-2.5">Volume</th>
                        <th className="text-right font-medium px-4 py-2.5">Completed</th>
                        <th className="text-right font-medium px-6 py-2.5">No-Shows</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.analytics.serviceBreakdown.map((row) => (
                        <tr key={row.serviceId}>
                          <td className="px-6 py-3 font-medium text-slate-900">{row.name}</td>
                          <td className="px-4 py-3 text-xs text-slate-600">{row.mode === 'queue' ? 'Live Queue' : 'Appointment'}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{row.totalVolume}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">{row.completed}</td>
                          <td className="px-6 py-3 text-right font-mono tabular-nums text-red-700">{row.noShows}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {section === 'branches' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-base font-semibold text-slate-900 mb-4">Branches &amp; Entrance QR Posters</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {overview.branches.map((br) => (
                    <div key={br.id} className="border border-slate-200 rounded-lg p-4 flex items-center gap-4">
                      <QrCodeView value={br.qrVenueCode} size={84} className="shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{br.name}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{br.address}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{br.hours}</p>
                        <p className="font-mono text-xs text-blue-700 mt-1.5 inline-flex items-center gap-1">
                          <QrCode className="w-3 h-3" /> {br.qrVenueCode}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <form onSubmit={handleAddBranch} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <Plus className="w-4 h-4" /> Add Branch
                  </h3>
                  <input required value={brName} onChange={(e) => setBrName(e.target.value)} placeholder="Branch name" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <input required value={brAddress} onChange={(e) => setBrAddress(e.target.value)} placeholder="Street address" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <div className="grid grid-cols-2 gap-2">
                    <input required value={brPhone} onChange={(e) => setBrPhone(e.target.value)} placeholder="Phone" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
                    <input required value={brHours} onChange={(e) => setBrHours(e.target.value)} placeholder="Hours" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  </div>
                  <button disabled={busy} className="w-full py-2 bg-slate-900 text-white text-xs font-medium rounded-md hover:bg-slate-800">Create Branch</button>
                </form>

                <form onSubmit={handleAddDepartment} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <Plus className="w-4 h-4" /> Add Department
                  </h3>
                  <select required value={depBranchId} onChange={(e) => setDepBranchId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                    <option value="">Select branch</option>
                    {overview.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <input required value={depName} onChange={(e) => setDepName(e.target.value)} placeholder="Department name" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <input value={depDesc} onChange={(e) => setDepDesc(e.target.value)} placeholder="Short description" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <button disabled={busy} className="w-full py-2 bg-slate-900 text-white text-xs font-medium rounded-md hover:bg-slate-800">Create Department</button>
                </form>
              </div>
            </div>
          )}

          {section === 'services' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">Configured Services</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {overview.services.map((srv) => (
                    <div key={srv.id} className="px-6 py-4 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{srv.name} <span className="font-mono text-xs text-slate-500">({srv.prefix})</span></p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {srv.bookingMode === 'queue' ? 'Live Queue' : 'Time-Slot Appointment'} · {srv.avgDurationMin}m avg · Cap {srv.dailyCapacity}/day · Counters: {srv.counters.join(', ')}
                        </p>
                      </div>
                      <button
                        onClick={() => handleToggleService(srv)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                          srv.active ? 'border-slate-300 text-slate-700 hover:bg-slate-50' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {srv.active ? 'Pause' : 'Activate'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <form onSubmit={handleAddService} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h3 className="font-display text-sm font-semibold text-slate-900">Add New Service</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select required value={srvBranchId} onChange={(e) => setSrvBranchId(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                    <option value="">Select branch</option>
                    {overview.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <select required value={srvDepId} onChange={(e) => setSrvDepId(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                    <option value="">Select department</option>
                    {overview.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <input required value={srvName} onChange={(e) => setSrvName(e.target.value)} placeholder="Service name" className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <select value={srvMode} onChange={(e) => setSrvMode(e.target.value as BookingMode)} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                    <option value="queue">Live Queue Mode</option>
                    <option value="appointment">Time-Slot Appointment Mode</option>
                  </select>
                </div>
                <input value={srvDesc} onChange={(e) => setSrvDesc(e.target.value)} placeholder="Description shown to customers" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-500">Prefix</label>
                    <input required maxLength={3} value={srvPrefix} onChange={(e) => setSrvPrefix(e.target.value.toUpperCase())} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Avg Min</label>
                    <input type="number" min={1} max={240} value={srvDuration} onChange={(e) => setSrvDuration(Number(e.target.value))} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Daily Cap</label>
                    <input type="number" min={1} max={1000} value={srvDailyCap} onChange={(e) => setSrvDailyCap(Number(e.target.value))} className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">Slot Cap / Min</label>
                    <div className="flex gap-1">
                      <input type="number" min={1} max={50} value={srvSlotCap} onChange={(e) => setSrvSlotCap(Number(e.target.value))} className="w-1/2 px-2 py-1.5 text-sm font-mono border border-slate-300 rounded-md" />
                      <input type="number" min={10} max={180} value={srvSlotMin} onChange={(e) => setSrvSlotMin(Number(e.target.value))} className="w-1/2 px-2 py-1.5 text-sm font-mono border border-slate-300 rounded-md" />
                    </div>
                  </div>
                </div>
                <input required value={srvCounters} onChange={(e) => setSrvCounters(e.target.value)} placeholder="Counters comma separated (e.g. Room 1, Room 2)" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
                <button disabled={busy} className="px-5 py-2 bg-blue-700 text-white text-xs font-medium rounded-md hover:bg-blue-800">Publish Service</button>
              </form>
            </div>
          )}

          {section === 'staff' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">Team Accounts ({overview.staff.length})</h2>
                </div>
                {overview.staff.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">Create your first staff counter account below.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {overview.staff.map((m) => (
                      <div key={m.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{m.name}</p>
                          <p className="text-xs text-slate-500">{m.email} · {m.role === 'org_admin' ? 'Org Admin' : 'Staff'} · {m.assignedCounter || 'Unassigned'}</p>
                        </div>
                        <button
                          onClick={() => handleToggleStaff(m)}
                          className="text-xs font-medium text-slate-700 hover:underline"
                        >
                          {m.active ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleAddStaff} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h3 className="font-display text-sm font-semibold text-slate-900">Create Staff / Admin Account</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required value={stName} onChange={(e) => setStName(e.target.value)} placeholder="Full name" className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <input required type="email" value={stEmail} onChange={(e) => setStEmail(e.target.value)} placeholder="Work email" className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <input required type="password" minLength={8} value={stPassword} onChange={(e) => setStPassword(e.target.value)} placeholder="Password (min 8 chars)" className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
                  <input value={stCounter} onChange={(e) => setStCounter(e.target.value)} placeholder="Default counter" className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
                </div>
                <div className="flex items-center gap-3">
                  <select value={stRole} onChange={(e) => setStRole(e.target.value as 'staff' | 'org_admin')} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                    <option value="staff">Staff (Counter Console)</option>
                    <option value="org_admin">Organization Admin</option>
                  </select>
                  <button disabled={busy} className="px-5 py-2 bg-blue-700 text-white text-xs font-medium rounded-md hover:bg-blue-800">Create Account</button>
                </div>
              </form>
            </div>
          )}

          {section === 'audit' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="font-display text-base font-semibold text-slate-900">Organization Audit Log</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {overview.auditLogs.map((log) => (
                  <div key={log.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm text-slate-800">{log.summary}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{log.actorName} · {log.action}</p>
                    </div>
                    <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
