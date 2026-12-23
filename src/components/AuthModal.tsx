import { useState, type FormEvent } from 'react';
import { X, ArrowRight, ShieldCheck, Phone, Building2 } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { signInWithGoogle } from '../lib/firebase';
import type { OrganizationCategory, SafeUser } from '../types';

export type AuthTab = 'customer' | 'staff' | 'setup_admin' | 'register_org';

interface AuthModalProps {
  initialTab?: AuthTab;
  hasSuperAdmin: boolean;
  envSuperAdminConfigured: boolean;
  onSuccess: (user: SafeUser) => void;
  onClose: () => void;
  onCatalogRefresh: () => void;
}

export function AuthModal({
  initialTab = 'customer',
  hasSuperAdmin,
  envSuperAdminConfigured,
  onSuccess,
  onClose,
  onCatalogRefresh,
}: AuthModalProps) {
  const [tab, setTab] = useState<AuthTab>(
    initialTab === 'setup_admin' && hasSuperAdmin ? 'staff' : initialTab
  );
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Customer OTP state
  const [phone, setPhone] = useState('');
  const [custName, setCustName] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [previewOtp, setPreviewOtp] = useState('');

  // Staff / Admin login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // First-run Super Admin setup state
  const [saName, setSaName] = useState('');
  const [saEmail, setSaEmail] = useState('');
  const [saPassword, setSaPassword] = useState('');

  // Register Organization state
  const [orgName, setOrgName] = useState('');
  const [orgCategory, setOrgCategory] = useState<OrganizationCategory>('Clinic');
  const [orgCity, setOrgCity] = useState('');
  const [orgDesc, setOrgDesc] = useState('');
  const [orgPhone, setOrgPhone] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ sent: boolean; previewOtp: string; phone: string }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ phone, name: custName || undefined }),
      });
      setOtpSent(true);
      setPreviewOtp(res.previewOtp);
      setPhone(res.phone);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone, code: otpCode, name: custName || undefined }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setBusy(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/firebase', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetupAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({ name: saName, email: saEmail, password: saPassword }),
      });
      setAuthToken(res.token);
      onCatalogRefresh();
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not set up Super Admin.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterOrg = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: SafeUser }>('/api/organizations/register', {
        method: 'POST',
        body: JSON.stringify({
          organizationName: orgName,
          category: orgCategory,
          city: orgCity,
          description: orgDesc,
          contactPhone: orgPhone,
          adminName,
          adminEmail,
          password: adminPassword,
        }),
      });
      setAuthToken(res.token);
      onCatalogRefresh();
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Organization registration failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {tab === 'customer' && 'Customer Verification'}
              {tab === 'staff' && 'Staff & Admin Sign In'}
              {tab === 'setup_admin' && 'Initialize Super Admin'}
              {tab === 'register_org' && 'Register Organization'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {tab === 'customer' && 'Verify your phone number to join queues and manage bookings.'}
              {tab === 'staff' && 'Access your counter console, organization dashboard, or platform oversight.'}
              {tab === 'setup_admin' && 'One-time setup to claim the SmartQ Super Admin account.'}
              {tab === 'register_org' && 'Submit your venue for Super Admin review and approval.'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
            aria-label="Close sign in dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => { setTab('customer'); setError(''); }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Customer
            </button>
            <button
              type="button"
              onClick={() => { setTab('staff'); setError(''); }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'staff' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Staff / Admin
            </button>
            <button
              type="button"
              onClick={() => { setTab('register_org'); setError(''); }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'register_org' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Register Venue
            </button>
            {!hasSuperAdmin && !envSuperAdminConfigured && (
              <button
                type="button"
                onClick={() => { setTab('setup_admin'); setError(''); }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${tab === 'setup_admin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Admin Setup
              </button>
            )}
          </div>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-md border border-red-200 bg-red-50 text-xs text-red-700">
              {error}
            </div>
          )}

          {tab === 'customer' && (
            !otpSent ? (
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="e.g. Jordan Patel"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Mobile Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 206 555 0199"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Phone className="w-4 h-4" />
                  {busy ? 'Sending code...' : 'Send Verification Code'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="px-3.5 py-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  <p>Code issued for <span className="font-mono text-slate-900">{phone}</span>.</p>
                  {previewOtp && (
                    <p className="mt-1.5">
                      Preview verification code:{' '}
                      <button
                        type="button"
                        onClick={() => setOtpCode(previewOtp)}
                        className="font-mono font-semibold text-blue-700 underline underline-offset-2"
                      >
                        {previewOtp}
                      </button>{' '}
                      <span className="text-slate-500">(click to fill)</span>
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">6-Digit Code</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    inputMode="numeric"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="w-full px-3.5 py-2.5 text-center text-xl font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => { setOtpSent(false); setOtpCode(''); setError(''); }}
                    className="px-4 py-2.5 border border-slate-300 text-slate-700 text-sm font-medium rounded-md hover:bg-slate-50 transition-colors"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={busy || otpCode.length !== 6}
                    className="flex-1 py-2.5 px-4 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    {busy ? 'Verifying...' : 'Verify & Continue'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )
          )}

          {tab === 'staff' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Work Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 bg-slate-900 text-white text-sm font-medium rounded-md hover:bg-slate-800 disabled:opacity-60 transition-colors"
              >
                {busy ? 'Signing in...' : 'Sign In'}
              </button>
              {!hasSuperAdmin && !envSuperAdminConfigured && (
                <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
                  First time running SmartQ?{' '}
                  <button
                    type="button"
                    onClick={() => setTab('setup_admin')}
                    className="text-blue-700 font-medium hover:underline"
                  >
                    Claim the Super Admin account
                  </button>{' '}
                  to review organizations and manage the platform.
                </p>
              )}
            </form>
          )}

          {(tab === 'customer' || tab === 'staff') && !otpSent && (
            <div className="mt-4 pt-4 border-t border-slate-100">
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 border border-slate-300 bg-white text-slate-800 text-sm font-medium rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2.5"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
                Continue with Google
              </button>
            </div>
          )}

          {tab === 'setup_admin' && (
            <form onSubmit={handleSetupAdmin} className="space-y-4">
              <div className="px-3.5 py-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-900">
                This one-time setup locks automatically once the first Super Admin account is created. Passwords are hashed server-side with scrypt.
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Administrator Name</label>
                <input
                  type="text"
                  required
                  value={saName}
                  onChange={(e) => setSaName(e.target.value)}
                  placeholder="Platform Administrator"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Admin Email</label>
                <input
                  type="email"
                  required
                  value={saEmail}
                  onChange={(e) => setSaEmail(e.target.value)}
                  placeholder="admin@smartq.local"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Password (min 8 characters)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={saPassword}
                  onChange={(e) => setSaPassword(e.target.value)}
                  placeholder="Choose a strong password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                {busy ? 'Creating account...' : 'Create Super Admin Account'}
              </button>
            </form>
          )}

          {tab === 'register_org' && (
            <form onSubmit={handleRegisterOrg} className="space-y-3.5 max-h-[65vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name</label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Cedar Grove Clinic"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={orgCategory}
                    onChange={(e) => setOrgCategory(e.target.value as OrganizationCategory)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white"
                  >
                    <option value="Clinic">Clinic</option>
                    <option value="Bank">Bank</option>
                    <option value="Salon">Salon</option>
                    <option value="Government">Government</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={orgCity}
                    onChange={(e) => setOrgCity(e.target.value)}
                    placeholder="Boston, MA"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact Phone</label>
                  <input
                    type="tel"
                    required
                    value={orgPhone}
                    onChange={(e) => setOrgPhone(e.target.value)}
                    placeholder="+1 617 555 0140"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Service Summary</label>
                <textarea
                  required
                  minLength={10}
                  rows={2}
                  value={orgDesc}
                  onChange={(e) => setOrgDesc(e.target.value)}
                  placeholder="Describe queues or appointment services offered at this organization."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Admin Full Name</label>
                  <input
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Admin Email</label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="ops@venue.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admin Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Create password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 bg-blue-700 text-white text-sm font-medium rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
              >
                <Building2 className="w-4 h-4" />
                {busy ? 'Submitting...' : 'Submit Organization for Approval'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
