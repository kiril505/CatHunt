// Cat Hunt — публичный сервер комнат и WebSocket relay.
// Совместим с Render / Railway / VPS: PORT задаёт платформа.
const http = require('node:http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const MAX_PLAYERS = 12;
// Ночное расписание по времени Украины. Можно переопределить переменными окружения.
const TIME_ZONE = process.env.TIME_ZONE || 'Europe/Kyiv';
const OPEN_HOUR = Math.max(0, Math.min(23, Number(process.env.OPEN_HOUR ?? 0)));
const CLOSE_HOUR = Math.max(1, Math.min(24, Number(process.env.CLOSE_HOUR ?? 24)));
const rooms = new Map();
let nextId = 1;

function kyivClock() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0);
  return { hour, minute, total: hour * 60 + minute };
}
function scheduleInfo() {
  const now = kyivClock();
  const openAt = OPEN_HOUR * 60;
  const closeAt = CLOSE_HOUR * 60;
  const isOpen = openAt < closeAt
    ? now.total >= openAt && now.total < closeAt
    : now.total >= openAt || now.total < closeAt;
  const next = isOpen ? closeAt : openAt;
  let minutes = (next - now.total + 1440) % 1440;
  if (minutes === 0) minutes = 1440;
  return {
    open: isOpen, timezone: TIME_ZONE, openHour: OPEN_HOUR, closeHour: CLOSE_HOUR,
    localTime: `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`,
    minutesToChange: minutes,
    message: isOpen
      ? `Серверы работают. Ночное закрытие в ${String(CLOSE_HOUR).padStart(2, '0')}:00 по Киеву.`
      : `Серверы закрыты на ночь. Откроются в ${String(OPEN_HOUR).padStart(2, '0')}:00 по Киеву.`
  };
}
function rejectIfClosed(ws) {
  const schedule = scheduleInfo();
  if (schedule.open) return false;
  send(ws, { t: 'maintenance', ...schedule });
  return true;
}
function closeRoomsForNight() {
  const schedule = scheduleInfo();
  if (schedule.open) return;
  for (const ws of wss.clients) {
    send(ws, { t: 'maintenance', ...schedule });
    // Даём клиенту время получить сообщение и вернуться в лобби.
    setTimeout(() => { if (ws.readyState === WebSocket.OPEN) ws.close(1001, 'Cat Hunt night hours'); }, 1500);
  }
  rooms.clear();
}

const server = http.createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  if (path === '/' || path === '/health' || path === '/status') {
    const schedule = scheduleInfo();
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, service: 'Cat Hunt server', rooms: rooms.size, ...schedule }));
  }
  if (path === '/rooms') {
    const schedule = scheduleInfo();
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(schedule.open ? publicRooms() : { available: false, ...schedule, rooms: [] }));
  }
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'not_found' }));
});

const wss = new WebSocketServer({ server, maxPayload: 1024 * 1024 }); // accepts /ws and legacy root URLs
const makeCode = () => {
  let value;
  do value = Math.random().toString(36).slice(2, 6).toUpperCase();
  while (rooms.has(value));
  return value;
};
const send = (ws, data) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
};
const broadcast = (room, data, exceptId = null) => {
  for (const [id, peer] of room.players) if (id !== exceptId) send(peer, data);
};
const roomInfo = room => ({ code: room.code, name: room.name, diff: room.diff, n: room.players.size, max: room.max, started: room.started });
function publicRooms() {
  return [...rooms.values()]
    .filter(room => room.public && !room.started && room.players.size < room.max)
    .map(roomInfo);
}
function leave(ws) {
  const room = rooms.get(ws.room);
  if (!room) { ws.room = null; return; }
  room.players.delete(ws.id);
  ws.room = null;
  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.host === ws.id) room.host = room.players.keys().next().value;
  broadcast(room, { t: 'left', id: ws.id, host: room.host, n: room.players.size });
}

