const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const rooms = {};
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ecf0f1', '#fd79a8', '#a0522d'];
const KILL_RANGE = 90;
const KILL_COOLDOWN = 20000;

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
  return rooms[code] ? makeCode() : code;
}

function publicPlayers(room) {
  const out = {};
  for (const id in room.players) {
    const p = room.players[id];
    out[id] = { id: id, name: p.name, color: p.color, x: p.x, y: p.y, alive: p.alive };
  }
  return out;
}

function firstFreeColor(room) {
  const used = Object.values(room.players).map(p => p.color);
  for (const c of COLORS) if (!used.includes(c)) return c;
  return COLORS[0];
}

function sendLobby(code) {
  const room = rooms[code];
  if (!room) return;
  io.to(code).emit('lobby', {
    host: room.host,
    settings: room.settings,
    state: room.state,
    players: publicPlayers(room),
    colors: COLORS
  });
}

function checkWin(code) {
  const room = rooms[code];
  if (!room || room.state !== 'playing') return;
  const alive = Object.values(room.players).filter(p => p.alive);
  const imps = alive.filter(p => p.role === 'impostor').length;
  const crew = alive.length - imps;
  let winner = null;
  if (imps === 0) winner = 'crew';
  else if (imps >= crew) winner = 'impostor';
  if (winner) {
    room.state = 'lobby';
    io.to(code).emit('gameOver', { winner: winner });
    sendLobby(code);
  }
}

function endMeeting(code) {
  const room = rooms[code];
  if (!room || room.state !== 'meeting') return;
  const tally = {};
  let skips = 0;
  for (const voter in room.votes) {
    const v = room.votes[voter];
    if (v === 'skip') skips++;
    else tally[v] = (tally[v] || 0) + 1;
  }
  let top = null, topCount = 0, tie = false;
  for (const id in tally) {
    if (tally[id] > topCount) { top = id; topCount = tally[id]; tie = false; }
    else if (tally[id] === topCount) tie = true;
  }
  let ejected = null;
  if (top && !tie && topCount > skips) {
    ejected = top;
    if (room.players[top]) room.players[top].alive = false;
  }
  const info = ejected ? { name: room.players[ejected].name, role: room.players[ejected].role } : null;
  room.state = 'playing';
  room.votes = {};
  io.to(code).emit('meetingEnded', { ejected: ejected, info: info, players: publicPlayers(room) });
  checkWin(code);
}

