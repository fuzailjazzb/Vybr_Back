const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const auth = require('../middleware/auth');

const router = express.Router();

const DEFAULT_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop';

const USER_SAFE_PROJECTION =
  'name username avatar bio vibe isPrivate followers following friends friendRequestsSent friendRequestsReceived blockedUsers createdAt';

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toIdList(arr) {
  return Array.isArray(arr) ? arr.map(String) : [];
}

function hasId(arr, targetId) {
  return toIdList(arr).includes(String(targetId));
}

function isBlockedEitherWay(currentUserDoc, targetUserDoc) {
  const myId = String(currentUserDoc._id);
  const targetId = String(targetUserDoc._id);
  return (
    hasId(currentUserDoc.blockedUsers, targetId) ||
    hasId(targetUserDoc.blockedUsers, myId)
  );
}

function buildRelationshipMeta(currentUserDoc, targetUserDoc) {
  const targetId = String(targetUserDoc._id);
  const myId = String(currentUserDoc._id);

  const isFriend =
    hasId(currentUserDoc.friends, targetId) ||
    hasId(targetUserDoc.friends, myId);
  const outgoingRequest = hasId(currentUserDoc.friendRequestsSent, targetId);
  const incomingRequest = hasId(currentUserDoc.friendRequestsReceived, targetId);
  const isBlockedByMe = hasId(currentUserDoc.blockedUsers, targetId);
  const hasBlockedMe = hasId(targetUserDoc.blockedUsers, myId);
  const isFollowing = hasId(currentUserDoc.following, targetId);

  let status = 'none';
  if (isBlockedByMe) status = 'blocked';
  else if (hasBlockedMe) status = 'blocked_by_user';
  else if (isFriend) status = 'friends';
  else if (outgoingRequest) status = 'request_sent';
  else if (incomingRequest) status = 'request_received';

  return {
    status,
    isFriend,
    outgoingRequest,
    incomingRequest,
    isBlockedByMe,
    hasBlockedMe,
    isBlocked: isBlockedByMe || hasBlockedMe,
    isFollowing,
  };
}

function formatUser(doc, currentUserDoc = null) {
  const friendsIds = toIdList(doc.friends);
  const followersIds = toIdList(doc.followers);
  const followingIds = toIdList(doc.following);

  const rel = currentUserDoc
    ? buildRelationshipMeta(currentUserDoc, doc)
    : {
        status: 'none',
        isFriend: false,
        outgoingRequest: false,
        incomingRequest: false,
        isBlockedByMe: false,
        hasBlockedMe: false,
        isBlocked: false,
        isFollowing: false,
      };

  const myFriends = currentUserDoc ? toIdList(currentUserDoc.friends) : [];
  const mutualCount = myFriends.filter((id) => friendsIds.includes(id)).length;

  return {
    id: String(doc._id),
    name: doc.name || doc.username || 'Vybr Member',
    username: doc.username || '',
    avatar: doc.avatar || DEFAULT_AVATAR,
    bio: doc.bio || '',
    vibe: doc.vibe || '',
    isPrivate: Boolean(doc.isPrivate),
    friendsCount: friendsIds.length,
    followersCount: followersIds.length,
    followingCount: followingIds.length,
    mutual: mutualCount,
    relationship: rel,
    isFriend: rel.isFriend,
    isFollowing: rel.isFollowing,
    isBlocked: rel.isBlocked,
  };
}

function logUserHit(routeName, req, extra = {}) {
  console.log(`[USERS][API_HIT] ${routeName}`, {
    timestamp: new Date().toISOString(),
    userId: req.user?._id ? String(req.user._id) : 'unauthenticated',
    params: req.params || {},
    query: req.query || {},
    ...extra,
  });
}

function logUserSuccess(routeName, req, extra = {}) {
  console.log(`[USERS][SUCCESS] ${routeName}`, {
    timestamp: new Date().toISOString(),
    userId: req.user?._id ? String(req.user._id) : 'unauthenticated',
    ...extra,
  });
}

