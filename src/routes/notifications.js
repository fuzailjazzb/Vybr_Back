const express = require('express');
const Notification = require('../models/Notification');
const auth = require('../middleware/auth');

const router = express.Router();

function serializeNotification(doc) {
  const actorObj =
    doc.actor && typeof doc.actor === 'object'
      ? {
          id: String(doc.actor._id),
          username: doc.actor.username,
          name: doc.actor.name,
          avatar: doc.actor.avatar,
          vibe: doc.actor.vibe,
        }
      : { id: String(doc.actor) };

  return {
    id: String(doc._id),
    type: doc.type,
    message: doc.message,
    previewImage: doc.previewImage || undefined,
    requestStatus: doc.requestStatus || 'none',
    read: Boolean(doc.read),
    createdAt: doc.createdAt,
    actor: actorObj,
  };
}

// GET /api/notifications
router.get('/', auth, async (req, res, next) => {
  try {
    const docs = await Notification.find({ recipient: req.user._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('actor', 'username name avatar vibe');

    const unreadCount = docs.filter((d) => !d.read).length;

    res.json({
      unreadCount,
      notifications: docs.map(serializeNotification),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications (e.g. friend request or radar ping from another screen)
router.post('/', auth, async (req, res, next) => {
  try {
    const { recipientId, type, message, previewImage } = req.body || {};
    if (!recipientId || !type || !message) {
      return res.status(400).json({ message: 'recipientId, type and message are required' });
    }

    const doc = await Notification.create({
      recipient: recipientId,
      actor: req.user._id,
      type,
      message: String(message).trim(),
      previewImage: previewImage || '',
      requestStatus: type === 'friend_request' ? 'pending' : 'none',
      read: false,
    });

    await doc.populate('actor', 'username name avatar vibe');

    console.info('[NOTIF] Created notification', {
      id: String(doc._id),
      type: doc.type,
      actor: String(req.user._id),
      recipient: String(recipientId),
    });

    res.status(201).json({ notification: serializeNotification(doc) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', auth, async (req, res, next) => {
  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { $set: { read: true } },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ message: 'Notification not found' });
    }
    res.json({ ok: true, id: String(updated._id) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/:id/request-action
router.patch('/:id/request-action', auth, async (req, res, next) => {
  try {
    const { action } = req.body || {};
    if (!['accept', 'decline'].includes(action)) {
      return res.status(400).json({ message: 'Action must be accept or decline' });
    }

    const nextStatus = action === 'accept' ? 'accepted' : 'declined';
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { $set: { read: true, requestStatus: nextStatus } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    res.json({ ok: true, requestStatus: nextStatus });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/read-all
router.patch('/read-all', auth, async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipient: req.user._id, read: false },
      { $set: { read: true } }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/notifications/:id
router.delete('/:id', auth, async (req, res, next) => {
  try {
    const deleted = await Notification.findOneAndDelete({
      _id: req.params.id,
      recipient: req.user._id,
    });
    if (!deleted) {
      return res.status(404).json({ message: 'Notification not found' });
    }
    res.json({ ok: true, id: String(deleted._id) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;