wss.on('connection', ws => {
  ws.id = nextId++;
  // Не закрываем handshake сразу: клиент должен успеть показать сообщение о ночном расписании.
  if (!scheduleInfo().open) send(ws, { t: 'maintenance', ...scheduleInfo() });
  ws.isAlive = true;
  ws.room = null;
  send(ws, { t: 'hello', id: ws.id });
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { t: 'err', msg: 'Некорректный запрос' }); }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

    if (msg.t === 'status') return send(ws, { t: 'schedule', ...scheduleInfo() });
    if (rejectIfClosed(ws)) return;
    if (msg.t === 'list') return send(ws, { t: 'list', rooms: publicRooms() });

    if (msg.t === 'create') {
      leave(ws);
      const requestedMax = Number(msg.max);
      const max = Math.max(1, Math.min(MAX_PLAYERS, Number.isFinite(requestedMax) ? Math.trunc(requestedMax) : MAX_PLAYERS));
      const room = {
        code: makeCode(),
        name: String(msg.name || 'Комната').trim().slice(0, 24) || 'Комната',
        public: !!msg.pub,
        diff: Math.max(0, Math.min(2, Number(msg.diff) | 0)),
        max, host: ws.id, players: new Map([[ws.id, ws]]), started: false,
      };
      rooms.set(room.code, room);
      ws.room = room.code;
      ws.skin = Number(msg.skin) || 0;
      ws.nick = String(msg.nick || 'Игрок').trim().slice(0, 16) || 'Игрок';
      return send(ws, { t: 'joined', room: roomInfo(room), host: room.host, me: ws.id,
        players: [{ id: ws.id, nick: ws.nick, skin: ws.skin }] });
    }

    if (msg.t === 'join') {
      const room = rooms.get(String(msg.code || '').trim().toUpperCase());
      if (!room) return send(ws, { t: 'err', msg: 'Комната не найдена' });
      if (room.started) return send(ws, { t: 'err', msg: 'Игра уже началась' });
      if (room.players.size >= room.max && !room.players.has(ws.id)) return send(ws, { t: 'err', msg: `Комната полная (${room.max}/${room.max})` });
      if (ws.room === room.code) {
        const players = [...room.players.values()].map(peer => ({ id: peer.id, nick: peer.nick, skin: peer.skin }));
        return send(ws, { t: 'joined', room: roomInfo(room), host: room.host, me: ws.id, players });
      }
      leave(ws);
      room.players.set(ws.id, ws);
      ws.room = room.code;
      ws.skin = Number(msg.skin) || 0;
      ws.nick = String(msg.nick || 'Игрок').trim().slice(0, 16) || 'Игрок';
      const players = [...room.players.values()].map(peer => ({ id: peer.id, nick: peer.nick, skin: peer.skin }));
      send(ws, { t: 'joined', room: roomInfo(room), host: room.host, me: ws.id, players });
      return broadcast(room, { t: 'player', id: ws.id, nick: ws.nick, skin: ws.skin, n: room.players.size }, ws.id);
    }

    const room = rooms.get(ws.room);
    if (!room || !room.players.has(ws.id)) return;
    if (msg.t === 'skin') {
      ws.skin = Number(msg.skin) || 0;
      return broadcast(room, { t: 'skin', id: ws.id, skin: ws.skin }, ws.id);
    }
    if (msg.t === 'start' && room.host === ws.id && !room.started) {
      room.started = true;
      return broadcast(room, { t: 'start', diff: Math.max(0, Math.min(2, Number(msg.diff) | 0)),
        story: Number(msg.story) | 0, seed: (Math.random() * 2 ** 31) | 0,
        n: room.players.size, ids: [...room.players.keys()] });
    }
    // Игровые события ретранслируются всем участникам комнаты, кроме отправителя.
    if (['pos', 'key', 'revive', 'snap', 'stage', 'gen', 'atk', 'hit', 'story', 'ev', 'act', 'sync'].includes(msg.t)) {
      msg.from = ws.id;
      return broadcast(room, msg, ws.id);
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

// Проверяем расписание регулярно. На бесплатном хостинге, который засыпает,
// расписание также проверяется при каждом новом подключении/запросе.
const scheduleTimer = setInterval(() => {
  if (!scheduleInfo().open) closeRoomsForNight();
}, 15000);

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
wss.on('close', () => { clearInterval(heartbeat); clearInterval(scheduleTimer); });
server.listen(PORT, '0.0.0.0', () => console.log(`Cat Hunt server listening on ${PORT}`));
