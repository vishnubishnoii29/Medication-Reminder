import { Navigate } from 'react-router-dom';
import { readJson } from '../config/storage';

/**
 * Guards routes by:
 * 1. Checking token existence
 * 2. Checking token expiry (client-side, without verifying signature)
 * 3. Optionally enforcing admin role
 */
const ProtectedRoute = ({ children, requireAdmin = false }) => {
  const token = localStorage.getItem('token');

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  // Check token expiry by parsing the JWT payload (base64)
  let isExpired;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    // eslint-disable-next-line react-hooks/purity
    isExpired = payload.exp * 1000 < Date.now();
  } catch {
    isExpired = true; // Malformed token
  }

  if (isExpired) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    return <Navigate to="/login" replace />;
  }

  // Role-based guard for admin routes
  if (requireAdmin) {
    const user = readJson('user', {});
    if (user.role !== 'admin') {
      return <Navigate to="/dashboard" replace />;
    }
  }

  return children;
};

export default ProtectedRoute;
