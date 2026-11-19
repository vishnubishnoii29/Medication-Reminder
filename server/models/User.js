const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Please tell us your name!'],
    maxlength: [80, 'Your name must be at most 80 characters'],
    // The name is printed into emails we send, so keep control characters and links out of it
    set: (v) => (typeof v === 'string'
      ? v.replace(/https?:\/\/\S+/gi, '').replace(/[\p{C}\s]+/gu, ' ').trim()
      : v)
  },
  email: {
    type: String,
    required: [true, 'Please provide your email'],
    unique: true,
    lowercase: true,
    match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address']
  },
  password: {
    type: String,
    required: [true, 'Please provide a password'],
    minlength: 8,
    // bcrypt ignores everything after 72 bytes, so longer passwords would silently weaken
    validate: {
      validator: (value) => Buffer.byteLength(value, 'utf8') <= 72,
      message: 'Password must be at most 72 bytes (about 72 characters).'
    },
    select: false
  },
  role: {
    type: String,
    enum: ['user', 'doctor', 'admin'],
    default: 'user'
  },
  age: {
    type: Number,
    default: 35
  },
  passwordChangedAt: Date,
  // Bumped on logout: a token carries the version it was issued under and is refused once it
  // differs. (An exact counter, unlike a timestamp, cannot reject a token issued in the same
  // second as the logout.)
  tokenVersion: { type: Number, default: 0 },
  // Legacy revocation timestamp; only consulted for tokens issued before versions existed
  tokensInvalidBefore: Date,
  passwordResetToken: { type: String, select: false },
  passwordResetExpires: { type: Date, select: false },
  // Absent on accounts created before verification existed; those count as verified.
  emailVerified: Boolean,
  emailVerificationToken: { type: String, select: false },
  emailVerificationExpires: { type: Date, select: false },
  active: {
    type: Boolean,
    default: true,
    select: false
  },
  settings: {
    notifications: {
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
      sound: { type: Boolean, default: true }
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata'
    },
    theme: {
      type: String,
      enum: ['light', 'dark', 'system'],
      default: 'system'
    }
  }
}, {
  timestamps: true
});

// Never serialise credentials or one-time tokens, even when they were just set on the document
const HIDDEN_FIELDS = ['password', 'tokenVersion', 'active', 'tokensInvalidBefore','passwordResetToken', 'passwordResetExpires', 'emailVerificationToken', 'emailVerificationExpires'];
userSchema.set('toJSON', {
  transform: (doc, ret) => {
    HIDDEN_FIELDS.forEach(field => delete ret[field]);
    return ret;
  }
});

userSchema.pre('save', async function() {
  // Only run this function if password was actually modified
  if (!this.isModified('password')) return;

  // Hash the password with cost of 12
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.pre('save', function() {
  if (!this.isModified('password') || this.isNew) return;

  this.passwordChangedAt = Date.now() - 1000;
});

userSchema.methods.correctPassword = async function(candidatePassword, userPassword) {
  return await bcrypt.compare(candidatePassword, userPassword);
};

userSchema.methods.changedPasswordAfter = function(JWTTimestamp) {
  if (this.passwordChangedAt) {
    const changedTimestamp = parseInt(this.passwordChangedAt.getTime() / 1000, 10);
    return JWTTimestamp < changedTimestamp;
  }
  return false;
};

const User = mongoose.model('User', userSchema);
module.exports = User;
