import axios from 'axios';
import { API_BASE } from './api';

const auth = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

export const pushSupported = () =>
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;

// The public VAPID key is base64url; PushManager wants bytes.
const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// -> { enabled: boolean, publicKey?: string }: whether the server has Web Push configured
export const fetchPushConfig = async (token) => {
  const res = await axios.get(`${API_BASE}/api/v1/push/public-key`, auth(token));
  return res.data.data;
};

// -> the browser's current push subscription for this app, or null
export const currentSubscription = async () => {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/sw.js');
  return registration ? registration.pushManager.getSubscription() : null;
};

// Asks for notification permission, then registers this browser for Web Push.
// Resolves { pushed: true } when subscribed, { pushed: false } when only in-tab alerts are possible
// (server has no VAPID keys). Throws Error('permission-denied') if the user declines.
export const enablePush = async (token) => {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('permission-denied');

  const config = await fetchPushConfig(token);
  if (!config.enabled || !pushSupported()) return { pushed: false };

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription())
    || await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey)
    });

  await axios.post(`${API_BASE}/api/v1/push/subscribe`, { subscription: subscription.toJSON() }, auth(token));
  return { pushed: true };
};

export const disablePush = async (token) => {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await axios.post(`${API_BASE}/api/v1/push/unsubscribe`, { endpoint: subscription.endpoint }, auth(token));
  await subscription.unsubscribe();
};
