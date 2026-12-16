const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true },
  pingInterval: 25000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const users = new Map(); // socketId -> { code, name, avatar, roomId }
const codeToSocket = new Map(); // code -> socketId
const rooms = new Map(); // roomId -> { code, hostId, members: Set, gameId }
const pendingInvites = new Map(); // inviteeSocketId -> inviterSocketId

app.use(express.static(path.join(__dirname)));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'CORALOX online' }));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

function makeCode() {
  for (let i = 0; i < 9000; i++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!codeToSocket.has(code)) return code;
  }
  throw new Error('No available friend codes');
}

function safeName(value) {
  return String(value || '바다 친구')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 12) || '바다 친구';
}

function roomPlayers(room) {
  return [...room.members]
    .map(id => {
      const u = users.get(id);
      return u ? { id, code: u.code, name: u.name, avatar: u.avatar } : null;
    })
    .filter(Boolean);
}

function notifyRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('room:players', {
    roomCode: room.code,
    players: roomPlayers(room),
    hostId: room.hostId,
    gameId: room.gameId || null
  });
}

function clearInvitesForSocket(socketId) {
  pendingInvites.delete(socketId);
  for (const [inviteeId, inviterId] of pendingInvites.entries()) {
    if (inviterId === socketId) pendingInvites.delete(inviteeId);
  }
}

function leaveRoom(socket) {
  const user = users.get(socket.id);
  if (!user || !user.roomId) return;

  const roomId = user.roomId;
  const room = rooms.get(roomId);
  socket.leave(roomId);
  user.roomId = null;

  if (room) {
    room.members.delete(socket.id);
    if (room.members.size < 1) {
      rooms.delete(roomId);
    } else {
      if (room.hostId === socket.id) {
        room.hostId = [...room.members][0];
      }
      notifyRoom(roomId);
    }
  }
  socket.emit('room:left');
}

io.on('connection', socket => {
  socket.on('profile:register', (data, ack = () => {}) => {
    try {
      const existing = users.get(socket.id);
      if (existing && existing.code && codeToSocket.get(existing.code) === socket.id) {
        codeToSocket.delete(existing.code);
      }
      const code = makeCode();
      const user = {
        code,
        name: safeName(data && data.name),
        avatar: String((data && data.avatar) || '🐢').slice(0, 8),
        roomId: existing ? existing.roomId : null
      };
      users.set(socket.id, user);
      codeToSocket.set(code, socket.id);
      ack({ ok: true, code });
    } catch (_err) {
      ack({ ok: false, error: '코드를 발급하지 못했어요. 다시 연결해 주세요.' });
    }
  });

  socket.on('friend:invite', (data, ack = () => {}) => {
    const from = users.get(socket.id);
    const targetCode = String((data && data.code) || '').trim();
    const targetId = codeToSocket.get(targetCode);
    const target = targetId && users.get(targetId);

    if (!from) return ack({ ok: false, error: '온라인 연결 중이에요. 잠시 후 다시 시도해 주세요.' });
    if (!target || targetId === socket.id) return ack({ ok: false, error: '접속 중인 친구 코드를 찾지 못했어요.' });
    if (from.roomId || target.roomId) return ack({ ok: false, error: '이미 방에 있는 플레이어가 있어요.' });

    pendingInvites.set(targetId, socket.id);
    io.to(targetId).emit('friend:incoming', {
      from: { code: from.code, name: from.name, avatar: from.avatar }
    });
    ack({ ok: true, message: `${target.name}에게 초대를 보냈어요!` });
  });

  socket.on('friend:accept', (_data, ack = () => {}) => {
    const inviterId = pendingInvites.get(socket.id);
    const inviter = inviterId && users.get(inviterId);
    const invitee = users.get(socket.id);

    if (!inviter || !invitee || inviter.roomId || invitee.roomId) {
      pendingInvites.delete(socket.id);
      return ack({ ok: false, error: '초대가 만료되었거나 친구가 연결을 종료했어요.' });
    }

    clearInvitesForSocket(socket.id);
    clearInvitesForSocket(inviterId);

    const roomId = `room-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const roomCode = String(1000 + Math.floor(Math.random() * 9000));
    const room = {
      code: roomCode,
      hostId: inviterId,
      members: new Set([inviterId, socket.id]),
      gameId: null
    };

    rooms.set(roomId, room);
    inviter.roomId = roomId;
    invitee.roomId = roomId;

    io.sockets.sockets.get(inviterId)?.join(roomId);
    socket.join(roomId);

    io.to(roomId).emit('room:joined', {
      roomCode,
      players: roomPlayers(room),
      hostId: inviterId
    });
    ack({ ok: true, roomCode });
  });

  socket.on('friend:decline', () => {
    const inviterId = pendingInvites.get(socket.id);
    pendingInvites.delete(socket.id);
    if (inviterId) io.to(inviterId).emit('friend:declined');
  });

  socket.on('room:game:start', (data, ack = () => {}) => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return ack({ ok: false, error: '먼저 친구와 파티 방에 입장해 주세요.' });

    const room = rooms.get(user.roomId);
    if (!room) return ack({ ok: false, error: '방을 찾을 수 없어요.' });
    if (room.hostId !== socket.id) return ack({ ok: false, error: '방장만 게임을 시작할 수 있어요.' });

    const gameId = String((data && data.gameId) || 'coral-brawl').trim();
    room.gameId = gameId;

    const payload = {
      roomCode: room.code,
      hostId: room.hostId,
      gameId,
      players: roomPlayers(room),
      startedAt: Date.now()
    };

    io.to(user.roomId).emit('room:game:start', payload);
    ack({ ok: true, payload });
  });

  socket.on('room:leave', () => {
    leaveRoom(socket);
  });

  // 파티원 간 실시간 위치·행동 중계
  socket.on('room:sync:state', data => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    socket.to(user.roomId).emit('room:sync:state', {
      from: socket.id,
      ...(data || {})
    });
  });

  socket.on('disconnect', () => {
    clearInvitesForSocket(socket.id);
    leaveRoom(socket);
    const user = users.get(socket.id);
    if (user && user.code && codeToSocket.get(user.code) === socket.id) {
      codeToSocket.delete(user.code);
    }
    users.delete(socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`CORALOX online server listening on port ${PORT}`);
});