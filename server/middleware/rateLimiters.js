const rateLimit = require('express-rate-limit');

// The address a request is about, normalised; '' when the body has none
const emailOf = (req) => (req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '');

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

// Failed logins per account (successes do not count), on top of the per-IP limit: guessing one
// person's password from many addresses is otherwise unbounded.
const loginAccountLimiter = rateLimit({
  max: 10,
  windowMs: 15 * 60 * 1000,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  // Per-account only: a request with no address is already counted by the per-IP limiter
  skip: (req) => !emailOf(req),
  keyGenerator: (req) => `login:${emailOf(req)}`,
  message: { status: 'fail', message: 'Too many failed logins for this account. Please try again in 15 minutes.' }
});

// A password-reset email goes to whoever owns the address, so cap them per address as well:
// the per-IP limit alone lets one client mail-bomb a victim from many IPs' worth of allowance.
// The limit applies to every address alike, so a 429 reveals nothing about whether it is registered.
const forgotPasswordLimiter = rateLimit({
  max: 3,
  windowMs: 60 * 60 * 1000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !emailOf(req),
  keyGenerator: (req) => `email:${emailOf(req)}`,
  message: { status: 'fail', message: 'Too many reset requests for this address. Please try again in an hour.' }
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

module.exports = { credentialLimiter, loginAccountLimiter, forgotPasswordLimiter, chatLimiter };
