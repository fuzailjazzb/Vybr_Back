const express = require('express');
const mongoose = require('mongoose');
const Story = require('../models/Story');
const Post = require('../models/Post');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop';

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function detectMediaType(mediaType, mediaUri = '') {
  if (mediaType === 'video' || mediaType === 'image') {
    return mediaType;
  }
  const lower = String(mediaUri).toLowerCase();
  if (
    lower.startsWith('data:video/') ||
    /\.(mp4|mov|m4v|webm|3gp)(\?|$)/i.test(lower)
  ) {
    return 'video';
  }
  return 'image';
}

function getMediaPreviewMeta(media) {
  if (typeof media !== 'string' || !media.trim()) {
    return { kind: 'none', scheme: 'none', length: 0 };
  }
  const trimmed = media.trim();
  if (trimmed.startsWith('data:')) {
    const mimeEnd = trimmed.indexOf(';');
    const mime = mimeEnd > 5 ? trimmed.slice(5, mimeEnd) : 'data';
    return { kind: 'base64', scheme: mime, length: trimmed.length };
  }
  const colonIdx = trimmed.indexOf(':');
  const scheme = colonIdx > 0 ? trimmed.slice(0, colonIdx) : 'unknown';
  return { kind: 'uri', scheme, length: trimmed.length };
}

