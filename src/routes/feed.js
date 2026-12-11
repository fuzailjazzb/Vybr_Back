const express = require('express');
const Story = require('../models/Story');
const Post = require('../models/Post');
const auth = require('../middleware/auth');

const router = express.Router();

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop';

function serializeStory(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    avatar: doc.avatar || DEFAULT_AVATAR,
    image: doc.image,
    mediaType: doc.mediaType || 'image',
    caption: doc.caption || '',
  };
}

function serializePost(doc) {
  return {
    id: String(doc._id),
    author: doc.author,
    handle: doc.handle,
    avatar: doc.avatar || DEFAULT_AVATAR,
    time: doc.time || 'Just now',
    vibe: doc.vibe || 'Vybr Vibe',
    caption: doc.caption,
    image: doc.image,
    mediaType: doc.mediaType || 'image',
    likes: Number(doc.likes) || 0,
    comments: Number(doc.comments) || 0,
  };
}

// GET /api/feed
router.get('/', auth, async (req, res, next) => {
  try {
    const [storyDocs, postDocs] = await Promise.all([
      Story.find({}).sort({ createdAt: -1 }).limit(30),
      Post.find({}).sort({ createdAt: -1 }).limit(50),
    ]);

    res.json({
      stories: storyDocs.map(serializeStory),
      posts: postDocs.map(serializePost),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/feed/stories
router.post('/stories', auth, async (req, res, next) => {
  try {
    const { image, caption, mediaType } = req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      return res.status(400).json({ message: 'Story media is required' });
    }

    const displayName = req.user.name || req.user.username || 'Vybr User';
    const created = await Story.create({
      author: req.user._id,
      name: displayName,
      avatar: req.user.avatar || DEFAULT_AVATAR,
      image: image.trim(),
      mediaType: mediaType === 'video' ? 'video' : 'image',
      caption: typeof caption === 'string' ? caption.trim() : '',
    });

    console.info('[FEED] Story created', {
      id: String(created._id),
      userId: String(req.user._id),
      mediaType: created.mediaType,
      time: new Date().toISOString(),
    });

    res.status(201).json({ story: serializeStory(created) });
  } catch (err) {
    next(err);
  }
});

// POST /api/feed/posts
router.post('/posts', auth, async (req, res, next) => {
  try {
    const { image, caption, vibe, mediaType } = req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      return res.status(400).json({ message: 'Post media is required' });
    }
    if (typeof caption !== 'string' || !caption.trim()) {
      return res.status(400).json({ message: 'Post caption is required' });
    }

    const authorName = req.user.name || req.user.username || 'Vybr User';
    const handle = req.user.username
      ? `@${String(req.user.username).replace(/^@/, '')}`
      : '@vybr.user';

    const created = await Post.create({
      authorId: req.user._id,
      author: authorName,
      handle,
      avatar: req.user.avatar || DEFAULT_AVATAR,
      time: 'Just now',
      vibe: typeof vibe === 'string' && vibe.trim() ? vibe.trim() : 'Vybr Moment',
      caption: caption.trim(),
      image: image.trim(),
      mediaType: mediaType === 'video' ? 'video' : 'image',
      likes: 0,
      comments: 0,
    });

    console.info('[FEED] Post created', {
      id: String(created._id),
      userId: String(req.user._id),
      mediaType: created.mediaType,
      time: new Date().toISOString(),
    });

    res.status(201).json({ post: serializePost(created) });
  } catch (err) {
    next(err);
  }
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

// POST /api/feed/posts/:id/like
router.post('/posts/:id/like', auth, async (req, res, next) => {
    try {
      const { liked } = req.body || {};
      const incVal = liked ? 1 : -1;
  
      const updated = await Post.findByIdAndUpdate(
        req.params.id,
        { $inc: { likes: incVal } },
        { new: true }
      );
  
      if (!updated) {
        return res.json({ ok: true, likes: Math.max(0, Number(req.body?.likes) || 0) });
      }
  
      const safeLikes = Math.max(0, Number(updated.likes) || 0);
      if (updated.likes !== safeLikes) {
        updated.likes = safeLikes;
        await updated.save();
      }
  
      res.json({ ok: true, likes: safeLikes });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/feed/posts/:id/comments
router.get('/posts/:id/comments', auth, async (req, res, next) => {
    try {
      const doc = await Post.findById(req.params.id).lean();
      if (!doc) {
        return res.json({ comments: [] });
      }
      res.json({ comments: Array.isArray(doc.postComments) ? doc.postComments : [] });
    } catch (err) {
      next(err);
    }
  });
  
  // POST /api/feed/posts/:id/comments
  router.post('/posts/:id/comments', auth, async (req, res, next) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) {
        return res.status(400).json({ message: 'Comment text is required' });
      }
  
      const commentItem = {
        id: `cmt-${Date.now()}`,
        author: req.user.name || req.user.username || 'Vybr User',
        handle: req.user.username ? `@${req.user.username}` : '@vybr.user',
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
  
      const updated = await Post.findByIdAndUpdate(
        req.params.id,
        {
          $push: { postComments: commentItem },
          $inc: { comments: 1 },
        },
        { new: true }
      );
  
      res.status(201).json({
        comment: commentItem,
        commentsCount: updated ? Number(updated.comments) : undefined,
      });
    } catch (err) {
      next(err);
    }
  });

module.exports = router;