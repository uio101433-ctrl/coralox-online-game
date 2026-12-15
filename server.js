const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true }, pingInterval: 25000, pingTimeout: 20000 });
const PORT = process.env.PORT || 3000;
const users = new Map(); // socketId -> profile
const codeToSocket = new Map();
const rooms = new Map();
const pendingInvites = new Map(); // invitee socket -> inviter socket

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
function safeName(value) { return String(value || '바다 친구').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 12) || '바다 친구'; }
function roomPlayers(room) {
  return [...room.members].map(id => users.get(id)).filter(Boolean).map(u => ({ code: u.code, name: u.name, avatar: u.avatar }));
}
function notifyRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  io.to(roomId).emit('room:players', { roomCode: room.code, players: roomPlayers(room) });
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
    if (room.members.size < 1) rooms.delete(roomId);
    else notifyRoom(roomId);
  }
  socket.emit('room:left');
}

io.on('connection', socket => {
  socket.on('profile:register', (data, ack = () => {}) => {
    try {
      const code = makeCode();
      const user = { code, name: safeName(data && data.name), avatar: String(data && data.avatar || '🐢').slice(0, 8), roomId: null };
      users.set(socket.id, user);
      codeToSocket.set(code, socket.id);
      ack({ ok: true, code });
    } catch (err) { ack({ ok: false, error: '코드를 발급하지 못했어요. 다시 연결해 주세요.' }); }
  });

  socket.on('friend:invite', (data, ack = () => {}) => {
    const from = users.get(socket.id);
    const targetId = codeToSocket.get(String(data && data.code || ''));
    const target = targetId && users.get(targetId);
    if (!from) return ack({ ok: false, error: '온라인 연결 중이에요. 잠시 후 다시 시도해 주세요.' });
    if (!target || targetId === socket.id) return ack({ ok: false, error: '접속 중인 친구 코드를 찾지 못했어요.' });
    if (from.roomId || target.roomId) return ack({ ok: false, error: '이미 방에 있는 플레이어가 있어요.' });
    pendingInvites.set(targetId, socket.id);
    io.to(targetId).emit('friend:incoming', { from: { code: from.code, name: from.name, avatar: from.avatar } });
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
    pendingInvites.delete(socket.id);
    const roomId = `room-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const roomCode = String(1000 + Math.floor(Math.random() * 9000));
    const room = { code: roomCode, hostId: inviterId, members: new Set([inviterId, socket.id]) };
    rooms.set(roomId, room);
    inviter.roomId = roomId; invitee.roomId = roomId;
    io.sockets.sockets.get(inviterId)?.join(roomId);
    socket.join(roomId);
    io.to(roomId).emit('room:joined', { roomCode, players: roomPlayers(room), hostId: inviterId });
    ack({ ok: true, roomCode });
  });

  socket.on('friend:decline', () => {
    const inviterId = pendingInvites.get(socket.id);
    pendingInvites.delete(socket.id);
    if (inviterId) io.to(inviterId).emit('friend:declined');
  });

  // Authoritative 1v1 Brawl: guest inputs go to the room host; host snapshots go to both players.
  socket.on('room:brawl:input', data => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    const room = rooms.get(user.roomId);
    if (!room || room.members.size !== 2 || socket.id === room.hostId) return;
    const dx = Math.max(-1, Math.min(1, Number(data && data.dx) || 0));
    const dy = Math.max(-1, Math.min(1, Number(data && data.dy) || 0));
    const ang = Number(data && data.ang) || 0;
    io.to(room.hostId).emit('room:brawl:input', {
      dx, dy, ang,
      attack: !!(data && data.attack),
      ult: !!(data && data.ult)
    });
  });
  socket.on('room:brawl:state', data => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    const room = rooms.get(user.roomId);
    if (!room || socket.id !== room.hostId || room.members.size !== 2) return;
    io.to(user.roomId).emit('room:brawl:state', data);
  });

  socket.on('room:chat', data => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    const message = String(data && data.message || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 180);
    if (!message) return;
    io.to(user.roomId).emit('room:chat', { name: user.name, avatar: user.avatar, message, at: Date.now() });
  });

  socket.on('room:launch', data => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    const gameId = String(data && data.gameId || '').slice(0, 16);
    io.to(user.roomId).emit('room:launch', { gameId, by: user.name, socketId: socket.id });
  });

  socket.on('room:leave', () => leaveRoom(socket));
  socket.on('disconnect', () => {
    leaveRoom(socket);
    const user = users.get(socket.id);
    if (user) codeToSocket.delete(user.code);
    users.delete(socket.id);
    for (const [invitee, inviter] of pendingInvites) {
      if (invitee === socket.id || inviter === socket.id) pendingInvites.delete(invitee);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`CORALOX online listening on ${PORT}`));
