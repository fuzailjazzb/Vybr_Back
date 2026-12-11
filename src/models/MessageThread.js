// src/models/MessageThread.js
const mongoose = require('mongoose');

const MessageThreadSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    peer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    lastMessage: {
      type: String,
      default: 'Say hi to start chatting!',
      trim: true,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    unreadCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

MessageThreadSchema.index({ owner: 1, peer: 1 }, { unique: true });

module.exports = mongoose.model('MessageThread', MessageThreadSchema);