io.on('connection', (socket) => {
  let currentRoom = null;

  function joinRoom(code, name) {
    const room = rooms[code];
    room.players[socket.id] = {
      name: String(name || 'Player').slice(0, 12),
      color: firstFreeColor(room),
      x: 1500, y: 1000,
      alive: true,
      role: 'crew',
      lastKill: 0
    };
    currentRoom = code;
    socket.join(code);
    socket.emit('joined', { code: code, id: socket.id, players: publicPlayers(room) });
    socket.to(code).emit('playerJoined', { id: socket.id, name: room.players[socket.id].name, color: room.players[socket.id].color, x: 1500, y: 1000, alive: true });
    sendLobby(code);
  }

  socket.on('create', (name) => {
    const code = makeCode();
    rooms[code] = {
      players: {},
      host: socket.id,
      state: 'lobby',
      settings: { impostors: 1, meetingSeconds: 60 },
      votes: {},
      meetingTimer: null
    };
    joinRoom(code, name);
  });

  socket.on('join', (data) => {
    const code = String(data.code || '').toUpperCase();
    const room = rooms[code];
    if (!room) { socket.emit('errorMsg', 'Room not found'); return; }
    if (room.state !== 'lobby') { socket.emit('errorMsg', 'Game already started'); return; }
    if (Object.keys(room.players).length >= 10) { socket.emit('errorMsg', 'Room is full'); return; }
    joinRoom(code, data.name);
  });

  socket.on('setColor', (color) => {
    const room = rooms[currentRoom];
    if (!room || room.state !== 'lobby') return;
    if (!COLORS.includes(color)) return;
    const taken = Object.keys(room.players).some(id => id !== socket.id && room.players[id].color === color);
    if (taken) return;
    room.players[socket.id].color = color;
    sendLobby(currentRoom);
  });

  socket.on('setSettings', (s) => {
    const room = rooms[currentRoom];
    if (!room || room.host !== socket.id || room.state !== 'lobby') return;
    if (s.impostors === 1 || s.impostors === 2) room.settings.impostors = s.impostors;
    const m = Number(s.meetingSeconds);
    if (m >= 20 && m <= 180) room.settings.meetingSeconds = m;
    sendLobby(currentRoom);
  });

  socket.on('startGame', () => {
    const room = rooms[currentRoom];
    if (!room || room.host !== socket.id || room.state !== 'lobby') return;
    const ids = Object.keys(room.players);
    if (ids.length < 3) { socket.emit('errorMsg', 'Need at least 3 players'); return; }
    const impCount = Math.min(room.settings.impostors, Math.floor((ids.length - 1) / 2) || 1);
    const shuffled = ids.slice().sort(() => Math.random() - 0.5);
    ids.forEach(id => {
      const p = room.players[id];
      p.role = 'crew';
      p.alive = true;
      p.x = 1500; p.y = 1000;
      p.lastKill = Date.now();
    });
    const impIds = shuffled.slice(0, impCount);
    impIds.forEach(id => { room.players[id].role = 'impostor'; });
    room.state = 'playing';
    ids.forEach(id => {
      io.to(id).emit('gameStart', {
        role: room.players[id].role,
        impostors: room.players[id].role === 'impostor' ? impIds.map(i => room.players[i].name) : [],
        players: publicPlayers(room)
      });
    });
  });

  socket.on('move', (pos) => {
    const room = rooms[currentRoom];
    if (!room || !room.players[socket.id]) return;
    if (room.state === 'meeting') return;
    const p = room.players[socket.id];
    p.x = Math.max(0, Math.min(3000, pos.x));
    p.y = Math.max(0, Math.min(2000, pos.y));
    socket.to(currentRoom).emit('playerMoved', { id: socket.id, x: p.x, y: p.y });
  });

  socket.on('kill', (targetId) => {
    const room = rooms[currentRoom];
    if (!room || room.state !== 'playing') return;
    const me = room.players[socket.id];
    const target = room.players[targetId];
    if (!me || !target || me.role !== 'impostor' || !me.alive || !target.alive) return;
    if (target.role === 'impostor') return;
    if (Date.now() - me.lastKill < KILL_COOLDOWN) return;
    if (Math.hypot(me.x - target.x, me.y - target.y) > KILL_RANGE) return;
    me.lastKill = Date.now();
    target.alive = false;
    io.to(currentRoom).emit('killed', { killer: socket.id, victim: targetId, x: target.x, y: target.y });
    checkWin(currentRoom);
  });

  socket.on('report', () => {
    const room = rooms[currentRoom];
    if (!room || room.state !== 'playing') return;
    const me = room.players[socket.id];
    if (!me || !me.alive) return;
    room.state = 'meeting';
    room.votes = {};
    io.to(currentRoom).emit('meetingStarted', {
      caller: me.name,
      seconds: room.settings.meetingSeconds,
      players: publicPlayers(room)
    });
    const code = currentRoom;
    clearTimeout(room.meetingTimer);
    room.meetingTimer = setTimeout(() => endMeeting(code), room.settings.meetingSeconds * 1000);
  });

  socket.on('vote', (target) => {
    const room = rooms[currentRoom];
    if (!room || room.state !== 'meeting') return;
    const me = room.players[socket.id];
    if (!me || !me.alive || room.votes[socket.id]) return;
    if (target !== 'skip' && (!room.players[target] || !room.players[target].alive)) return;
    room.votes[socket.id] = target;
    io.to(currentRoom).emit('voteCast', { voter: socket.id });
    const aliveCount = Object.values(room.players).filter(p => p.alive).length;
    if (Object.keys(room.votes).length >= aliveCount) {
      clearTimeout(room.meetingTimer);
      endMeeting(currentRoom);
    }
  });

  socket.on('signal', (data) => {
    io.to(data.to).emit('signal', { from: socket.id, signal: data.signal });
  });

  socket.on('disconnect', () => {
    const room = rooms[currentRoom];
    if (!room) return;
    delete room.players[socket.id];
    socket.to(currentRoom).emit('playerLeft', socket.id);
    const ids = Object.keys(room.players);
    if (ids.length === 0) { clearTimeout(room.meetingTimer); delete rooms[currentRoom]; return; }
    if (room.host === socket.id) room.host = ids[0];
    sendLobby(currentRoom);
    checkWin(currentRoom);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('Game running on port ' + PORT));