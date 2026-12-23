import { useEffect, useState, useCallback } from 'react';
import { LogOut } from 'lucide-react';
import { apiRequest, setAuthToken } from './lib/api';
import { logOutFirebase } from './lib/firebase';
import { getSocket } from './lib/socket';
import type { BootstrapPayload, QueueSummary, SafeUser } from './types';
import { CustomerPortal } from './components/CustomerPortal';
import { StaffConsole } from './components/StaffConsole';
import { OrgAdminConsole } from './components/OrgAdminConsole';
import { SuperAdminConsole } from './components/SuperAdminConsole';
import { AuthModal, type AuthTab } from './components/AuthModal';

type WorkspaceView = 'discover' | 'passes' | 'staff' | 'org_admin' | 'super_admin';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [view, setView] = useState<WorkspaceView>('discover');
  const [authOpen, setAuthOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<AuthTab>('customer');
  const [socketConnected, setSocketConnected] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await apiRequest<BootstrapPayload>('/api/bootstrap');
      setBootstrap(res);
      setBootstrapError(null);
    } catch {
      setBootstrapError('Unable to load live venues and queue status right now. Please try again.');
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const socket = getSocket();
    setSocketConnected(socket.connected);

    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    const onQueueUpdated = (evt: { serviceId: string; summary: QueueSummary }) => {
      setBootstrap((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          queueSummaries: {
            ...prev.queueSummaries,
            [evt.serviceId]: evt.summary,
          },
        };
      });
    };
    const onCatalogUpdated = () => {
      loadBootstrap();
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('queue:updated', onQueueUpdated);
    socket.on('catalog:updated', onCatalogUpdated);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('queue:updated', onQueueUpdated);
      socket.off('catalog:updated', onCatalogUpdated);
    };
  }, [loadBootstrap]);

  const openAuth = (tab: AuthTab) => {
    setAuthInitialTab(tab);
    setAuthOpen(true);
  };

  const handleNavClick = (target: WorkspaceView) => {
    if (target === 'discover' || target === 'passes') {
      setView(target);
      return;
    }
    if (target === 'staff') {
      if (user && ['staff', 'org_admin', 'super_admin'].includes(user.role)) {
        setView('staff');
      } else {
        openAuth('staff');
      }
      return;
    }
    if (target === 'org_admin') {
      if (user && ['org_admin', 'super_admin'].includes(user.role)) {
        setView('org_admin');
      } else {
        openAuth('register_org');
      }
      return;
    }
    if (target === 'super_admin') {
      if (user && user.role === 'super_admin') {
        setView('super_admin');
      } else {
        openAuth(bootstrap && !bootstrap.hasSuperAdmin && !bootstrap.envSuperAdminConfigured ? 'setup_admin' : 'staff');
      }
    }
  };

  const handleAuthSuccess = (authedUser: SafeUser) => {
    setUser(authedUser);
    setAuthOpen(false);
    pushToast(`Signed in as ${authedUser.name}.`, 'success');
    if (authedUser.role === 'super_admin') setView('super_admin');
    else if (authedUser.role === 'org_admin') setView('org_admin');
    else if (authedUser.role === 'staff') setView('staff');
    else setView('passes');
  };

  const handleSignOut = () => {
    setAuthToken(null);
    void logOutFirebase().catch(() => {});
    setUser(null);
    setView('discover');
    pushToast('Signed out.', 'info');
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            onClick={() => setView('discover')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            SmartQ
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              onClick={() => handleNavClick('discover')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${view === 'discover' ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-blue-700' : ''}`}
            >
              Discover
            </button>
            <button
              onClick={() => handleNavClick('passes')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${view === 'passes' ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-blue-700' : ''}`}
            >
              My Passes
            </button>
            <button
              onClick={() => handleNavClick('staff')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${view === 'staff' ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-blue-700' : ''}`}
            >
              Staff Console
            </button>
            <button
              onClick={() => handleNavClick('org_admin')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${view === 'org_admin' ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-blue-700' : ''}`}
            >
              Org Admin
            </button>
            <button
              onClick={() => handleNavClick('super_admin')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${view === 'super_admin' ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-blue-700' : ''}`}
            >
              Super Admin
            </button>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                onClick={handleSignOut}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <span className="max-w-[110px] truncate">{user.name}</span>
                <LogOut className="w-3.5 h-3.5 text-slate-500" />
              </button>
            ) : (
              <button
                onClick={() => openAuth('customer')}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile compact nav strip */}
      <div className="md:hidden border-b border-slate-200 bg-slate-50 px-3 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            ['discover', 'Discover'],
            ['passes', 'My Passes'],
            ['staff', 'Staff'],
            ['org_admin', 'Org Admin'],
            ['super_admin', 'Super Admin'],
          ] as Array<[WorkspaceView, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => handleNavClick(id)}
            className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              view === id ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Content */}
      <main className="flex-1">
        {!bootstrap ? (
          bootstrapError ? (
            <div className="max-w-xl mx-auto px-6 py-20 text-center">
              <h1 className="font-display text-2xl font-semibold text-slate-900">
                Service Temporarily Unavailable
              </h1>
              <p className="text-sm text-slate-600 mt-3 leading-relaxed">
                {bootstrapError}
              </p>
              <button
                onClick={loadBootstrap}
                className="mt-6 px-5 py-2.5 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 transition-colors"
              >
                Try Again
              </button>
            </div>
          ) : (
            <div className="max-w-7xl mx-auto px-6 py-16 space-y-6">
              <div className="h-12 w-96 max-w-full bg-slate-100 rounded animate-pulse" />
              <div className="h-72 bg-slate-100 rounded-xl animate-pulse" />
            </div>
          )
        ) : view === 'staff' && user ? (
          <StaffConsole user={user} onToast={pushToast} />
        ) : view === 'org_admin' && user ? (
          <OrgAdminConsole user={user} onCatalogRefresh={loadBootstrap} onToast={pushToast} />
        ) : view === 'super_admin' && user ? (
          <SuperAdminConsole onCatalogRefresh={loadBootstrap} onToast={pushToast} />
        ) : (
          <CustomerPortal
            data={bootstrap}
            user={user}
            activeSection={view === 'passes' ? 'passes' : 'discover'}
            onSetSection={(sec) => setView(sec)}
            onRequestSignIn={() => openAuth('customer')}
            onRefreshBootstrap={loadBootstrap}
            socketConnected={socketConnected}
            onToast={pushToast}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>SmartQ — Digital Queue &amp; Appointment Management</p>
          <div className="flex items-center gap-5">
            <button onClick={() => openAuth('register_org')} className="hover:text-slate-900 transition-colors">
              Register Organization
            </button>
            <button onClick={() => openAuth('staff')} className="hover:text-slate-900 transition-colors">
              Staff Portal
            </button>
          </div>
        </div>
      </footer>

      {/* Auth Modal */}
      {authOpen && bootstrap && (
        <AuthModal
          initialTab={authInitialTab}
          hasSuperAdmin={bootstrap.hasSuperAdmin}
          envSuperAdminConfigured={bootstrap.envSuperAdminConfigured}
          onSuccess={handleAuthSuccess}
          onClose={() => setAuthOpen(false)}
          onCatalogRefresh={loadBootstrap}
        />
      )}

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-3 rounded-lg border text-xs font-medium shadow-sm ${
                t.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : t.tone === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-900 border-slate-800 text-white'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
