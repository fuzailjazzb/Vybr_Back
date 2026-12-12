const express = require('express');
const mongoose = require('mongoose');
const Story = require('../models/Story');
const Post = require('../models/Post');
const auth = require('../middleware/auth');

const router = express.Router();

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop';

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function getMediaPreviewMeta(media) {
  if (typeof media !== 'string' || !media.trim()) {
    return { kind: 'none', length: 0 };
  }
  if (media.startsWith('data:')) {
    return { kind: 'base64', length: media.length };
  }
  return { kind: 'uri', length: media.length };
}

function serializeStory(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    avatar: doc.avatar || DEFAULT_AVATAR,
    image: doc.image,
    mediaType: doc.mediaType === 'video' ? 'video' : 'image',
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
    caption: doc.caption || '',
    image: doc.image,
    mediaType: doc.mediaType === 'video' ? 'video' : 'image',
    likes: Math.max(0, Number(doc.likes) || 0),
    comments: Math.max(0, Number(doc.comments) || 0),
  };
}

// GET /api/feed
router.get('/', auth, async (req, res, next) => {
  try {
    const [storyDocs, postDocs] = await Promise.all([
      Story.find({}).sort({ createdAt: -1 }).limit(30),
      Post.find({}).sort({ createdAt: -1 }).limit(50),
    ]);

    console.info('[FEED] Fetched feed', {
      userId: String(req.user._id),
      storiesCount: storyDocs.length,
      postsCount: postDocs.length,
      time: new Date().toISOString(),
    });

    res.json({
      stories: storyDocs.map(serializeStory),
      posts: postDocs.map(serializePost),
    });
  } catch (err) {
    console.error('[FEED] GET / error', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/stories
router.post('/stories', auth, async (req, res, next) => {
  try {
    const { image, caption, mediaType } = req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      console.warn('[FEED] POST /stories missing media', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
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
      mediaMeta: getMediaPreviewMeta(created.image),
      time: new Date().toISOString(),
    });

    res.status(201).json({ story: serializeStory(created) });
  } catch (err) {
    console.error('[FEED] POST /stories error', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/posts
router.post('/posts', auth, async (req, res, next) => {
  try {
    const { image, caption, vibe, mediaType } = req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      console.warn('[FEED] POST /posts missing media', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.status(400).json({ message: 'Post media is required' });
    }

    const cleanCaption =
      typeof caption === 'string' && caption.trim()
        ? caption.trim()
        : 'Shared from Vybr';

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
      caption: cleanCaption,
      image: image.trim(),
      mediaType: mediaType === 'video' ? 'video' : 'image',
      likes: 0,
      comments: 0,
    });

    console.info('[FEED] Post created', {
      id: String(created._id),
      userId: String(req.user._id),
      mediaType: created.mediaType,
      mediaMeta: getMediaPreviewMeta(created.image),
      time: new Date().toISOString(),
    });

    res.status(201).json({ post: serializePost(created) });
  } catch (err) {
    console.error('[FEED] POST /posts error', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/stories/:id/react
router.post('/stories/:id/react', auth, async (req, res, next) => {
  try {
    const { liked, comment } = req.body || {};
    const hasComment = Boolean(comment && String(comment).trim());

    console.info('[FEED] Story reaction', {
      storyId: req.params.id,
      userId: String(req.user._id),
      liked: Boolean(liked),
      hasComment,
      time: new Date().toISOString(),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[FEED] POST /stories/:id/react error', {
      storyId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/posts/:id/like
router.post('/posts/:id/like', auth, async (req, res, next) => {
  try {
    const { liked, likes } = req.body || {};
    const fallbackLikes = Math.max(0, Number(likes) || 0);

    if (!isValidObjectId(req.params.id)) {
      console.info('[FEED] Post like on non-ObjectId item', {
        postId: req.params.id,
        userId: String(req.user._id),
        liked: Boolean(liked),
        likes: fallbackLikes,
        time: new Date().toISOString(),
      });
      return res.json({ ok: true, likes: fallbackLikes });
    }

    const incVal = liked ? 1 : -1;
    const updated = await Post.findByIdAndUpdate(
      req.params.id,
      { $inc: { likes: incVal } },
      { new: true }
    );

    if (!updated) {
      console.warn('[FEED] Post like target not found', {
        postId: req.params.id,
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.json({ ok: true, likes: fallbackLikes });
    }

    const safeLikes = Math.max(0, Number(updated.likes) || 0);
    if (updated.likes !== safeLikes) {
      updated.likes = safeLikes;
      await updated.save();
    }

    console.info('[FEED] Post like updated', {
      postId: String(updated._id),
      userId: String(req.user._id),
      liked: Boolean(liked),
      likes: safeLikes,
      time: new Date().toISOString(),
    });

    res.json({ ok: true, likes: safeLikes });
  } catch (err) {
    console.error('[FEED] POST /posts/:id/like error', {
      postId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// GET /api/feed/posts/:id/comments
router.get('/posts/:id/comments', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      console.info('[FEED] GET comments for non-ObjectId post', {
        postId: req.params.id,
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.json({ comments: [] });
    }

    const doc = await Post.findById(req.params.id).lean();
    if (!doc) {
      return res.json({ comments: [] });
    }

    const comments = Array.isArray(doc.postComments) ? doc.postComments : [];
    console.info('[FEED] Fetched post comments', {
      postId: String(doc._id),
      userId: String(req.user._id),
      count: comments.length,
      time: new Date().toISOString(),
    });

    res.json({ comments });
  } catch (err) {
    console.error('[FEED] GET /posts/:id/comments error', {
      postId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/posts/:id/comments
router.post('/posts/:id/comments', auth, async (req, res, next) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      console.warn('[FEED] POST comment empty text', {
        postId: req.params.id,
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.status(400).json({ message: 'Comment text is required' });
    }

    const commentItem = {
      id: `cmt-${Date.now()}`,
      author: req.user.name || req.user.username || 'Vybr User',
      handle: req.user.username ? `@${req.user.username}` : '@vybr.user',
      text,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    if (!isValidObjectId(req.params.id)) {
      console.info('[FEED] Comment added on non-ObjectId post', {
        postId: req.params.id,
        userId: String(req.user._id),
        commentId: commentItem.id,
        time: new Date().toISOString(),
      });
      return res.status(201).json({ comment: commentItem });
    }

    const updated = await Post.findByIdAndUpdate(
      req.params.id,
      {
        $push: { postComments: commentItem },
        $inc: { comments: 1 },
      },
      { new: true }
    );

    console.info('[FEED] Comment persisted to post', {
      postId: req.params.id,
      userId: String(req.user._id),
      commentId: commentItem.id,
      commentsCount: updated ? Number(updated.comments) : undefined,
      time: new Date().toISOString(),
    });

    res.status(201).json({
      comment: commentItem,
      commentsCount: updated ? Number(updated.comments) : undefined,
    });
  } catch (err) {
    console.error('[FEED] POST /posts/:id/comments error', {
      postId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

module.exports = router;