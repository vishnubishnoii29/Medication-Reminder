import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { currentSubscription, disablePush, enablePush, fetchPushConfig, pushSupported } from '../config/push';

// Settings card for browser alerts: system notifications while the tab is open, plus Web Push
// (delivered even when the app is closed) when the server has VAPID keys configured.
const BrowserPushCard = () => {
  const token = localStorage.getItem('token');
  const supported = typeof Notification !== 'undefined';
  const [permission, setPermission] = useState(supported ? Notification.permission : 'unsupported');
  const [serverPush, setServerPush] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setServerPush((await fetchPushConfig(token)).enabled);
      setSubscribed(Boolean(await currentSubscription()));
    } catch { /* status is cosmetic; leave defaults */ }
  }, [token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (supported) refresh();
  }, [supported, refresh]);

  if (!supported) return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      const { pushed } = await enablePush(token);
      toast.success(pushed ? 'Alerts enabled, even when MediMind is closed' : 'Browser notifications enabled');
    } catch (err) {
      toast.error(err.message === 'permission-denied' ? 'Permission was not granted' : 'Could not enable notifications');
    } finally {
      setPermission(Notification.permission);
      await refresh();
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      await disablePush(token);
      toast.success('Background alerts turned off on this device');
    } catch {
      toast.error('Could not turn off background alerts');
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const canPush = serverPush && pushSupported();

  let description = 'Get a system notification when a dose is due.';
  if (permission === 'denied') description = 'Blocked. Allow notifications for this site in your browser settings.';
  else if (subscribed) description = 'On. You will be alerted on this device even when MediMind is closed.';
  else if (permission === 'granted' && canPush) description = 'Enabled while the app is open. Turn on background alerts to be reminded when it is closed.';
  else if (permission === 'granted') description = 'Enabled while the app is open.';

  const needsEnable = permission === 'default' || (permission === 'granted' && canPush && !subscribed);

  return (
    <div className="flex items-center justify-between gap-4 p-4 bg-slate-50 dark:bg-black border border-slate-100 dark:border-slate-700 rounded-2xl">
      <div>
        <h4 className="font-bold text-slate-800 dark:text-white">Browser Notifications</h4>
        <p className="text-xs text-slate-500 font-medium">{description}</p>
      </div>
      {needsEnable && (
        <button onClick={turnOn} disabled={busy} className="px-4 py-2 bg-gradient-premium text-white rounded-xl text-sm font-semibold disabled:opacity-60 shrink-0">
          {busy ? 'Working…' : 'Enable'}
        </button>
      )}
      {subscribed && (
        <button onClick={turnOff} disabled={busy} className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 rounded-xl text-sm font-semibold disabled:opacity-60 shrink-0">
          Turn off
        </button>
      )}
    </div>
  );
};

export default BrowserPushCard;
