const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const rooms = {};
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ecf0f1', '#fd79a8', '#a0522d'];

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
    out[id] = { id: id, name: p.name, color: p.color, x: p.x, y: p.y };
  }
  return out;
}

io.on('connection', (socket) => {
  let currentRoom = null;

  function joinRoom(code, name) {
    const room = rooms[code];
    const color = COLORS[Object.keys(room.players).length % COLORS.length];
    room.players[socket.id] = {
      name: String(name || 'Player').slice(0, 12),
      color: color,
      x: 400 + Math.random() * 100,
      y: 300 + Math.random() * 100
    };
    currentRoom = code;
    socket.join(code);
    socket.emit('joined', { code: code, id: socket.id, players: publicPlayers(room) });
    const me = room.players[socket.id];
    socket.to(code).emit('playerJoined', { id: socket.id, name: me.name, color: color, x: me.x, y: me.y });
  }

  socket.on('create', (name) => {
    const code = makeCode();
    rooms[code] = { players: {}, host: socket.id };
    joinRoom(code, name);
  });

  socket.on('join', (data) => {
    const code = String(data.code || '').toUpperCase();
    if (!rooms[code]) {
      socket.emit('errorMsg', 'Room not found');
      return;
    }
    if (Object.keys(rooms[code].players).length >= 10) {
      socket.emit('errorMsg', 'Room is full');
      return;
    }
    joinRoom(code, data.name);
  });

  socket.on('move', (pos) => {
    const room = rooms[currentRoom];
    if (!room || !room.players[socket.id]) return;
    const p = room.players[socket.id];
    p.x = Math.max(20, Math.min(1180, pos.x));
    p.y = Math.max(20, Math.min(780, pos.y));
    socket.to(currentRoom).emit('playerMoved', { id: socket.id, x: p.x, y: p.y });
  });

  socket.on('signal', (data) => {
    io.to(data.to).emit('signal', { from: socket.id, signal: data.signal });
  });

  socket.on('disconnect', () => {
    const room = rooms[currentRoom];
    if (!room) return;
    delete room.players[socket.id];
    socket.to(currentRoom).emit('playerLeft', socket.id);
    if (Object.keys(room.players).length === 0) delete rooms[currentRoom];
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('Game running on port ' + PORT));