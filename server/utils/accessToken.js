const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Checks a bearer token the same way for REST requests and socket handshakes, so a logged-out,
// deleted, deactivated or password-changed account is refused everywhere.
// Returns { user, decoded } or { error } (a message that is safe to show the client).
exports.userFromToken = async (token) => {
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return { error: 'Invalid or expired token. Please log in again.' };
  }

  // `active` is hidden by default; only an explicit false disables an account (older users lack it)
  const user = await User.findOne({ _id: decoded.id, active: { $ne: false } });
  if (!user) return { error: 'The user belonging to this token does no longer exist.' };

  if (user.changedPasswordAfter(decoded.iat)) {
    return { error: 'User recently changed password! Please log in again.' };
  }
  if ((decoded.v ?? 0) !== (user.tokenVersion ?? 0)) {
    return { error: 'You have been logged out. Please log in again.' };
  }
  // Tokens from before versions existed have no `v`; the old timestamp still applies to them
  if (decoded.v === undefined && user.tokensInvalidBefore
      && decoded.iat <= Math.floor(user.tokensInvalidBefore.getTime() / 1000)) {
    return { error: 'You have been logged out. Please log in again.' };
  }
  return { user, decoded };
};
