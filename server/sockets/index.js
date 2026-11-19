const logger = require('../config/logger');
const { userFromToken } = require('../utils/accessToken');

// Chat is handled via REST (chatController.js). This socket handler only:
//   1. authenticates the user on connect, with the same checks as the REST API
//   2. joins them to their private room (real-time reminder_alert / low_stock events)
//   3. drops the connection when their token expires, so a long-lived tab cannot keep receiving
//      alerts after the session should have ended

module.exports = (io) => {
  io.use(async (socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication error'));

    try {
      const { user, decoded, error } = await userFromToken(token);
      if (error) return next(new Error('Authentication error'));
      socket.user = { id: String(user._id), exp: decoded.exp };
      next();
    } catch (err) {
      logger.error('Socket authentication failed:', err.message);
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    logger.info(`User connected: ${socket.user.id}`);
    socket.join(socket.user.id);

    const msLeft = socket.user.exp * 1000 - Date.now();
    const expiry = setTimeout(() => socket.disconnect(true), Math.min(Math.max(msLeft, 0), 2 ** 31 - 1));
    expiry.unref();

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      logger.info(`User disconnected: ${socket.user.id}`);
    });
  });
};
