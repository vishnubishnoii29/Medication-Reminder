const rateLimit = require('express-rate-limit');

// Brute-force brake for the routes that take a password or a one-time token.
// It is NOT applied to /auth/me and the other signed-in routes: the app calls those on every
// page load, so counting them locked ordinary users (and everyone sharing their IP) out.
const credentialLimiter = rateLimit({
  max: 20,
  windowMs: 15 * 60 * 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'fail', message: 'Too many attempts from this IP, please try again in 15 minutes.' }
});

// Each chat message calls a paid AI model, so cap how many one account can send.
// Mounted after authentication, so the key is the user id (not the IP).
const chatLimiter = rateLimit({
  max: Number(process.env.CHAT_MESSAGES_PER_HOUR) || 30,
  windowMs: 60 * 60 * 1000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.id),
  message: { status: 'fail', message: 'You have reached the hourly chat limit. Please try again later.' }
});

module.exports = { credentialLimiter, chatLimiter };
