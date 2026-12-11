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
  const cleanUsername = typeof username === 'string' ? username.toLowerCase().trim() : '';
  const cleanEmail = typeof email === 'string' ? email.toLowerCase().trim() : '';

  if ([username, name, email, password].some((v) => typeof v !== 'string' || !v.trim())) {
    console.warn('[AUTH] Register validation failed: missing fields', {
      username: cleanUsername || '(empty)',
      email: cleanEmail || '(empty)',
    });
    return res.status(400).json({ message: 'Username, name, email and password are required' });
  }
  if (password.length < 8) {
    console.warn('[AUTH] Register validation failed: short password', {
      username: cleanUsername,
      email: cleanEmail,
    });
    return res.status(400).json({ message: 'Password must be at least 8 characters' });
  }

  const exists = await User.findOne({
    $or: [{ username: cleanUsername }, { email: cleanEmail }],
  });
  if (exists) {
    console.warn('[AUTH] Register conflict: duplicate user', {
      username: cleanUsername,
      email: cleanEmail,
    });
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

    console.info('[AUTH] New user registered', {
      id: String(user._id),
      username: user.username,
      name: user.name,
      email: user.email,
      time: new Date().toISOString(),
    });

    res.status(201).json({ token: signToken(user._id), user: publicUser(user) });
  } catch (err) {
    if (err.name === 'ValidationError') {
      console.warn('[AUTH] Register validation error:', Object.values(err.errors)[0].message);
      return res.status(400).json({ message: Object.values(err.errors)[0].message });
    }
    if (err.code === 11000) {
      console.warn('[AUTH] Register duplicate key:', { username: cleanUsername, email: cleanEmail });
      return res.status(409).json({ message: 'Username or email is already in use' });
    }
    throw err;
  }
});

router.post('/login', async (req, res) => {
  const { identifier, password } = req.body || {};

  if (
    typeof identifier !== 'string' ||
    typeof password !== 'string' ||
    !identifier.trim() ||
    !password.trim()
  ) {
    console.warn('[AUTH] Login failed: missing identifier or password');
    return res.status(400).json({ message: 'Identifier and password are required' });
  }

  const id = identifier.toLowerCase().trim();
  const user = await User.findOne({
    $or: [{ email: id }, { username: id }],
  }).select('+passwordHash');

  const ok = user && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) {
    console.warn('[AUTH] Login failed: invalid credentials', {
      identifier: id,
      userFound: Boolean(user),
      time: new Date().toISOString(),
    });
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  console.info('[AUTH] User logged in', {
    id: String(user._id),
    username: user.username,
    name: user.name,
    email: user.email,
    visible: Boolean(user.visible),
    time: new Date().toISOString(),
  });

  res.json({ token: signToken(user._id), user: publicUser(user) });
});

router.get('/me', auth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

module.exports = router;