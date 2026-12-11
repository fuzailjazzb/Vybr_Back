const express = require('express');
const auth = require('../middleware/auth');

const router = express.Router();

const SEED_STORIES = [
  {
    id: 'st-1',
    name: 'Aarav',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=200&auto=format&fit=crop',
    image: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=900&auto=format&fit=crop',
  },
  {
    id: 'st-2',
    name: 'Meera',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop',
    image: 'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=900&auto=format&fit=crop',
  },
  {
    id: 'st-3',
    name: 'Kabir',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=200&auto=format&fit=crop',
    image: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?w=900&auto=format&fit=crop',
  },
];

const SEED_POSTS = [
  {
    id: 'post-1',
    author: 'Aarav Mehta',
    handle: '@aarav.vibe',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=200&auto=format&fit=crop',
    time: '18m ago',
    vibe: 'Night Radar',
    caption: 'Late night synth session near the city lights. Who else is exploring nearby?',
    image: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=900&auto=format&fit=crop',
    likes: 128,
    comments: 14,
  },
  {
    id: 'post-2',
    author: 'Meera Nair',
    handle: '@meera.nights',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop',
    time: '1h ago',
    vibe: 'Neon Lounge',
    caption: 'Good music, glass reflections, and zero rush.',
    image: 'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=900&auto=format&fit=crop',
    likes: 246,
    comments: 29,
  },
];

// GET /api/feed
router.get('/', auth, async (req, res) => {
  res.json({
    stories: SEED_STORIES,
    posts: SEED_POSTS,
  });
});

// POST /api/feed/stories/:id/react
router.post('/stories/:id/react', auth, async (req, res) => {
  const { liked, comment } = req.body || {};
  console.info('[FEED] Story reaction', {
    storyId: req.params.id,
    userId: String(req.user._id),
    liked: Boolean(liked),
    hasComment: Boolean(comment && String(comment).trim()),
    time: new Date().toISOString(),
  });
  res.json({ ok: true });
});

module.exports = router;