const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });

const publicUser = (u) => ({
  id: u._id,
  username: u.username,
  name: u.name,
  email: u.email,
  avatar: u.avatar,
  bio: u.bio,
  vibe: u.vibe,
  visible: u.visible,
});

router.post('/register', async (req, res) => {
  const { username, name, email, password } = req.body || {};

  if ([username, name, email, password].some((v) => typeof v !== 'string' || !v.trim())) {
    return res.status(400).json({ message: 'Username, name, email and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters' });
  }

  const cleanUsername = username.toLowerCase().trim();
  const cleanEmail = email.toLowerCase().trim();

  const exists = await User.findOne({
    $or: [{ username: cleanUsername }, { email: cleanEmail }],
  });
  if (exists) {
    return res.status(409).json({ message: 'Username or email is already in use' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({
      username: cleanUsername,
      name: name.trim(),
      email: cleanEmail,
      passwordHash,
    });
    res.status(201).json({ token: signToken(user._id), user: publicUser(user) });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ message: Object.values(err.errors)[0].message });
    }
    if (err.code === 11000) {
      return res.status(409).json({ message: 'Username or email is already in use' });
    }
    throw err;
  }
});

router.post('/login', async (req, res) => {
  const { identifier, password } = req.body || {};

  if (typeof identifier !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ message: 'Identifier and password are required' });
  }

  const id = identifier.toLowerCase().trim();
  const user = await User.findOne({
    $or: [{ email: id }, { username: id }],
  }).select('+passwordHash');

  const ok = user && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  res.json({ token: signToken(user._id), user: publicUser(user) });
});

router.get('/me', auth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

module.exports = router;