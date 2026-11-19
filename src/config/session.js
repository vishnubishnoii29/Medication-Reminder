import axios from 'axios';
import { API_BASE } from './api';
import { disablePush } from './push';

// Everything this browser keeps about the signed-in person
const SESSION_KEYS = ['token', 'user', 'user_notifications'];

// The one way to sign out. It does the server-side part too: without the call to /auth/logout the
// token would stay valid for days after "logging out" (anyone who copied it could keep using it),
// and without removing the push subscription this device would keep receiving the person's reminders.
// Both are best effort: the local session is always cleared, even offline.
export const signOut = async () => {
  const token = localStorage.getItem('token');
  if (token) {
    try { await disablePush(token); } catch { /* no subscription, offline or unsupported */ }
    try {
      await axios.post(`${API_BASE}/api/v1/auth/logout`, {}, { headers: { Authorization: `Bearer ${token}` } });
    } catch { /* the token will simply expire */ }
  }
  SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
};
