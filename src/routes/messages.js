// src/routes/messages.js
const express = require('express');
const MessageThread = require('../models/MessageThread');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

function formatTimeShort(dateVal) {
  if (!dateVal) return 'Now';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return 'Now';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function serializeThread(doc) {
  const peer = doc.peer && typeof doc.peer === 'object' ? doc.peer : {};
  return {
    id: String(peer._id || doc.peer),
    threadId: String(doc._id),
    name: peer.name || peer.username || 'Vybr User',
    username: peer.username || '',
    avatar:
      peer.avatar ||
      `https://i.pravatar.cc/150?u=${encodeURIComponent(String(peer._id || doc._id))}`,
    online: Boolean(peer.visible),
    last: doc.lastMessage || 'Say hi!',
    time: formatTimeShort(doc.lastMessageAt || doc.updatedAt),
    unread: Number(doc.unreadCount) || 0,
  };
}

// GET /api/messages
router.get('/', auth, async (req, res, next) => {
  try {
    const threads = await MessageThread.find({ owner: req.user._id })
      .sort({ lastMessageAt: -1 })
      .populate('peer', 'name username avatar visible vibe');

    res.json({
      threads: threads.map(serializeThread),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/messages/start  -> { peerId } or { username }
router.post('/start', auth, async (req, res, next) => {
  try {
    const { peerId, username } = req.body || {};
    let targetPeer = null;

    if (peerId) {
      targetPeer = await User.findById(peerId).select('name username avatar visible vibe');
    } else if (username) {
      const clean = String(username).replace(/^@/, '').toLowerCase().trim();
      targetPeer = await User.findOne({ username: clean }).select(
        'name username avatar visible vibe'
      );
    }

    if (!targetPeer) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (String(targetPeer._id) === String(req.user._id)) {
      return res.status(400).json({ message: 'Cannot start a chat with yourself' });
    }

    const thread = await MessageThread.findOneAndUpdate(
      { owner: req.user._id, peer: targetPeer._id },
      {
        $setOnInsert: {
          owner: req.user._id,
          peer: targetPeer._id,
          lastMessage: 'Start a conversation',
          lastMessageAt: new Date(),
          unreadCount: 0,
        },
      },
      { new: true, upsert: true }
    ).populate('peer', 'name username avatar visible vibe');

    res.status(201).json({ thread: serializeThread(thread) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/messages/:peerId/read
router.patch('/:peerId/read', auth, async (req, res, next) => {
  try {
    await MessageThread.findOneAndUpdate(
      { owner: req.user._id, peer: req.params.peerId },
      { $set: { unreadCount: 0 } }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/messages/:peerId
router.delete('/:peerId', auth, async (req, res, next) => {
  try {
    await MessageThread.findOneAndDelete({
      owner: req.user._id,
      peer: req.params.peerId,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;