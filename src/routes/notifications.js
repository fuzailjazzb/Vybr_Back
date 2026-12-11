const express = require('express');
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

router.use(auth);

const ALLOWED_TYPES = ['like', 'comment', 'follow', 'friend_request', 'radar_ping'];

const formatNotification = (n) => ({
  id: n._id,
  type: n.type,
  message: n.message,
  previewImage: n.previewImage || '',
  read: n.read,
  createdAt: n.createdAt,
  actor:
    n.actor && typeof n.actor === 'object'
      ? {
          id: n.actor._id,
          username: n.actor.username,
          name: n.actor.name,
          avatar: n.actor.avatar || '',
          vibe: n.actor.vibe || '',
        }
      : { id: n.actor },
});

// GET /api/notifications — Current user's notifications + unread count
router.get('/', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);

  const [notifications, unreadCount] = await Promise.all([
    Notification.find({ recipient: req.user._id })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('actor', 'username name avatar vibe'),
    Notification.countDocuments({ recipient: req.user._id, read: false }),
  ]);

  res.json({
    unreadCount,
    notifications: notifications.map(formatNotification),
  });
});

// POST /api/notifications — Create a notification (actor is always req.user._id)
router.post('/', async (req, res) => {
  const { recipientId, type, message, previewImage } = req.body || {};

  if (!recipientId || !mongoose.isValidObjectId(recipientId)) {
    return res.status(400).json({ message: 'Valid recipientId is required' });
  }
  if (!ALLOWED_TYPES.includes(type)) {
    return res.status(400).json({ message: 'Invalid notification type' });
  }
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ message: 'Message is required' });
  }
  if (String(recipientId) === String(req.user._id)) {
    return res.status(400).json({ message: 'Cannot notify yourself' });
  }

  const recipientExists = await User.exists({ _id: recipientId });
  if (!recipientExists) {
    return res.status(404).json({ message: 'Recipient not found' });
  }

  const doc = await Notification.create({
    recipient: recipientId,
    actor: req.user._id,
    type,
    message: message.trim().slice(0, 200),
    previewImage: typeof previewImage === 'string' ? previewImage.trim() : '',
  });

  await doc.populate('actor', 'username name avatar vibe');
  res.status(201).json({ notification: formatNotification(doc) });
});

// PATCH /api/notifications/read-all — Mark all current user's notifications as read
router.patch('/read-all', async (req, res) => {
  await Notification.updateMany(
    { recipient: req.user._id, read: false },
    { $set: { read: true } }
  );
  res.json({ ok: true });
});

// PATCH /api/notifications/:id/read — Mark single notification as read
router.patch('/:id/read', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid notification id' });
  }

  const updated = await Notification.findOneAndUpdate(
    { _id: req.params.id, recipient: req.user._id },
    { $set: { read: true } },
    { new: true }
  ).populate('actor', 'username name avatar vibe');

  if (!updated) {
    return res.status(404).json({ message: 'Notification not found' });
  }

  res.json({ notification: formatNotification(updated) });
});

// DELETE /api/notifications/:id — Delete a notification owned by current user
router.delete('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'Invalid notification id' });
  }

  const deleted = await Notification.findOneAndDelete({
    _id: req.params.id,
    recipient: req.user._id,
  });

  if (!deleted) {
    return res.status(404).json({ message: 'Notification not found' });
  }

  res.json({ ok: true });
});

module.exports = router;