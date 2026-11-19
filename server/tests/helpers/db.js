process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-at-least-16-chars';

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../../models/User');

let mongod;
let counter = 0;

exports.connect = async () => {
  mongod = await MongoMemoryServer.create();
  // mongodb driver 7.8+ loads Node's `os` with a dynamic import(), which Jest's sandbox rejects;
  // the driver then sends an empty handshake and the server refuses it ("Missing required
  // sub-document 'driver'"). Handing it `os` directly avoids the import.
  await mongoose.connect(mongod.getUri(), { runtimeAdapters: { os: require('os') } });
};

exports.clear = async () => {
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map(c => c.deleteMany({})));
};

exports.disconnect = async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
};

// Creates a user and a ready-to-use bearer token.
exports.makeUser = async (overrides = {}) => {
  counter += 1;
  const user = await User.create({
    name: `Test User ${counter}`,
    email: `user${counter}-${Date.now()}@example.com`,
    password: 'password123',
    ...overrides
  });
  const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
  return { user, token };
};
