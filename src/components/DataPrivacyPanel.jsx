import { useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { Download, Trash2 } from 'lucide-react';
import { API_BASE } from '../config/api';

const inputClass =
  'w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-red-500/20 focus:border-red-500 outline-none transition-all bg-white/50 dark:bg-black dark:text-white';

const DataPrivacyPanel = () => {
  const navigate = useNavigate();
  const [exporting, setExporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState('');
  const [deleting, setDeleting] = useState(false);

  const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

  const exportData = async () => {
    setExporting(true);
    try {
      const res = await axios.get(`${API_BASE}/api/v1/auth/export`, {
        headers: authHeaders(),
        responseType: 'blob'
      });
      const url = URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'medimind-export.json';
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Could not export your data. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const deleteAccount = async (e) => {
    e.preventDefault();
    setDeleting(true);
    try {
      await axios.delete(`${API_BASE}/api/v1/auth/me`, {
        headers: authHeaders(),
        data: { password }
      });
      localStorage.clear();
      toast.success('Your account has been deleted.');
      navigate('/');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not delete your account.');
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Data &amp; Privacy</h2>

      <section className="space-y-3">
        <h3 className="font-bold text-slate-800 dark:text-white">Download your data</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Get a JSON file with your profile, medicines, reminders, adherence history and chat history.
        </p>
        <button
          onClick={exportData}
          disabled={exporting}
          className="px-5 py-2.5 bg-primary text-white rounded-xl font-semibold flex items-center gap-2 disabled:opacity-60"
        >
          <Download size={18} /> {exporting ? 'Preparing…' : 'Export my data'}
        </button>
      </section>

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-8">
        <h3 className="font-bold text-red-600">Delete account</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Permanently removes your account and everything in it. This cannot be undone. Consider exporting your data first.
        </p>
        {!confirming ? (
          <button
            onClick={() => setConfirming(true)}
            className="px-5 py-2.5 border border-red-300 text-red-600 rounded-xl font-semibold flex items-center gap-2 hover:bg-red-50 dark:hover:bg-red-900/20"
          >
            <Trash2 size={18} /> Delete my account
          </button>
        ) : (
          <form onSubmit={deleteAccount} className="space-y-3 max-w-sm">
            <label className="text-sm font-medium text-slate-700 dark:text-slate-300 block" htmlFor="delete-password">
              Enter your password to confirm
            </label>
            <input
              id="delete-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
              autoComplete="current-password"
              required
            />
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={deleting || !password}
                className="px-5 py-2.5 bg-red-600 text-white rounded-xl font-semibold disabled:opacity-60"
              >
                {deleting ? 'Deleting…' : 'Permanently delete'}
              </button>
              <button
                type="button"
                onClick={() => { setConfirming(false); setPassword(''); }}
                className="px-5 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};

export default DataPrivacyPanel;