function logUserProblem(stage, req, errOrInfo, statusCode = 500, extra = {}) {
  const isError = errOrInfo instanceof Error;
  const isObj = errOrInfo && typeof errOrInfo === 'object';

  console.error(`[USERS][PROBLEM][${stage}]`, {
    timestamp: new Date().toISOString(),
    method: req.method,
    originalUrl: req.originalUrl,
    statusCode,
    userId: req.user?._id ? String(req.user._id) : 'unauthenticated',
    problem: isError
      ? errOrInfo.message
      : isObj
      ? errOrInfo.message || JSON.stringify(errOrInfo)
      : String(errOrInfo),
    errorName: isError ? errOrInfo.name : 'UserManagementError',
    ...extra,
    stack: isError ? errOrInfo.stack : undefined,
  });
}

async function loadCurrentAndTarget(req, res, targetId, routeTag) {
  if (!isValidObjectId(targetId)) {
    logUserProblem(`${routeTag}_INVALID_ID`, req, 'Invalid user ObjectId', 400, {
      targetId,
    });
    res.status(400).json({ message: 'Invalid user ID' });
    return null;
  }

  if (String(targetId) === String(req.user._id)) {
    logUserProblem(
      `${routeTag}_SELF_ACTION`,
      req,
      'Action cannot be performed on your own account',
      400,
      { targetId }
    );
    res
      .status(400)
      .json({ message: 'You cannot perform this action on yourself' });
    return null;
  }

  const [me, target] = await Promise.all([
    User.findById(req.user._id).select(USER_SAFE_PROJECTION),
    User.findById(targetId).select(USER_SAFE_PROJECTION),
  ]);

  if (!me || !target) {
    logUserProblem(
      `${routeTag}_USER_NOT_FOUND`,
      req,
      'Current user or target user not found',
      404,
      { targetId, hasMe: Boolean(me), hasTarget: Boolean(target) }
    );
    res.status(404).json({ message: 'User not found' });
    return null;
  }

  return { me, target };
}

// ============================================================================
// 1. CURRENT USER & USER DISCOVERY / SEARCH
// ============================================================================

