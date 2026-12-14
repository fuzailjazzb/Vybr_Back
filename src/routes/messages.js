const express = require('express');
const mongoose = require('mongoose');
const MessageThread = require('../models/MessageThread');
const ChatMessage = require('../models/ChatMessage');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop';

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function resolveUserAvatar(avatarVal) {
  const cleaned = typeof avatarVal === 'string' ? avatarVal.trim() : '';
  return cleaned || DEFAULT_AVATAR;
}

function formatTimeShort(dateVal) {
  if (!dateVal) return 'Now';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return 'Now';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatClock(d) {
  const dt = new Date(d || Date.now());
  if (Number.isNaN(dt.getTime())) return 'Now';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function serializeThread(doc) {
  const peer = doc.peer && typeof doc.peer === 'object' ? doc.peer : {};
  const peerIdStr = String(peer._id || doc.peer || '');
  const lastAt = doc.lastMessageAt || doc.updatedAt || new Date().toISOString();
  return {
    id: peerIdStr,
    threadId: String(doc._id),
    name: peer.name || peer.username || 'Vybr User',
    username: peer.username || '',
    avatar: resolveUserAvatar(peer.avatar),
    online: Boolean(peer.visible),
    last: doc.lastMessage || 'Say hi!',
    time: formatTimeShort(lastAt),
    lastMessageAt: new Date(lastAt).toISOString(),
    unread: Math.max(0, Number(doc.unreadCount) || 0),
  };
}

// GET /api/messages
router.get('/', auth, async (req, res, next) => {
  try {
    const threads = await MessageThread.find({ owner: req.user._id })
      .sort({ lastMessageAt: -1, updatedAt: -1 })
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
      if (!isValidObjectId(String(peerId))) {
        return res.status(400).json({ message: 'Invalid peerId' });
      }
      targetPeer = await User.findById(peerId).select(
        'name username avatar visible vibe'
      );
    } else if (username) {
      const clean = String(username).replace(/^@/, '').toLowerCase().trim();
      if (!clean) {
        return res.status(400).json({ message: 'Username is required' });
      }
      targetPeer = await User.findOne({ username: clean }).select(
        'name username avatar visible vibe'
      );
    } else {
      return res
        .status(400)
        .json({ message: 'peerId or username is required' });
    }

    if (!targetPeer) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (String(targetPeer._id) === String(req.user._id)) {
      return res
        .status(400)
        .json({ message: 'Cannot start a chat with yourself' });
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

    console.info('[MSG] Thread started', {
      owner: String(req.user._id),
      peer: String(targetPeer._id),
    });

    res.status(201).json({ thread: serializeThread(thread) });
  } catch (err) {
    next(err);
  }
});

// GET /api/messages/:peerId
router.get('/:peerId', auth, async (req, res, next) => {
  try {
    const me = req.user._id;
    const peer = req.params.peerId;

    if (!isValidObjectId(peer)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }

    const [peerUser, docs] = await Promise.all([
      User.findById(peer).select('name username avatar visible').lean(),
      ChatMessage.find({
        $or: [
          { sender: me, recipient: peer },
          { sender: peer, recipient: me },
        ],
      })
        .sort({ createdAt: 1 })
        .limit(100)
        .lean(),
    ]);

    const messages = docs.map((m) => ({
      id: String(m._id),
      from: String(m.sender) === String(me) ? 'me' : 'them',
      text: m.text,
      time: formatClock(m.createdAt),
      createdAt: new Date(m.createdAt).toISOString(),
    }));

    res.json({
      messages,
      peer: peerUser
        ? {
            id: String(peerUser._id),
            name: peerUser.name || peerUser.username || 'Vybr User',
            username: peerUser.username || '',
            avatar: resolveUserAvatar(peerUser.avatar),
            online: Boolean(peerUser.visible),
          }
        : undefined,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/messages/:peerId  -> { text }
router.post('/:peerId', auth, async (req, res, next) => {
  try {
    const me = req.user._id;
    const peer = req.params.peerId;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!isValidObjectId(peer)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }
    if (!text) {
      return res.status(400).json({ message: 'Message text is required' });
    }
    if (String(me) === String(peer)) {
      return res
        .status(400)
        .json({ message: 'Cannot send message to yourself' });
    }

    const recipientExists = await User.exists({ _id: peer });
    if (!recipientExists) {
      return res.status(404).json({ message: 'Recipient not found' });
    }

    const created = await ChatMessage.create({
      sender: me,
      recipient: peer,
      text,
    });

    const msgTimestamp = created.createdAt || new Date();

    await Promise.all([
      MessageThread.findOneAndUpdate(
        { owner: me, peer },
        {
          $set: {
            lastMessage: text,
            lastMessageAt: msgTimestamp,
            unreadCount: 0,
          },
        },
        { upsert: true }
      ),
      MessageThread.findOneAndUpdate(
        { owner: peer, peer: me },
        {
          $set: {
            lastMessage: text,
            lastMessageAt: msgTimestamp,
          },
          $inc: { unreadCount: 1 },
        },
        { upsert: true }
      ),
    ]);

    console.info('[MSG] Message sent', {
      id: String(created._id),
      sender: String(me),
      recipient: String(peer),
      time: new Date(msgTimestamp).toISOString(),
    });

    res.status(201).json({
      message: {
        id: String(created._id),
        from: 'me',
        text: created.text,
        time: formatClock(msgTimestamp),
        createdAt: new Date(msgTimestamp).toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/messages/:peerId/read
router.patch('/:peerId/read', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.peerId)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }

    await MessageThread.findOneAndUpdate(
      { owner: req.user._id, peer: req.params.peerId },
      { $set: { unreadCount: 0 } }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/messages/message/:messageId
router.delete('/message/:messageId', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ message: 'Invalid messageId' });
    }

    const deleted = await ChatMessage.findOneAndDelete({
      _id: req.params.messageId,
      sender: req.user._id,
    });
    if (!deleted) {
      return res.status(404).json({ message: 'Message not found' });
    }

    const latestRemaining = await ChatMessage.findOne({
      $or: [
        { sender: deleted.sender, recipient: deleted.recipient },
        { sender: deleted.recipient, recipient: deleted.sender },
      ],
    })
      .sort({ createdAt: -1 })
      .lean();

    const nextLastMessage = latestRemaining
      ? latestRemaining.text
      : 'Message deleted';
    const nextLastAt = latestRemaining
      ? latestRemaining.createdAt
      : new Date();

    await Promise.all([
      MessageThread.findOneAndUpdate(
        { owner: deleted.sender, peer: deleted.recipient },
        { $set: { lastMessage: nextLastMessage, lastMessageAt: nextLastAt } }
      ),
      MessageThread.findOneAndUpdate(
        { owner: deleted.recipient, peer: deleted.sender },
        { $set: { lastMessage: nextLastMessage, lastMessageAt: nextLastAt } }
      ),
    ]);

    res.json({ ok: true, id: String(deleted._id) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/messages/:peerId
router.delete('/:peerId', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.peerId)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }

    await MessageThread.findOneAndDelete({
      owner: req.user._id,
      peer: req.params.peerId,
    });

    if (String(req.query?.deleteMessages) === 'true') {
      await ChatMessage.deleteMany({
        $or: [
          { sender: req.user._id, recipient: req.params.peerId },
          { sender: req.params.peerId, recipient: req.user._id },
        ],
      });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;