const { Server } = require('socket.io');

function attachCallSignaling(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });

  const onlineSockets = new Map(); // userId -> socketId

  io.on('connection', (socket) => {
    const userId = socket.handshake.auth?.userId || socket.handshake.query?.userId;
    if (userId) {
      onlineSockets.set(String(userId), socket.id);
    }

    socket.on('call:invite', (payload) => {
      const targetSocketId = onlineSockets.get(String(payload?.toUserId));
      if (targetSocketId) {
        io.to(targetSocketId).emit('call:incoming', payload);
      } else {
        socket.emit('call:unavailable', { callId: payload?.callId });
      }
    });

    socket.on('call:accept', (payload) => {
      const callerSocketId = onlineSockets.get(String(payload?.fromUserId));
      if (callerSocketId) io.to(callerSocketId).emit('call:accepted', payload);
    });

    socket.on('call:decline', (payload) => {
      const callerSocketId = onlineSockets.get(String(payload?.fromUserId));
      if (callerSocketId) io.to(callerSocketId).emit('call:declined', payload);
    });

    socket.on('call:hangup', (payload) => {
      const targetSocketId = onlineSockets.get(String(payload?.toUserId));
      if (targetSocketId) io.to(targetSocketId).emit('call:ended', payload);
    });

    socket.on('webrtc:offer', (payload) => {
      const targetSocketId = onlineSockets.get(String(payload?.toUserId));
      if (targetSocketId) io.to(targetSocketId).emit('webrtc:offer', payload);
    });

    socket.on('webrtc:answer', (payload) => {
      const targetSocketId = onlineSockets.get(String(payload?.toUserId));
      if (targetSocketId) io.to(targetSocketId).emit('webrtc:answer', payload);
    });

    socket.on('webrtc:ice', (payload) => {
      const targetSocketId = onlineSockets.get(String(payload?.toUserId));
      if (targetSocketId) io.to(targetSocketId).emit('webrtc:ice', payload);
    });

    socket.on('disconnect', () => {
      if (userId && onlineSockets.get(String(userId)) === socket.id) {
        onlineSockets.delete(String(userId));
      }
    });
  });

  return io;
}

module.exports = { attachCallSignaling };