// GET /api/users/me
router.get('/me', auth, async (req, res, next) => {
  try {
    logUserHit('GET /api/users/me', req);
    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('ME_NOT_FOUND', req, 'Authenticated user not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const formatted = formatUser(me);
    logUserSuccess('GET /api/users/me', req, { profileId: formatted.id });

    return res.json({
      user: formatted,
      profile: formatted,
      counts: {
        friends: toIdList(me.friends).length,
        requestsReceived: toIdList(me.friendRequestsReceived).length,
        requestsSent: toIdList(me.friendRequestsSent).length,
        blocked: toIdList(me.blockedUsers).length,
      },
    });
  } catch (err) {
    logUserProblem('GET_ME', req, err, 500);
    return next(err);
  }
});

// PATCH /api/users/me
router.patch('/me', auth, async (req, res, next) => {
  try {
    const body = req.body || {};
    logUserHit('PATCH /api/users/me', req, {
      fields: Object.keys(body),
    });

    const updates = {};
    if (typeof body.name === 'string' && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (typeof body.username === 'string' && body.username.trim()) {
      updates.username = body.username.trim().replace(/^@/, '');
    }
    if (typeof body.avatar === 'string' && body.avatar.trim()) {
      updates.avatar = body.avatar.trim();
    }
    if (typeof body.bio === 'string') {
      updates.bio = body.bio.trim();
    }
    if (typeof body.vibe === 'string') {
      updates.vibe = body.vibe.trim();
    }
    if (typeof body.isPrivate === 'boolean') {
      updates.isPrivate = body.isPrivate;
    }

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updates },
      { new: true }
    )
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!updated) {
      logUserProblem('UPDATE_ME_NOT_FOUND', req, 'User not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const formatted = formatUser(updated);
    logUserSuccess('PATCH /api/users/me', req, {
      updatedFields: Object.keys(updates),
    });

    return res.json({ ok: true, user: formatted, profile: formatted });
  } catch (err) {
    logUserProblem('PATCH_ME', req, err, 500);
    return next(err);
  }
});

// GET /api/users/search?q=name
router.get('/search', auth, async (req, res, next) => {
  try {
    const q = String(req.query?.q || '').trim();
    const limit = Math.min(50, Math.max(1, Number(req.query?.limit) || 25));

    logUserHit('GET /api/users/search', req, { query: q, limit });

    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('SEARCH_ME_NOT_FOUND', req, 'Current user not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const myBlocked = toIdList(me.blockedUsers);

    const filter = {
      _id: {
        $ne: req.user._id,
        ...(myBlocked.length > 0 ? { $nin: myBlocked } : {}),
      },
      blockedUsers: { $ne: req.user._id },
      ...(q
        ? {
            $or: [
              { name: { $regex: escapeRegex(q), $options: 'i' } },
              { username: { $regex: escapeRegex(q), $options: 'i' } },
            ],
          }
        : {}),
    };

    const docs = await User.find(filter)
      .select(USER_SAFE_PROJECTION)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const users = docs.map((u) => formatUser(u, me));

    logUserSuccess('GET /api/users/search', req, {
      query: q,
      foundCount: users.length,
    });

    return res.json({
      users,
      results: users,
      total: users.length,
    });
  } catch (err) {
    logUserProblem('SEARCH_USERS', req, err, 500);
    return next(err);
  }
});

// ============================================================================
// 2. FRIEND LISTS, REQUESTS & BLOCKED LIST (Static sub-routes before /:id)
// ============================================================================

// GET /api/users/friends
router.get('/friends', auth, async (req, res, next) => {
  try {
    const q = String(req.query?.q || '').trim();
    logUserHit('GET /api/users/friends', req, { query: q });

    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('FRIENDS_ME_NOT_FOUND', req, 'User not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const friendIds = toIdList(me.friends).filter(isValidObjectId);
    const docs =
      friendIds.length > 0
        ? await User.find({
            _id: { $in: friendIds },
            ...(q
              ? {
                  $or: [
                    { name: { $regex: escapeRegex(q), $options: 'i' } },
                    { username: { $regex: escapeRegex(q), $options: 'i' } },
                  ],
                }
              : {}),
          })
            .select(USER_SAFE_PROJECTION)
            .lean()
        : [];

    const friends = docs.map((d) => formatUser(d, me));
    logUserSuccess('GET /api/users/friends', req, { count: friends.length });

    return res.json({ friends, users: friends, total: friends.length });
  } catch (err) {
    logUserProblem('GET_FRIENDS', req, err, 500);
    return next(err);
  }
});

// GET /api/users/friend-requests (Incoming & Sent)
router.get('/friend-requests', auth, async (req, res, next) => {
  try {
    logUserHit('GET /api/users/friend-requests', req);

    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('REQUESTS_ME_NOT_FOUND', req, 'User not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const incomingIds = toIdList(me.friendRequestsReceived).filter(
      isValidObjectId
    );
    const outgoingIds = toIdList(me.friendRequestsSent).filter(isValidObjectId);

    const [incomingDocs, outgoingDocs] = await Promise.all([
      incomingIds.length > 0
        ? User.find({ _id: { $in: incomingIds } })
            .select(USER_SAFE_PROJECTION)
            .lean()
        : [],
      outgoingIds.length > 0
        ? User.find({ _id: { $in: outgoingIds } })
            .select(USER_SAFE_PROJECTION)
            .lean()
        : [],
    ]);

    const incoming = incomingDocs.map((d) => formatUser(d, me));
    const outgoing = outgoingDocs.map((d) => formatUser(d, me));

    logUserSuccess('GET /api/users/friend-requests', req, {
      incomingCount: incoming.length,
      outgoingCount: outgoing.length,
    });

    return res.json({
      incoming,
      outgoing,
      requests: incoming,
    });
  } catch (err) {
    logUserProblem('GET_FRIEND_REQUESTS', req, err, 500);
    return next(err);
  }
});

// GET /api/users/blocked
router.get('/blocked', auth, async (req, res, next) => {
  try {
    logUserHit('GET /api/users/blocked', req);

    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('BLOCKED_ME_NOT_FOUND', req, 'User not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const blockedIds = toIdList(me.blockedUsers).filter(isValidObjectId);
    const docs =
      blockedIds.length > 0
        ? await User.find({ _id: { $in: blockedIds } })
            .select(USER_SAFE_PROJECTION)
            .lean()
        : [];

    const blocked = docs.map((d) => formatUser(d, me));
    logUserSuccess('GET /api/users/blocked', req, { count: blocked.length });

    return res.json({ blocked, users: blocked, total: blocked.length });
  } catch (err) {
    logUserProblem('GET_BLOCKED_USERS', req, err, 500);
    return next(err);
  }
});

// ============================================================================
// 3. ALL USERS LIST & SINGLE USER PROFILE
// ============================================================================

// GET /api/users/
router.get('/', auth, async (req, res, next) => {
  try {
    const q = String(req.query?.q || req.query?.search || '').trim();
    const limit = Math.min(50, Math.max(1, Number(req.query?.limit) || 30));

    logUserHit('GET /api/users', req, { query: q, limit });

    const me = await User.findById(req.user._id)
      .select(USER_SAFE_PROJECTION)
      .lean();

    if (!me) {
      logUserProblem('LIST_ME_NOT_FOUND', req, 'User not found', 404);
      return res.status(404).json({ message: 'User not found' });
    }

    const myBlocked = toIdList(me.blockedUsers);

    const filter = {
      _id: {
        $ne: req.user._id,
        ...(myBlocked.length > 0 ? { $nin: myBlocked } : {}),
      },
      blockedUsers: { $ne: req.user._id },
      ...(q
        ? {
            $or: [
              { name: { $regex: escapeRegex(q), $options: 'i' } },
              { username: { $regex: escapeRegex(q), $options: 'i' } },
            ],
          }
        : {}),
    };

    const docs = await User.find(filter)
      .select(USER_SAFE_PROJECTION)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const users = docs.map((u) => formatUser(u, me));

    logUserSuccess('GET /api/users', req, {
      query: q,
      returnedCount: users.length,
    });

    return res.json({
      users,
      results: users,
      total: users.length,
    });
  } catch (err) {
    logUserProblem('LIST_USERS', req, err, 500);
    return next(err);
  }
});

// GET /api/users/:id
router.get('/:id', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    logUserHit('GET /api/users/:id', req, { targetId });

    if (!isValidObjectId(targetId)) {
      logUserProblem('GET_USER_INVALID_ID', req, 'Invalid user ID', 400, {
        targetId,
      });
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    const [me, doc] = await Promise.all([
      User.findById(req.user._id).select(USER_SAFE_PROJECTION).lean(),
      User.findById(targetId).select(USER_SAFE_PROJECTION).lean(),
    ]);

    if (!doc) {
      logUserProblem('GET_USER_NOT_FOUND', req, 'Target user not found', 404, {
        targetId,
      });
      return res.status(404).json({ message: 'User not found' });
    }

    const user = formatUser(doc, me);
    logUserSuccess('GET /api/users/:id', req, { targetId: user.id });

    return res.json({ user, profile: user });
  } catch (err) {
    logUserProblem('GET_USER_BY_ID', req, err, 500);
    return next(err);
  }
});

// ============================================================================
// 4. ADD FRIEND / FRIEND REQUEST / ACCEPT / DECLINE / CANCEL / REMOVE FRIEND
// ============================================================================

// POST /api/users/:id/add-friend  (and alias POST /api/users/:id/friend-request)
async function handleSendFriendRequest(req, res, next) {
  try {
    const targetId = req.params.id;
    logUserHit(`${req.method} /api/users/:id/add-friend`, req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'ADD_FRIEND'
    );
    if (!pair) return;

    const { me, target } = pair;

    if (isBlockedEitherWay(me, target)) {
      logUserProblem(
        'ADD_FRIEND_BLOCKED',
        req,
        'Cannot send friend request when user is blocked',
        403,
        { targetId }
      );
      return res
        .status(403)
        .json({ message: 'Cannot send friend request to this user' });
    }

    if (hasId(me.friends, target._id) || hasId(target.friends, me._id)) {
      const updatedMe = await User.findById(me._id).select(USER_SAFE_PROJECTION);
      const updatedTarget = await User.findById(target._id).select(
        USER_SAFE_PROJECTION
      );
      return res.json({
        ok: true,
        status: 'friends',
        message: 'Already friends',
        user: formatUser(updatedTarget, updatedMe),
      });
    }

    // If target already sent us a request, auto-accept and make friends
    if (hasId(me.friendRequestsReceived, target._id)) {
      await Promise.all([
        User.findByIdAndUpdate(me._id, {
          $pull: { friendRequestsReceived: target._id },
          $addToSet: { friends: target._id },
        }),
        User.findByIdAndUpdate(target._id, {
          $pull: { friendRequestsSent: me._id },
          $addToSet: { friends: me._id },
        }),
      ]);

      const [updatedMe, updatedTarget] = await Promise.all([
        User.findById(me._id).select(USER_SAFE_PROJECTION),
        User.findById(target._id).select(USER_SAFE_PROJECTION),
      ]);

      logUserSuccess('AUTO_ACCEPTED_FRIEND_REQUEST', req, {
        targetId: String(target._id),
      });

      return res.json({
        ok: true,
        status: 'friends',
        message: 'Friend request accepted',
        user: formatUser(updatedTarget, updatedMe),
      });
    }

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $addToSet: { friendRequestsSent: target._id },
      }),
      User.findByIdAndUpdate(target._id, {
        $addToSet: { friendRequestsReceived: me._id },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('FRIEND_REQUEST_SENT', req, {
      targetId: String(target._id),
    });

    return res.status(201).json({
      ok: true,
      status: 'request_sent',
      message: 'Friend request sent',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('ADD_FRIEND', req, err, 500);
    return next(err);
  }
}

router.post('/:id/add-friend', auth, handleSendFriendRequest);
router.post('/:id/friend-request', auth, handleSendFriendRequest);

// POST /api/users/:id/accept-friend
router.post('/:id/accept-friend', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    logUserHit('POST /api/users/:id/accept-friend', req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'ACCEPT_FRIEND'
    );
    if (!pair) return;

    const { me, target } = pair;

    if (isBlockedEitherWay(me, target)) {
      logUserProblem(
        'ACCEPT_FRIEND_BLOCKED',
        req,
        'Cannot accept friend request when blocked',
        403,
        { targetId }
      );
      return res.status(403).json({ message: 'Action not allowed' });
    }

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $pull: { friendRequestsReceived: target._id },
        $addToSet: { friends: target._id },
      }),
      User.findByIdAndUpdate(target._id, {
        $pull: { friendRequestsSent: me._id },
        $addToSet: { friends: me._id },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('FRIEND_REQUEST_ACCEPTED', req, {
      targetId: String(target._id),
    });

    return res.json({
      ok: true,
      status: 'friends',
      message: 'Friend request accepted',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('ACCEPT_FRIEND', req, err, 500);
    return next(err);
  }
});

// POST /api/users/:id/decline-friend
router.post('/:id/decline-friend', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    logUserHit('POST /api/users/:id/decline-friend', req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'DECLINE_FRIEND'
    );
    if (!pair) return;

    const { me, target } = pair;

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $pull: { friendRequestsReceived: target._id },
      }),
      User.findByIdAndUpdate(target._id, {
        $pull: { friendRequestsSent: me._id },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('FRIEND_REQUEST_DECLINED', req, {
      targetId: String(target._id),
    });

    return res.json({
      ok: true,
      status: 'none',
      message: 'Friend request declined',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('DECLINE_FRIEND', req, err, 500);
    return next(err);
  }
});

// POST /api/users/:id/cancel-request
router.post('/:id/cancel-request', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    logUserHit('POST /api/users/:id/cancel-request', req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'CANCEL_REQUEST'
    );
    if (!pair) return;

    const { me, target } = pair;

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $pull: { friendRequestsSent: target._id },
      }),
      User.findByIdAndUpdate(target._id, {
        $pull: { friendRequestsReceived: me._id },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('FRIEND_REQUEST_CANCELLED', req, {
      targetId: String(target._id),
    });

    return res.json({
      ok: true,
      status: 'none',
      message: 'Friend request cancelled',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('CANCEL_REQUEST', req, err, 500);
    return next(err);
  }
});

// DELETE /api/users/:id/friend  (and POST /api/users/:id/remove-friend)
async function handleRemoveFriend(req, res, next) {
  try {
    const targetId = req.params.id;
    logUserHit(`${req.method} /api/users/:id/remove-friend`, req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'REMOVE_FRIEND'
    );
    if (!pair) return;

    const { me, target } = pair;

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $pull: {
          friends: target._id,
          friendRequestsSent: target._id,
          friendRequestsReceived: target._id,
        },
      }),
      User.findByIdAndUpdate(target._id, {
        $pull: {
          friends: me._id,
          friendRequestsSent: me._id,
          friendRequestsReceived: me._id,
        },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('FRIEND_REMOVED', req, { targetId: String(target._id) });

    return res.json({
      ok: true,
      status: 'none',
      message: 'Removed from friends',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('REMOVE_FRIEND', req, err, 500);
    return next(err);
  }
}

router.delete('/:id/friend', auth, handleRemoveFriend);
router.post('/:id/remove-friend', auth, handleRemoveFriend);

// ============================================================================
// 5. BLOCK & UNBLOCK USER
// ============================================================================

// POST /api/users/:id/block
router.post('/:id/block', auth, async (req, res, next) => {
  try {
    const targetId = req.params.id;
    logUserHit('POST /api/users/:id/block', req, { targetId });

    const pair = await loadCurrentAndTarget(req, res, targetId, 'BLOCK_USER');
    if (!pair) return;

    const { me, target } = pair;

    await Promise.all([
      User.findByIdAndUpdate(me._id, {
        $addToSet: { blockedUsers: target._id },
        $pull: {
          friends: target._id,
          following: target._id,
          followers: target._id,
          friendRequestsSent: target._id,
          friendRequestsReceived: target._id,
        },
      }),
      User.findByIdAndUpdate(target._id, {
        $pull: {
          friends: me._id,
          following: me._id,
          followers: me._id,
          friendRequestsSent: me._id,
          friendRequestsReceived: me._id,
        },
      }),
    ]);

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('USER_BLOCKED', req, { targetId: String(target._id) });

    return res.json({
      ok: true,
      status: 'blocked',
      isBlocked: true,
      message: 'User blocked',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('BLOCK_USER', req, err, 500);
    return next(err);
  }
});

// POST /api/users/:id/unblock  (and DELETE /api/users/:id/block)
async function handleUnblockUser(req, res, next) {
  try {
    const targetId = req.params.id;
    logUserHit(`${req.method} /api/users/:id/unblock`, req, { targetId });

    const pair = await loadCurrentAndTarget(
      req,
      res,
      targetId,
      'UNBLOCK_USER'
    );
    if (!pair) return;

    const { me, target } = pair;

    await User.findByIdAndUpdate(me._id, {
      $pull: { blockedUsers: target._id },
    });

    const [updatedMe, updatedTarget] = await Promise.all([
      User.findById(me._id).select(USER_SAFE_PROJECTION),
      User.findById(target._id).select(USER_SAFE_PROJECTION),
    ]);

    logUserSuccess('USER_UNBLOCKED', req, { targetId: String(target._id) });

    return res.json({
      ok: true,
      status: 'none',
      isBlocked: false,
      message: 'User unblocked',
      user: formatUser(updatedTarget, updatedMe),
    });
  } catch (err) {
    logUserProblem('UNBLOCK_USER', req, err, 500);
    return next(err);
  }
}

router.post('/:id/unblock', auth, handleUnblockUser);
router.delete('/:id/block', auth, handleUnblockUser);

module.exports = router;