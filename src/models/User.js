const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
      match: /^[a-z0-9_.]+$/,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
      index: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },

    // Profile & Visibility
    avatar: { type: String, default: '' },
    bio: { type: String, default: '', maxlength: 160 },
    vibe: { type: String, default: '', maxlength: 60 },
    isPrivate: { type: Boolean, default: false },

    // Social Graph, Friends & Blocking
    friends: [{ type: ObjectId, ref: 'User', default: [] }],
    friendRequestsSent: [{ type: ObjectId, ref: 'User', default: [] }],
    friendRequestsReceived: [{ type: ObjectId, ref: 'User', default: [] }],
    followers: [{ type: ObjectId, ref: 'User', default: [] }],
    following: [{ type: ObjectId, ref: 'User', default: [] }],
    blockedUsers: [{ type: ObjectId, ref: 'User', default: [] }],
    savedPosts: [{ type: ObjectId, ref: 'Post', default: [] }],

    // Radar: location exists only while the user has "Visible to others" ON.
    visible: { type: Boolean, default: false },
    radarRadiusMeters: { type: Number, default: 500, min: 50, max: 50000 },
    location: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        default: undefined,
      },
    },
    locationUpdatedAt: { type: Date },

    // Account Status, Activity & Future Extensibility
    role: {
      type: String,
      enum: ['user', 'creator', 'moderator', 'admin'],
      default: 'user',
    },
    isActive: { type: Boolean, default: true },
    isVerified: { type: Boolean, default: false },
    lastSeenAt: { type: Date, default: Date.now },
    pushTokens: [{ type: String, trim: true }],
    preferences: {
      notificationsEnabled: { type: Boolean, default: true },
      showActivityStatus: { type: Boolean, default: true },
    },
  },
  {
    timestamps: true,
    strict: false, // Allows extra non-breaking metadata fields if needed by future features
  }
);

userSchema.index({ location: '2dsphere' });
userSchema.index({ friends: 1 });
userSchema.index({ blockedUsers: 1 });

// Keep GeoJSON Point valid: remove location when hidden or coordinates incomplete
userSchema.pre('validate', function sanitizeGeoLocation(next) {
  const coords = this.location?.coordinates;
  const hasValidCoords =
    Array.isArray(coords) &&
    coords.length === 2 &&
    typeof coords[0] === 'number' &&
    typeof coords[1] === 'number' &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]);

  if (!this.visible || !hasValidCoords) {
    this.location = undefined;
  } else if (!this.location?.type) {
    this.location.type = 'Point';
  }

  next();
});

module.exports = mongoose.model('User', userSchema);