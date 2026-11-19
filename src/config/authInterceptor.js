import axios from 'axios';

// One place that ends a session the server no longer accepts (logged out elsewhere, password
// changed, account removed). Without it each page just shows its own error while the stale token
// stays in localStorage until it expires.
//
// A 401 from these routes is a normal answer, not a dead session: wrong password on login,
// wrong password when confirming account deletion, a spent verification link.
const EXPECTED_401 = [
  { method: 'post', path: /\/auth\/(login|register|forgotpassword|verify-email\/)/ },
  { method: 'patch', path: /\/auth\/resetpassword\// },
  { method: 'delete', path: /\/auth\/me$/ }
];

export const isSessionExpired = (error) => {
  if (error?.response?.status !== 401) return false;
  const { method = 'get', url = '' } = error.config || {};
  return !EXPECTED_401.some(r => r.method === method.toLowerCase() && r.path.test(url));
};

export const installAuthInterceptor = (onExpired) => {
  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      // Only when we think we are signed in: this also keeps a failing login page from looping
      if (isSessionExpired(error) && localStorage.getItem('token')) onExpired();
      return Promise.reject(error);
    }
  );
};

export const redirectToLogin = () => {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  window.location.replace('/login');
};
