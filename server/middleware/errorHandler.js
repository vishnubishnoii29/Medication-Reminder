const AppError = require('../utils/appError');
const logger = require('../config/logger');

const handleCastErrorDB = err => {
  const message = `Invalid ${err.path}: ${err.value}.`;
  return new AppError(message, 400);
};

// Never echo the duplicate value back: for an email it would confirm that the account exists.
const handleDuplicateFieldsDB = err => {
  const field = Object.keys(err.keyPattern || err.keyValue || {})[0];
  const message = field === 'email'
    ? 'We could not create an account with those details. If you already have one, log in or reset your password.'
    : 'That value is already in use. Please use another one.';
  return new AppError(message, 400);
};

const handleValidationErrorDB = err => {
  const errors = Object.values(err.errors).map(el => el.message);
  const message = `Invalid input data. ${errors.join('. ')}`;
  return new AppError(message, 400);
};

const handleJWTError = () => new AppError('Invalid token. Please log in again!', 401);
const handleJWTExpiredError = () => new AppError('Your token has expired! Please log in again.', 401);

const sendErrorDev = (err, res) => {
  res.status(err.statusCode).json({
    status: err.status,
    error: err,
    message: err.message,
    stack: err.stack
  });
};

const sendErrorProd = (err, res) => {
  // Operational, trusted error: send message to client
  if (err.isOperational) {
    res.status(err.statusCode).json({
      status: err.status,
      message: err.message
    });
  // Programming or other unknown error: don't leak error details
  } else {
    // 1) Log error
    logger.error('ERROR 💥', err);

    // 2) Send generic message
    res.status(500).json({
      status: 'error',
      message: 'Something went very wrong!'
    });
  }
};

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  err.statusCode = err.statusCode || 500;
  err.status = err.status || 'error';

  // Map known library errors to operational AppErrors. Check the original err:
  // `name` lives on the prototype, so a spread copy would lose it.
  let error = err;
  if (err.name === 'CastError') error = handleCastErrorDB(err);
  else if (err.code === 11000) error = handleDuplicateFieldsDB(err);
  else if (err.name === 'ValidationError') error = handleValidationErrorDB(err);
  else if (err.name === 'JsonWebTokenError') error = handleJWTError();
  else if (err.name === 'TokenExpiredError') error = handleJWTExpiredError();
  // body-parser errors carry their own status; without this they were reported as 500s
  else if (err.type === 'entity.parse.failed') error = new AppError('The request body is not valid JSON.', 400);
  else if (err.type === 'entity.too.large') error = new AppError('The request body is too large.', 413);

  if (error.statusCode >= 500) logger.error('Unhandled error:', err);

  if (process.env.NODE_ENV === 'development') {
    sendErrorDev(error, res);
  } else {
    sendErrorProd(error, res);
  }
};
