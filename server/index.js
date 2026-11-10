require('dotenv').config();
const mongoose = require('mongoose');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  console.error('FATAL: JWT_SECRET must be set (min 16 chars). Exiting.');
  process.exit(1);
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

const server = http.createServer(app);

// Setup Socket.io
const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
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

// Unhandled Rejection Handler
process.on('unhandledRejection', err => {
  console.log('UNHANDLED REJECTION! 💥 Shutting down...');
  console.log(err.name, err.message);
  server.close(() => {
    process.exit(1);
  });
});
