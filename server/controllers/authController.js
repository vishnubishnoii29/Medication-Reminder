const jwt = require('jsonwebtoken');
// eslint-disable-next-line no-redeclare
const crypto = require('crypto');
const User = require('../models/User');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { sendEmail } = require('../services/emailService');
const { isValidTimezone } = require('../utils/timezone');

const signToken = id => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d'
  });
};

// The app sends the token as `Authorization: Bearer ...` (kept in localStorage), so no cookie is
// set: an unused auth cookie would only add a cross-site request forgery surface.
const createSendToken = (user, statusCode, res) => {
  const token = signToken(user._id);

  // Remove password from output
  user.password = undefined;

  res.status(statusCode).json({
    status: 'success',
    token,
    data: user
  });
};

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const hashToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

// Stores a fresh hashed token on the user and emails the link. Email failure is logged,
// not thrown: the user can ask for another link from the app.
const issueVerification = async (user) => {
  const raw = crypto.randomBytes(32).toString('hex');
  user.emailVerificationToken = hashToken(raw);
  user.emailVerificationExpires = Date.now() + VERIFY_TTL_MS;
  await user.save({ validateBeforeSave: false });

  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
  try {
    await sendEmail({
      to: user.email,
      subject: 'Confirm your MediMind.ai email',
      text: `Hi ${user.name},

Confirm your email so we can send you medication reminders:
${clientUrl}/verify-email/${raw}

The link is valid for 24 hours. If you didn't sign up, ignore this email.`
    });
  } catch (err) {
    require('../config/logger').error('Verification email failed:', err.message);
  }
};

exports.register = catchAsync(async (req, res) => {
  const newUser = await User.create({
    name: req.body.name,
    email: req.body.email,
    password: req.body.password,
    emailVerified: false
  });
  await issueVerification(newUser);

  createSendToken(newUser, 201, res);
});

// POST /auth/verify-email/:token (public: the link may be opened in another browser)
exports.verifyEmail = catchAsync(async (req, res, next) => {
  const user = await User.findOne({
    emailVerificationToken: hashToken(req.params.token),
    emailVerificationExpires: { $gt: Date.now() }
  });
  if (!user) return next(new AppError('This verification link is invalid or has expired.', 400));

  user.emailVerified = true;
  user.emailVerificationToken = undefined;
  user.emailVerificationExpires = undefined;
  await user.save({ validateBeforeSave: false });

  res.status(200).json({ status: 'success', message: 'Email verified.' });
});

// POST /auth/resend-verification (logged in)
exports.resendVerification = catchAsync(async (req, res, next) => {
  if (req.user.emailVerified !== false) return next(new AppError('Your email is already verified.', 400));
  await issueVerification(req.user);
  res.status(200).json({ status: 'success', message: 'Verification email sent.' });
});

exports.login = catchAsync(async (req, res, next) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return next(new AppError('Please provide email and password!', 400));
  }

  const user = await User.findOne({ email }).select('+password');

  if (!user || !(await user.correctPassword(password, user.password))) {
    return next(new AppError('Incorrect email or password', 401));
  }

  createSendToken(user, 200, res);
});

// Logging out invalidates every token issued before now. The call is public so a client with an
// expired or bad token can still "log out" locally; a valid token additionally revokes the rest.
exports.logout = catchAsync(async (req, res) => {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer')) {
    try {
      const decoded = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
      await User.updateOne({ _id: decoded.id }, { tokensInvalidBefore: new Date() });
    } catch {
      // bad or expired token: nothing to revoke
    }
  }
  res.status(200).json({ status: 'success' });
});

// FIX: jwt.verify wrapped in try/catch so synchronous throws don't escape catchAsync
exports.protect = catchAsync(async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return next(new AppError('You are not logged in! Please log in to get access.', 401));
  }

  // Safely verify token — jwt.verify throws synchronously on bad tokens
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return next(new AppError('Invalid or expired token. Please log in again.', 401));
  }

  const currentUser = await User.findById(decoded.id);
  if (!currentUser) {
    return next(new AppError('The user belonging to this token does no longer exist.', 401));
  }

  if (currentUser.changedPasswordAfter(decoded.iat)) {
    return next(new AppError('User recently changed password! Please log in again.', 401));
  }
  if (currentUser.tokensInvalidBefore && decoded.iat <= Math.floor(currentUser.tokensInvalidBefore.getTime() / 1000)) {
    return next(new AppError('You have been logged out. Please log in again.', 401));
  }

  req.user = currentUser;
  next();
});

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to perform this action', 403));
    }
    next();
  };
};

exports.getMe = (req, res) => {
  res.status(200).json({
    status: 'success',
    data: req.user
  });
};

exports.updateMe = catchAsync(async (req, res, next) => {
  if (req.body.password) {
    return next(new AppError('This route is not for password updates.', 400));
  }

  // Whitelist fields: never let clients set role, tokens, etc.
  const update = {};
  if (typeof req.body.name === 'string') update.name = req.body.name;
  const s = req.body.settings || {};
  if (s.notifications && typeof s.notifications === 'object') {
    ['email', 'push', 'sms', 'sound'].forEach(k => {
      if (typeof s.notifications[k] === 'boolean') update[`settings.notifications.${k}`] = s.notifications[k];
    });
  }
  if (['light', 'dark', 'system'].includes(s.theme)) update['settings.theme'] = s.theme;
  if (typeof s.timezone === 'string' && isValidTimezone(s.timezone)) update['settings.timezone'] = s.timezone;

  const updatedUser = await User.findByIdAndUpdate(req.user.id, update, {
    returnDocument: 'after',
    runValidators: true
  });

  res.status(200).json({
    status: 'success',
    data: updatedUser
  });
});

// NEW: Forgot Password — generates a reset token and stores its hash in the DB
exports.forgotPassword = catchAsync(async (req, res) => {
  const genericResponse = {
    status: 'success',
    message: 'If an account with that email exists, a password reset link has been sent.'
  };

  const user = await User.findOne({ email: req.body.email });
  // Same response whether or not the user exists (prevents email enumeration)
  if (!user) return res.status(200).json(genericResponse);

  const resetToken = crypto.randomBytes(32).toString('hex');
  user.passwordResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');
  user.passwordResetExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
  await user.save({ validateBeforeSave: false });

  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
  const resetUrl = `${clientUrl}/reset-password/${resetToken}`;
  try {
    await sendEmail({
      to: user.email,
      subject: 'MediMind.ai password reset (valid for 10 minutes)',
      text: `Hi ${user.name},

Reset your password here: ${resetUrl}

If you didn't request this, ignore this email.`
    });
  } catch (err) {
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save({ validateBeforeSave: false });
    require('../config/logger').error('Password reset email failed:', err.message);
  }

  res.status(200).json(genericResponse);
});

// NEW: Reset Password — validates token and sets a new password
exports.resetPassword = catchAsync(async (req, res, next) => {
  // Hash the token from the URL to compare with DB
  const hashedToken = crypto.createHash('sha256').update(req.params.token).digest('hex');

  const user = await User.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpires: { $gt: Date.now() }
  });

  if (!user) {
    return next(new AppError('Token is invalid or has expired.', 400));
  }

  user.password = req.body.password;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  await user.save();

  createSendToken(user, 200, res);
});
