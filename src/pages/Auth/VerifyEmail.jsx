import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle, AlertCircle, Loader2 } from 'lucide-react';
import axios from 'axios';
import { API_BASE } from '../../config/api';
import Logo from '../../components/Logo';

// Landing page for the link in the verification email.
const VerifyEmail = () => {
  const { token } = useParams();
  const [state, setState] = useState({ status: 'loading', message: '' });
  const started = useRef(false); // the link is single-use, so never call twice (React strict mode)

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    axios.post(`${API_BASE}/api/v1/auth/verify-email/${token}`)
      .then(() => {
        // Keep the cached user in sync so the banner disappears immediately
        try {
          const saved = JSON.parse(localStorage.getItem('user') || 'null');
          if (saved) localStorage.setItem('user', JSON.stringify({ ...saved, emailVerified: true }));
        } catch { /* cached user is optional */ }
        setState({ status: 'success', message: 'Your email is verified. You will now receive reminder emails.' });
      })
      .catch((err) => {
        setState({
          status: 'error',
          message: err.response?.data?.message || 'We could not verify your email. Request a new link from your dashboard.'
        });
      });
  }, [token]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-black">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="flex justify-center"><Logo /></div>
        {state.status === 'loading' && (
          <p className="flex items-center justify-center gap-2 text-slate-500"><Loader2 className="animate-spin" size={20} /> Verifying…</p>
        )}
        {state.status === 'success' && (
          <div className="space-y-4" role="status">
            <CheckCircle className="mx-auto text-emerald-500" size={48} />
            <p className="text-slate-700 dark:text-slate-200 font-medium">{state.message}</p>
          </div>
        )}
        {state.status === 'error' && (
          <div className="space-y-4" role="alert">
            <AlertCircle className="mx-auto text-red-500" size={48} />
            <p className="text-slate-700 dark:text-slate-200 font-medium">{state.message}</p>
          </div>
        )}
        {state.status !== 'loading' && (
          <Link to="/dashboard" className="inline-block px-6 py-3 bg-primary text-white rounded-xl font-semibold">Go to dashboard</Link>
        )}
      </div>
    </div>
  );
};

export default VerifyEmail;
