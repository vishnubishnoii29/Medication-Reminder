import { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { MailWarning } from 'lucide-react';
import { API_BASE } from '../config/api';

// Shown while the signed-in user's email is unverified (reminder emails are held back until then).
const VerifyEmailBanner = () => {
  const [unverified, setUnverified] = useState(false);
  const [sending, setSending] = useState(false);
  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

  useEffect(() => {
    let active = true;
    axios.get(`${API_BASE}/api/v1/auth/me`, { headers: headers() })
      .then(res => { if (active) setUnverified(res.data.data?.emailVerified === false); })
      .catch(() => {}); // the banner is optional; stay hidden on errors
    return () => { active = false; };
  }, []);

  if (!unverified) return null;

  const resend = async () => {
    setSending(true);
    try {
      await axios.post(`${API_BASE}/api/v1/auth/resend-verification`, {}, { headers: headers() });
      toast.success('Verification email sent. Check your inbox.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send the email.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-900/10 dark:text-amber-200">
      <MailWarning size={18} className="shrink-0" />
      <span className="flex-1 min-w-[12rem]">Verify your email to receive reminder emails.</span>
      <button onClick={resend} disabled={sending} className="font-bold underline disabled:opacity-60">
        {sending ? 'Sending…' : 'Resend email'}
      </button>
    </div>
  );
};

export default VerifyEmailBanner;
