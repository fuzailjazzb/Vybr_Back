const express = require('express');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

const MAX_RADIUS_METERS = 500;

function haversineMeters(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearingDeg(from, to) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);
  const dLon = toRad(to.longitude - from.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// PUT /api/radar/visibility
router.put('/visibility', auth, async (req, res, next) => {
  try {
    const { visible, latitude, longitude } = req.body || {};
    const isVisible = Boolean(visible);

    const update = { visible: isVisible };
    if (
      isVisible &&
      typeof latitude === 'number' &&
      typeof longitude === 'number'
    ) {
      update.location = {
        type: 'Point',
        coordinates: [longitude, latitude],
      };
      update.lastSeenAt = new Date();
    }

    const updated = await User.findByIdAndUpdate(req.user._id, { $set: update }, { new: true });

    console.info('[RADAR] Visibility updated', {
      userId: String(req.user._id),
      visible: isVisible,
      time: new Date().toISOString(),
    });

    res.json({ ok: true, visible: Boolean(updated?.visible) });
  } catch (err) {
    next(err);
  }
});

// POST /api/radar/location
router.post('/location', auth, async (req, res, next) => {
  try {
    const { latitude, longitude } = req.body || {};
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
      return res.status(400).json({ message: 'Valid latitude and longitude required' });
    }

    await User.findByIdAndUpdate(req.user._id, {
      $set: {
        location: { type: 'Point', coordinates: [longitude, latitude] },
        lastSeenAt: new Date(),
      },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/radar/nearby
router.get('/nearby', auth, async (req, res, next) => {
  try {
    const me = await User.findById(req.user._id).lean();
    if (!me || !me.visible || !Array.isArray(me.location?.coordinates)) {
      return res.json({ visible: false, radius: MAX_RADIUS_METERS, users: [] });
    }

    const myCoords = {
      latitude: me.location.coordinates[1],
      longitude: me.location.coordinates[0],
    };

    const candidates = await User.find({
      _id: { $ne: me._id },
      visible: true,
      'location.coordinates.0': { $exists: true },
      'location.coordinates.1': { $exists: true },
    })
      .select('username name avatar vibe location')
      .lean();

    const users = candidates
      .map((u) => {
        const theirCoords = {
          latitude: u.location.coordinates[1],
          longitude: u.location.coordinates[0],
        };
        const dist = Math.round(haversineMeters(myCoords, theirCoords));
        return {
          id: String(u._id),
          username: u.username,
          name: u.name || u.username,
          avatar: u.avatar,
          vibe: u.vibe || 'Exploring nearby',
          mutual: 0,
          distance: dist,
          bearing: Math.round(bearingDeg(myCoords, theirCoords)),
          visible: true,
        };
      })
      .filter((u) => u.distance <= MAX_RADIUS_METERS);

    res.json({ visible: true, radius: MAX_RADIUS_METERS, users });
  } catch (err) {
    next(err);
  }
});

module.exports = router;