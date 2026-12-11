const express = require('express');
const User = require('../models/User');
const auth = require('../middleware/auth');
const { isValidCoords, bearing } = require('../utils/geo');

const router = express.Router();

const RADIUS = 500; // meters
const FRESH_MS = 15 * 60 * 1000; // a location older than 15 minutes is ignored

router.use(auth);

// Turn "Visible to others" on or off.
// ON requires coordinates (the app asks for location permission first).
router.put('/visibility', async (req, res) => {
  const { visible, latitude, longitude } = req.body || {};

  if (typeof visible !== 'boolean') {
    return res.status(400).json({ message: 'visible must be true or false' });
  }

  if (visible) {
    if (!isValidCoords(latitude, longitude)) {
      return res.status(400).json({ message: 'Valid latitude and longitude are required' });
    }
    await User.updateOne(
      { _id: req.user._id },
      {
        $set: {
          visible: true,
          location: { type: 'Point', coordinates: [longitude, latitude] },
          locationUpdatedAt: new Date(),
        },
      }
    );
  } else {
    // Hidden means the location is deleted from the database.
    await User.updateOne(
      { _id: req.user._id },
      { $set: { visible: false }, $unset: { location: '', locationUpdatedAt: '' } }
    );
  }

  res.json({ visible });
});

// Refresh your location while visible (the app calls this every so often).
router.post('/location', async (req, res) => {
  const { latitude, longitude } = req.body || {};

  if (!req.user.visible) {
    return res.status(403).json({ message: 'Turn on visibility first' });
  }
  if (!isValidCoords(latitude, longitude)) {
    return res.status(400).json({ message: 'Valid latitude and longitude are required' });
  }

  await User.updateOne(
    { _id: req.user._id },
    {
      $set: {
        location: { type: 'Point', coordinates: [longitude, latitude] },
        locationUpdatedAt: new Date(),
      },
    }
  );

  res.json({ ok: true });
});

// People within 500 m who are visible. Mutual: if you are hidden, you see nobody.
router.get('/nearby', async (req, res) => {
  const me = req.user;

  if (!me.visible || !me.location?.coordinates?.length) {
    return res.json({ visible: false, radius: RADIUS, users: [] });
  }

  const myCoords = me.location.coordinates;

  const found = await User.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: myCoords },
        distanceField: 'distance',
        maxDistance: RADIUS,
        spherical: true,
        query: {
          visible: true,
          _id: { $ne: me._id },
          locationUpdatedAt: { $gte: new Date(Date.now() - FRESH_MS) },
        },
      },
    },
    { $limit: 50 },
    {
      $project: {
        username: 1,
        name: 1,
        avatar: 1,
        vibe: 1,
        distance: 1,
        'location.coordinates': 1,
      },
    },
  ]);

  // Exact coordinates never leave the server: only rounded distance and direction.
  const users = found.map((u) => ({
    id: u._id,
    username: u.username,
    name: u.name,
    avatar: u.avatar,
    vibe: u.vibe,
    distance: Math.max(10, Math.round(u.distance / 10) * 10),
    bearing: bearing(myCoords, u.location.coordinates),
  }));

  res.json({ visible: true, radius: RADIUS, users });
});

module.exports = router;