function formatRelativeTime(createdAt) {
  if (!createdAt) return '';
  const ts = new Date(createdAt).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

async function resolveRealUser(reqUser) {
  const dbUser = await User.findById(reqUser._id)
    .select('name username avatar')
    .lean();

  const displayName =
    (dbUser && (dbUser.name || dbUser.username)) ||
    reqUser.name ||
    reqUser.username ||
    '';

  const rawUsername = (dbUser && dbUser.username) || reqUser.username || '';
  const handle = rawUsername
    ? `@${String(rawUsername).replace(/^@/, '')}`
    : displayName
    ? `@${String(displayName).toLowerCase().replace(/\s+/g, '.')}`
    : '';

  const avatar =
    (dbUser && dbUser.avatar) || reqUser.avatar || DEFAULT_AVATAR;

  return { displayName, handle, avatar };
}

function serializeStory(doc, userMap = {}) {
  const liveUser = doc.author ? userMap[String(doc.author)] : null;
  const resolvedName =
    (liveUser && (liveUser.name || liveUser.username)) || doc.name || '';
  const resolvedAvatar =
    (liveUser && liveUser.avatar) || doc.avatar || DEFAULT_AVATAR;
  const resolvedType = detectMediaType(doc.mediaType, doc.image);

  return {
    id: String(doc._id),
    name: resolvedName,
    avatar: resolvedAvatar,
    image: doc.image,
    mediaType: resolvedType,
    width: doc.width,
    height: doc.height,
    caption: doc.caption || '',
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
  };
}

function serializePost(doc, currentUserId, userMap = {}, savedSet = new Set()) {
  const postId = String(doc._id);
  const liveUser = doc.authorId ? userMap[String(doc.authorId)] : null;
  const resolvedAuthor =
    (liveUser && (liveUser.name || liveUser.username)) || doc.author || '';
  const resolvedHandle =
    liveUser && liveUser.username
      ? `@${String(liveUser.username).replace(/^@/, '')}`
      : doc.handle || '';
  const resolvedAvatar =
    (liveUser && liveUser.avatar) || doc.avatar || DEFAULT_AVATAR;
  const resolvedType = detectMediaType(doc.mediaType, doc.image);

  return {
    id: postId,
    authorId: doc.authorId ? String(doc.authorId) : undefined,
    author: resolvedAuthor,
    name: resolvedAuthor,
    handle: resolvedHandle,
    avatar: resolvedAvatar,
    time: formatRelativeTime(doc.createdAt),
    vibe: doc.vibe || 'Vybr Vibe',
    caption: doc.caption || '',
    image: doc.image,
    mediaType: resolvedType,
    width: doc.width,
    height: doc.height,
    orientation: doc.orientation || 'vertical',
    isMine: currentUserId
      ? String(doc.authorId) === String(currentUserId)
      : false,
    isSaved: savedSet.has(postId),
    createdAt: doc.createdAt,
    likes: Math.max(0, Number(doc.likes) || 0),
    comments: Math.max(0, Number(doc.comments) || 0),
  };
}

// GET /api/feed
router.get('/', auth, async (req, res, next) => {
  try {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const targetUserId = isValidObjectId(req.query?.targetUserId)
      ? req.query.targetUserId
      : String(req.user._id);

    const [storyDocs, postDocs, currentUserDoc, targetUserDoc] =
      await Promise.all([
        Story.find({
          $or: [
            { expiresAt: { $gt: new Date() } },
            {
              expiresAt: { $exists: false },
              createdAt: { $gt: twentyFourHoursAgo },
            },
          ],
        })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
        Post.find({}).sort({ createdAt: -1 }).limit(50).lean(),
        User.findById(req.user._id)
          .select('following savedPosts')
          .lean(),
        User.findById(targetUserId)
          .select(
            'name username avatar bio vibe isPrivate followers following'
          )
          .lean(),
      ]);

    const userIds = new Set();
    storyDocs.forEach((s) => {
      if (s.author) userIds.add(String(s.author));
    });
    postDocs.forEach((p) => {
      if (p.authorId) userIds.add(String(p.authorId));
    });

    const users =
      userIds.size > 0
        ? await User.find({ _id: { $in: Array.from(userIds) } })
            .select('name username avatar')
            .lean()
        : [];

    const userMap = {};
    users.forEach((u) => {
      userMap[String(u._id)] = u;
    });

    const savedSet = new Set(
      Array.isArray(currentUserDoc?.savedPosts)
        ? currentUserDoc.savedPosts.map(String)
        : []
    );

    const serializedPosts = postDocs.map((p) =>
      serializePost(p, req.user._id, userMap, savedSet)
    );
    const videoPostIds = serializedPosts
      .filter((p) => p.mediaType === 'video')
      .map((p) => p.id);

    const targetFollowers = Array.isArray(targetUserDoc?.followers)
      ? targetUserDoc.followers
      : [];
    const targetFollowing = Array.isArray(targetUserDoc?.following)
      ? targetUserDoc.following
      : [];
    const myFollowingIds = Array.isArray(currentUserDoc?.following)
      ? currentUserDoc.following.map(String)
      : [];

    const followersCount = targetFollowers.length;
    const followingCount = targetFollowing.length;
    const isFollowing = myFollowingIds.includes(String(targetUserId));

    console.info('[FEED] Fetched feed', {
      userId: String(req.user._id),
      targetUserId,
      storiesCount: storyDocs.length,
      postsCount: serializedPosts.length,
      videoPostsCount: videoPostIds.length,
      followersCount,
      followingCount,
      time: new Date().toISOString(),
    });

    res.json({
      stories: storyDocs.map((s) => serializeStory(s, userMap)),
      posts: serializedPosts,
      followersCount,
      followingCount,
      isFollowing,
      profile: targetUserDoc
        ? {
            id: String(targetUserDoc._id),
            name: targetUserDoc.name || '',
            username: targetUserDoc.username || '',
            avatar: targetUserDoc.avatar || DEFAULT_AVATAR,
            bio: targetUserDoc.bio || '',
            vibe: targetUserDoc.vibe || '',
            isPrivate: Boolean(targetUserDoc.isPrivate),
            followersCount,
            followingCount,
            isFollowing,
          }
        : undefined,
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

// PATCH /api/feed/profile (Update profile details & public/private flag)
router.patch('/profile', auth, async (req, res, next) => {
  try {
    const { name, username, avatar, bio, vibe, isPrivate } = req.body || {};
    const updates = {};

    if (typeof name === 'string' && name.trim()) {
      updates.name = name.trim();
    }
    if (typeof username === 'string' && username.trim()) {
      updates.username = username.trim().replace(/^@/, '');
    }
    if (typeof avatar === 'string' && avatar.trim()) {
      updates.avatar = avatar.trim();
    }
    if (typeof bio === 'string') {
      updates.bio = bio.trim();
    }
    if (typeof vibe === 'string') {
      updates.vibe = vibe.trim();
    }
    if (typeof isPrivate === 'boolean') {
      updates.isPrivate = isPrivate;
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updates },
      { new: true }
    )
      .select('name username avatar bio vibe isPrivate followers following')
      .lean();

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    console.info('[FEED] Profile updated', {
      userId: String(req.user._id),
      updatedFields: Object.keys(updates),
      isPrivate: Boolean(updatedUser.isPrivate),
      time: new Date().toISOString(),
    });

    res.json({
      ok: true,
      profile: {
        id: String(updatedUser._id),
        name: updatedUser.name || '',
        username: updatedUser.username || '',
        avatar: updatedUser.avatar || DEFAULT_AVATAR,
        bio: updatedUser.bio || '',
        vibe: updatedUser.vibe || '',
        isPrivate: Boolean(updatedUser.isPrivate),
        followersCount: Array.isArray(updatedUser.followers)
          ? updatedUser.followers.length
          : 0,
        followingCount: Array.isArray(updatedUser.following)
          ? updatedUser.following.length
          : 0,
      },
    });
  } catch (err) {
    console.error('[FEED] PATCH /profile error', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/users/:id/follow (Follow / Unfollow user with real counts)
router.post('/users/:id/follow', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    if (!isValidObjectId(targetId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }
    if (String(targetId) === String(req.user._id)) {
      return res.status(400).json({ message: 'You cannot follow yourself' });
    }

    const [me, target] = await Promise.all([
      User.findById(req.user._id),
      User.findById(targetId),
    ]);

    if (!me || !target) {
      return res.status(404).json({ message: 'User not found' });
    }

    me.following = Array.isArray(me.following) ? me.following : [];
    target.followers = Array.isArray(target.followers) ? target.followers : [];

    const alreadyFollowing = me.following.some(
      (id) => String(id) === String(targetId)
    );
    const shouldFollow =
      typeof req.body?.follow === 'boolean'
        ? req.body.follow
        : !alreadyFollowing;

    if (shouldFollow && !alreadyFollowing) {
      me.following.push(target._id);
      target.followers.push(me._id);
    } else if (!shouldFollow && alreadyFollowing) {
      me.following = me.following.filter(
        (id) => String(id) !== String(targetId)
      );
      target.followers = target.followers.filter(
        (id) => String(id) !== String(me._id)
      );
    }

    await Promise.all([me.save(), target.save()]);

    console.info('[FEED] Follow toggled', {
      actorId: String(me._id),
      targetId: String(target._id),
      following: shouldFollow,
      targetFollowersCount: target.followers.length,
      actorFollowingCount: me.following.length,
      time: new Date().toISOString(),
    });

    res.json({
      ok: true,
      following: shouldFollow,
      isFollowing: shouldFollow,
      followersCount: target.followers.length,
      followingCount: me.following.length,
    });
  } catch (err) {
    console.error('[FEED] POST /users/:id/follow error', {
      targetId: req.params.id,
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
    const { image, caption, mediaType, width, height } = req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      console.warn('[FEED] POST /stories missing media', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.status(400).json({ message: 'Story media is required' });
    }

    const { displayName, avatar } = await resolveRealUser(req.user);
    if (!displayName) {
      console.warn('[FEED] POST /stories missing profile name', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res
        .status(400)
        .json({ message: 'Complete your profile name before posting a story' });
    }

    const resolvedMediaType = detectMediaType(mediaType, image);

    const created = await Story.create({
      author: req.user._id,
      name: displayName,
      avatar,
      image: image.trim(),
      mediaType: resolvedMediaType,
      width: typeof width === 'number' ? width : undefined,
      height: typeof height === 'number' ? height : undefined,
      caption: typeof caption === 'string' ? caption.trim() : '',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    console.info('[FEED] Story created', {
      id: String(created._id),
      userId: String(req.user._id),
      author: displayName,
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
    const { image, caption, vibe, mediaType, width, height, orientation } =
      req.body || {};
    if (typeof image !== 'string' || !image.trim()) {
      console.warn('[FEED] POST /posts missing media', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res.status(400).json({ message: 'Post media is required' });
    }

    const { displayName, handle, avatar } = await resolveRealUser(req.user);
    if (!displayName) {
      console.warn('[FEED] POST /posts missing profile name', {
        userId: String(req.user._id),
        time: new Date().toISOString(),
      });
      return res
        .status(400)
        .json({ message: 'Complete your profile name before posting' });
    }

    const cleanCaption =
      typeof caption === 'string' && caption.trim() ? caption.trim() : '';

    const resolvedMediaType = detectMediaType(mediaType, image);
    const resolvedOrientation =
      orientation === 'horizontal' || orientation === 'vertical'
        ? orientation
        : typeof width === 'number' && typeof height === 'number' && width > height
        ? 'horizontal'
        : 'vertical';

    const created = await Post.create({
      authorId: req.user._id,
      author: displayName,
      handle,
      avatar,
      vibe: typeof vibe === 'string' && vibe.trim() ? vibe.trim() : 'Vybr Moment',
      caption: cleanCaption || 'Shared on Vybr',
      image: image.trim(),
      mediaType: resolvedMediaType,
      width: typeof width === 'number' ? width : undefined,
      height: typeof height === 'number' ? height : undefined,
      orientation: resolvedOrientation,
      likes: 0,
      comments: 0,
    });

    console.info('[FEED] Post created', {
      id: String(created._id),
      userId: String(req.user._id),
      author: displayName,
      mediaType: created.mediaType,
      orientation: created.orientation,
      mediaMeta: getMediaPreviewMeta(created.image),
      time: new Date().toISOString(),
    });

    res.status(201).json({ post: serializePost(created, req.user._id) });
  } catch (err) {
    console.error('[FEED] POST /posts error', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// PATCH /api/feed/posts/:id (Edit caption)
router.patch('/posts/:id', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      console.warn('[FEED] PATCH /posts/:id invalid ID', {
        postId: req.params.id,
        userId: String(req.user._id),
      });
      return res.status(400).json({ message: 'Invalid post ID' });
    }
    const caption =
      typeof req.body?.caption === 'string' ? req.body.caption.trim() : '';
    if (!caption) {
      return res.status(400).json({ message: 'Caption is required' });
    }

    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    if (String(post.authorId) !== String(req.user._id)) {
      return res.status(403).json({ message: 'You can only edit your own post' });
    }

    post.caption = caption;
    await post.save();

    console.info('[FEED] Post caption updated', {
      postId: String(post._id),
      userId: String(req.user._id),
      time: new Date().toISOString(),
    });

    res.json({ post: serializePost(post, req.user._id) });
  } catch (err) {
    console.error('[FEED] PATCH /posts/:id error', {
      postId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// DELETE /api/feed/posts/:id (Delete post)
router.delete('/posts/:id', auth, async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      console.warn('[FEED] DELETE /posts/:id invalid ID', {
        postId: req.params.id,
        userId: String(req.user._id),
      });
      return res.status(400).json({ message: 'Invalid post ID' });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    if (String(post.authorId) !== String(req.user._id)) {
      return res
        .status(403)
        .json({ message: 'You can only delete your own post' });
    }

    await post.deleteOne();

    console.info('[FEED] Post deleted', {
      postId: String(post._id),
      userId: String(req.user._id),
      time: new Date().toISOString(),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[FEED] DELETE /posts/:id error', {
      postId: req.params.id,
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    next(err);
  }
});

// POST /api/feed/posts/:id/save (Save / Unsave post)
router.post('/posts/:id/save', auth, async (req, res, next) => {
  try {
    const postId = req.params.id;
    const shouldSave = Boolean(req.body?.saved);

    if (!isValidObjectId(postId)) {
      return res.json({ ok: true, saved: shouldSave });
    }

    const updateOp = shouldSave
      ? { $addToSet: { savedPosts: postId } }
      : { $pull: { savedPosts: postId } };

    await User.findByIdAndUpdate(req.user._id, updateOp);

    console.info('[FEED] Post save toggled', {
      postId,
      userId: String(req.user._id),
      saved: shouldSave,
      time: new Date().toISOString(),
    });

    res.json({ ok: true, saved: shouldSave });
  } catch (err) {
    console.error('[FEED] POST /posts/:id/save error', {
      postId: req.params.id,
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
      return res.json({ comments: [], total: 0 });
    }

    const doc = await Post.findById(req.params.id).lean();
    if (!doc) {
      return res.json({ comments: [], total: 0 });
    }

    const allComments = Array.isArray(doc.postComments) ? doc.postComments : [];
    const skip = Math.max(0, Number(req.query?.skip) || 0);
    const limit = Number(req.query?.limit);

    const sliced =
      Number.isFinite(limit) && limit > 0
        ? allComments.slice(skip, skip + limit)
        : allComments;

    res.json({
      comments: sliced,
      total: allComments.length,
    });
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
      return res.status(400).json({ message: 'Comment text is required' });
    }

    const { displayName, handle } = await resolveRealUser(req.user);

    const commentItem = {
      id: `cmt-${Date.now()}`,
      author: displayName,
      handle,
      text,
      time: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };

    if (!isValidObjectId(req.params.id)) {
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