import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { toast } from '../components/ui/Toast';
import { useBranding } from '../context/BrandingContext';

/**
 * Admin password recovery.
 *   /forgot-password           -> ask for a reset link (emailed to the account's own address)
 *   /reset-password?token=...  -> choose a new password (link valid 30 minutes, works once)
 */
function Shell({ title, sub, children }) {
  const { adminLogo, storeName } = useBranding();
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface-50 dark:bg-surface-950 px-4">
      <div className="w-full max-w-md glass-card p-8">
        <div className="text-center mb-7">
          <img src={adminLogo} alt={storeName || 'Logo'} className="h-12 max-h-12 w-auto mx-auto mb-4 object-contain"
            onError={(e) => { e.currentTarget.src = '/LOGO/Desktop.svg'; }} />
          <h1 className="text-2xl font-bold text-surface-900 dark:text-white font-display">{title}</h1>
          {sub && <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">{sub}</p>}
        </div>
        {children}
        <p className="text-center text-sm mt-6"><Link to="/login" className="text-primary-600 dark:text-primary-400 hover:underline">Back to sign in</Link></p>
      </div>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not send the link. Try again in a few minutes.');
    } finally { setBusy(false); }
  };
  if (sent) {
    return (
      <Shell title="Check your email" sub="If that email belongs to an admin account, a reset link is on its way.">
        <p className="text-sm text-surface-600 dark:text-surface-300 text-center">The link works once and expires in 30 minutes. Check the spam folder if it does not arrive within a few minutes.</p>
      </Shell>
    );
  }
  return (
    <Shell title="Forgot password" sub="We will email you a link to set a new password.">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-1.5">Email</label>
          <input id="email" type="email" className="input-field" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus placeholder="you@example.com" />
        </div>
        <button type="submit" disabled={busy} className="btn-primary w-full py-3 text-base">{busy ? 'Sending…' : 'Send reset link'}</button>
      </form>
    </Shell>
  );
}

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const valid = /^[a-f0-9]{64}$/i.test(token);

  const submit = async (e) => {
    e.preventDefault();
    if (pw.length < 8) { toast.warning('Use at least 8 characters'); return; }
    if (pw !== pw2) { toast.warning('The two passwords do not match'); return; }
    setBusy(true);
    try {
      await api.post('/auth/reset-password', { token, password: pw });
      toast.success('Password changed. Sign in with your new password.');
      navigate('/login');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not change the password');
    } finally { setBusy(false); }
  };

  if (!valid) {
    return (
      <Shell title="Link not valid" sub="This reset link is incomplete or has expired.">
        <p className="text-center"><Link to="/forgot-password" className="btn-primary inline-block px-5 py-2.5">Ask for a new link</Link></p>
      </Shell>
    );
  }
  return (
    <Shell title="Set a new password" sub="Choose a password with at least 8 characters.">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label htmlFor="pw" className="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-1.5">New password</label>
          <input id="pw" type={show ? 'text' : 'password'} className="input-field" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus />
        </div>
        <div>
          <label htmlFor="pw2" className="block text-sm font-medium text-surface-700 dark:text-surface-300 mb-1.5">Repeat new password</label>
          <input id="pw2" type={show ? 'text' : 'password'} className="input-field" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
        </div>
        <label className="flex items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passwords
        </label>
        <button type="submit" disabled={busy} className="btn-primary w-full py-3 text-base">{busy ? 'Saving…' : 'Save new password'}</button>
      </form>
    </Shell>
  );
}
