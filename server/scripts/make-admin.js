// Usage: node scripts/make-admin.js user@example.com
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

(async () => {
  const email = process.argv[2];
  if (!email) { console.error('Usage: node scripts/make-admin.js <email>'); process.exit(1); }
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/medimind');
  const user = await User.findOneAndUpdate({ email: email.toLowerCase() }, { role: 'admin' }, { returnDocument: 'after' });
  console.log(user ? `${user.email} is now admin` : 'User not found');
  await mongoose.disconnect();
})();
