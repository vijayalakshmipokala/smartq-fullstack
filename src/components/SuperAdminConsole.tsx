import { useEffect, useState, useCallback } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { apiRequest, statusLabel, statusColorClass } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { AnalyticsPayload, AuditLog, Organization, OrganizationStatus } from '../types';

interface SuperOverviewPayload {
  organizations: Organization[];
  analytics: AnalyticsPayload;
  auditLogs: AuditLog[];
}

interface SuperAdminConsoleProps {
  onCatalogRefresh: () => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function SuperAdminConsole({ onCatalogRefresh, onToast }: SuperAdminConsoleProps) {
  const [data, setData] = useState<SuperOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'organizations' | 'analytics' | 'audit'>('organizations');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<SuperOverviewPayload>('/api/super-admin/overview');
      setData(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load platform oversight.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    load();
    const socket = getSocket();
    const onUpdate = () => load();
    socket.on('org:updated', onUpdate);
    socket.on('queue:updated', onUpdate);
    return () => {
      socket.off('org:updated', onUpdate);
      socket.off('queue:updated', onUpdate);
    };
  }, [load]);

  const handleSetStatus = async (org: Organization, status: OrganizationStatus) => {
    setBusyId(org.id);
    try {
      await apiRequest(`/api/super-admin/organizations/${org.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      onToast(`${org.name} marked ${status}.`, 'success');
      onCatalogRefresh();
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-10 space-y-6">
        <div className="h-10 w-64 bg-slate-100 rounded animate-pulse" />
        <div className="h-64 bg-slate-100 rounded-xl animate-pulse" />
      </div>
    );
  }

  const pendingCount = data.organizations.filter((o) => o.status === 'pending').length;
  const approvedCount = data.organizations.filter((o) => o.status === 'approved').length;

  return (
    <div className="min-h-[calc(100vh-64px)] bg-slate-50/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Super Admin · Platform Governance</p>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Organizations &amp; Platform Activity
            </h1>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              onClick={() => setTab('organizations')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'organizations' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Organizations ({data.organizations.length})
            </button>
            <button
              onClick={() => setTab('analytics')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'analytics' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Analytics
            </button>
            <button
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Audit Logs
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs text-slate-500">Approved Venues</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{approvedCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs text-slate-500">Pending Review</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-amber-700 mt-1">{pendingCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs text-slate-500">Total Tokens</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{data.analytics.totalTokens}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs text-slate-500">Total Appointments</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 mt-1">{data.analytics.totalAppointments}</p>
          </div>
        </div>

        {tab === 'organizations' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-6 py-3">Organization</th>
                    <th className="text-left font-medium px-4 py-3">Category</th>
                    <th className="text-left font-medium px-4 py-3">Status</th>
                    <th className="text-right font-medium px-4 py-3">Branches</th>
                    <th className="text-right font-medium px-4 py-3">Active Queue</th>
                    <th className="text-right font-medium px-6 py-3">Governance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.organizations.map((org) => (
                    <tr key={org.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-4">
                        <p className="font-medium text-slate-900">{org.name}</p>
                        <p className="text-xs text-slate-500">{org.city} · {org.contactEmail}</p>
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-600">{org.category}</td>
                      <td className={`px-4 py-4 text-xs font-medium ${statusColorClass(org.status)}`}>{statusLabel(org.status)}</td>
                      <td className="px-4 py-4 text-right font-mono tabular-nums">{org.branchCount ?? 0}</td>
                      <td className="px-4 py-4 text-right font-mono tabular-nums">{org.activeTokens ?? 0}</td>
                      <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap">
                        {org.status === 'pending' && (
                          <>
                            <button disabled={busyId === org.id} onClick={() => handleSetStatus(org, 'approved')} className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800">Approve</button>
                            <button disabled={busyId === org.id} onClick={() => handleSetStatus(org, 'rejected')} className="px-3 py-1.5 text-xs font-medium border border-red-200 text-red-700 rounded-md hover:bg-red-50">Reject</button>
                          </>
                        )}
                        {org.status === 'approved' && (
                          <button disabled={busyId === org.id} onClick={() => handleSetStatus(org, 'suspended')} className="px-3 py-1.5 text-xs font-medium border border-amber-300 text-amber-800 rounded-md hover:bg-amber-50">Suspend</button>
                        )}
                        {(org.status === 'suspended' || org.status === 'rejected') && (
                          <button disabled={busyId === org.id} onClick={() => handleSetStatus(org, 'approved')} className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800">Reinstate</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'analytics' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-base font-semibold text-slate-900 mb-1">Cross-Organization Volume</h2>
            <p className="text-xs text-slate-500 mb-6">Queue tokens and scheduled appointments across all registered organizations.</p>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.analytics.orgBreakdown || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="tokens" name="Queue Tokens" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="appointments" name="Appointments" fill="#0F172A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="divide-y divide-slate-100">
              {data.auditLogs.map((log) => (
                <div key={log.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-slate-800">{log.summary}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{log.actorName} · {log.actorRole} · {log.action}</p>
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
  );
}
