require('dotenv').config();
const mongoose = require('mongoose');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('FATAL: JWT_SECRET must be set (min 16 chars). Exiting.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  // Without these the app would start "fine" and quietly use localhost: emailed links would point
  // at localhost and the browser would be refused by CORS.
  const missing = ['MONGO_URI', 'CLIENT_URL'].filter(k => !process.env[k]);
  if (missing.length) {
    console.error(`FATAL: ${missing.join(', ')} must be set in production. Exiting.`);
    process.exit(1);
  }
}
const http = require('http');
const { Server } = require('socket.io');

// Uncaught Exception Handler
process.on('uncaughtException', err => {
  console.log('UNCAUGHT EXCEPTION! 💥 Shutting down...');
  console.error(err);
  process.exit(1);
});

const app = require('./app');
const logger = require('./config/logger');
const socketHandler = require('./sockets');
const cronService = require('./services/cronService');
const clientUrl = require('./config/clientUrl');

const server = http.createServer(app);

// Setup Socket.io
const io = new Server(server, {
  cors: {
    origin: clientUrl(),
    methods: ['GET', 'POST']
  }
});
socketHandler(io);
app.set('io', io); // lets controllers emit to a user's socket room

// Database Connection
const DB = process.env.MONGO_URI || 'mongodb://localhost:27017/medimind';

mongoose
  .connect(DB)
  .then(() => {
    logger.info('DB connection successful!');
    
    // Initialize Cron Jobs after DB connects
    cronService.init(io);
  })
  .catch(err => {
    // Without a database nothing works (the reminder cron never starts), and /health would still
    // say "ok", so the host would never restart us. Exit so it does.
    logger.error('DB Connection Error:', err);
    process.exitCode = 1;
    server.close(() => process.exit(1));
    setTimeout(() => process.exit(1), 3000).unref();
  });

const port = process.env.PORT || 5000;
server.listen(port, () => {
  logger.info(`App running on port ${port}...`);
});

// The host sends SIGTERM on every deploy and restart: stop taking requests, let in-flight ones
// finish, close the database cleanly, then exit (forcing it after 10 s if something hangs).
const shutdown = (signal) => {
  logger.info(`${signal} received, shutting down...`);
  setTimeout(() => process.exit(0), 10000).unref();
  io.close(() => {
    mongoose.connection.close().finally(() => process.exit(0));
  });
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// A stray promise rejection leaves the process in an unknown state: log it, stop cleanly and let the
// host restart us. Open WebSocket connections keep server.close() from ever finishing, so the exit
// is forced after a few seconds.
process.on('unhandledRejection', err => {
  logger.error('UNHANDLED REJECTION, shutting down:', err);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 5000).unref();
  io.close(() => process.exit(1));
});
