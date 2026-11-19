const winston = require('winston');

const production = process.env.NODE_ENV === 'production';

// Hosts such as Render collect what a service writes to the console and keep their own history;
// the disk is wiped on every deploy, so files would only hide the logs there. Locally, keep files
// as well (rotated, so they cannot grow without bound).
const transports = [
  new winston.transports.Console(production
    ? {}
    : { format: winston.format.combine(winston.format.colorize(), winston.format.simple()) })
];
if (!production) {
  transports.push(
    new winston.transports.File({ filename: 'logs/error.log', level: 'error', maxsize: 5 * 1024 * 1024, maxFiles: 3 }),
    new winston.transports.File({ filename: 'logs/combined.log', maxsize: 5 * 1024 * 1024, maxFiles: 3 })
  );
}

const logger = winston.createLogger({
  level: process.env.NODE_ENV === 'development' ? 'debug' : 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'medimind-api' },
  transports
});

module.exports = logger;
