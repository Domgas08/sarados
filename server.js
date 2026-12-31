'use strict';
// Šaradų serveris: be išorinių priklausomybių (tik Node.js).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PASSWORD = process.env.SARADOS_PASSWORD || '';
if (!PASSWORD) {
  console.error('Trūksta SARADOS_PASSWORD (slaptažodžio) – serveris nepaleistas.');
  process.exit(1);
}
fs.mkdirSync(DATA, { recursive: true });

// ---------- Failai ----------
const file = (name) => path.join(DATA, name);
function readJson(p, fallback) {
  if (!fs.existsSync(p)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    // Sugadinto failo neperrašome – pasidedame į šalį.
    fs.renameSync(p, `${p}.sugadintas-${Date.now()}`);
    console.error(`Nepavyko perskaityti ${p}: ${e.message}`);
    return fallback;
  }
}
function writeJson(p, value) {
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(value, null, 1));
  fs.renameSync(`${p}.tmp`, p);
}

let secret = readJson(file('secret.json'), null);
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  writeJson(file('secret.json'), secret);
}

const newId = () => crypto.randomBytes(6).toString('hex');
let topics = readJson(file('temos.json'), null);
if (!topics) {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'temos.json'), 'utf8'));
  topics = seed.map((t) => ({ id: newId(), ...t }));
  writeJson(file('temos.json'), topics);
}

// ---------- Žaidimo būsena ----------
const DEFAULT_SETTINGS = {
  topicIds: [], timer: true, seconds: 60, timerScope: 'word', wordsPerTurn: 1, rounds: 3,
};
const emptyGame = (players = [], settings = DEFAULT_SETTINGS, used = []) => ({
  phase: 'lobby', // lobby | ready | acting | judge | finished
  settings, used,
  players: players.map((p) => ({ id: p.id, name: p.name, turns: 0 })),
  currentId: null, word: null, wordId: 0, wordsDone: 0, turnNo: 0,
  revealed: false, timeUp: false, paused: false, reshuffled: false,
  remaining: 0, endsAt: null, history: [],
});

class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };

const clampInt = (v, min, max, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(`${name}: įvesk skaičių nuo ${min} iki ${max}.`);
  return n;
};
function cleanSettings(s) {
  if (!s || typeof s !== 'object') fail('Trūksta nustatymų.');
  const ids = new Set(topics.map((t) => t.id));
  return {
    topicIds: (Array.isArray(s.topicIds) ? s.topicIds : []).filter((id) => ids.has(id)),
    timer: Boolean(s.timer),
    seconds: clampInt(s.seconds, 5, 900, 'Laikas sekundėmis'),
    timerScope: s.timerScope === 'turn' ? 'turn' : 'word',
    wordsPerTurn: clampInt(s.wordsPerTurn, 0, 50, 'Žodžių skaičius'),
    rounds: clampInt(s.rounds, 0, 50, 'Ėjimų skaičius'),
  };
}

// ---------- Kambariai ----------
// Kiekviename kambaryje vyksta atskiras žaidimas; temos ir slaptažodis bendri.
const ROOM_COUNT = 2;

function createRoom(id) {
  // Pirmas kambarys naudoja senąjį failą, todėl ankstesnis žaidimas išlieka.
  const saveFile = file(id === 1 ? 'zaidimas.json' : `zaidimas-${id}.json`);
  let game = readJson(saveFile, null) || emptyGame();

  let timeout = null;
  function armTimer() {
    clearTimeout(timeout);
    if (game.endsAt === null) return;
    timeout = setTimeout(() => {
      game.endsAt = null;
      game.remaining = 0;
      game.timeUp = true;
      game.phase = 'judge';
      commit();
    }, Math.max(0, game.endsAt - Date.now()));
  }
  function runTimer(ms) {
    if (!game.settings.timer) return;
    game.remaining = ms;
    game.endsAt = Date.now() + ms;
    armTimer();
  }
  function stopTimer() {
    if (game.endsAt !== null) game.remaining = Math.max(0, game.endsAt - Date.now());
    game.endsAt = null;
    clearTimeout(timeout);
  }

  function wordPool() {
    const pool = new Map();
    for (const t of topics) {
      if (!game.settings.topicIds.includes(t.id)) continue;
      for (const w of t.words) if (!pool.has(w)) pool.set(w, { word: w, topic: t.name, color: topics.indexOf(t) });
    }
    return [...pool.values()];
  }
  function drawWord() {
    const pool = wordPool();
    if (!pool.length) fail('Pasirinktose temose nėra žodžių.');
    let used = new Set(game.used);
    let free = pool.filter((w) => !used.has(w.word));
    if (!free.length) {
      // Visi žodžiai panaudoti – maišome iš naujo.
      const inPool = new Set(pool.map((w) => w.word));
      game.used = game.used.filter((w) => !inPool.has(w));
      game.reshuffled = true;
      free = pool.filter((w) => w.word !== game.word?.word);
      if (!free.length) free = pool;
    }
    game.word = free[crypto.randomInt(free.length)];
    game.used.push(game.word.word);
    game.wordId += 1;
    game.revealed = false;
  }

  const player = (id) => game.players.find((p) => p.id === id);
  function record(result) {
    game.history.push({
      id: game.wordId, word: game.word.word, topic: game.word.topic,
      playerId: game.currentId, playerName: player(game.currentId)?.name || '?', turn: game.turnNo, result,
    });
  }
  // Kitas vaidina tas, kuris vaidino mažiausiai kartų (lygiųjų atveju – pagal eilę).
  function advance() {
    stopTimer();
    const { rounds } = game.settings;
    const waiting = game.players.filter((p) => !rounds || p.turns < rounds);
    Object.assign(game, { word: null, revealed: false, timeUp: false, paused: false, wordsDone: 0 });
    if (!waiting.length) {
      game.phase = 'finished';
      game.currentId = null;
      return;
    }
    const min = Math.min(...waiting.map((p) => p.turns));
    game.currentId = waiting.find((p) => p.turns === min).id;
    game.phase = 'ready';
  }
  function endTurn() {
    const p = player(game.currentId);
    if (p) p.turns += 1;
    advance();
  }

  const inPhase = (...phases) => phases.includes(game.phase);
  // Apsauga nuo dvigubo paspaudimo: veiksmas galioja tik tam žodžiui, kurį matė žmogus.
  const sameWord = (a) => a.wordId === game.wordId;

  const actions = {
    addPlayer(a) {
      const name = String(a.name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!name) fail('Įrašyk vardą.');
      if (game.players.length >= 40) fail('Žaidėjų jau per daug.');
      if (game.players.some((p) => p.name.toLocaleLowerCase('lt') === name.toLocaleLowerCase('lt'))) fail(`Žaidėjas „${name}“ jau yra.`);
      const turns = game.players.length ? Math.min(...game.players.map((p) => p.turns)) : 0;
      game.players.push({ id: newId(), name, turns });
    },
    removePlayer(a) {
      if (inPhase('acting', 'judge') && a.id === game.currentId) fail('Pirma užbaik šio žaidėjo ėjimą.');
      game.players = game.players.filter((p) => p.id !== a.id);
      if (game.phase === 'ready' && (a.id === game.currentId || !game.players.length)) advance();
    },
    settings(a) {
      if (inPhase('lobby')) game.settings = cleanSettings(a.settings);
    },
    start(a) {
      if (!inPhase('lobby')) return;
      game.settings = cleanSettings(a.settings);
      if (game.players.length < 2) fail('Pridėk bent du žaidėjus.');
      if (!wordPool().length) fail('Pasirink bent vieną temą, kurioje yra žodžių.');
      advance();
    },
    pickPlayer(a) {
      if (inPhase('ready') && player(a.id)) game.currentId = a.id;
    },
    startTurn() {
      if (!inPhase('ready')) return;
      drawWord();
      game.turnNo += 1;
      game.phase = 'acting';
      runTimer(game.settings.seconds * 1000);
    },
    pause() {
      if (!inPhase('acting') || !game.settings.timer) return;
      if (game.paused) { game.paused = false; runTimer(game.remaining); }
      else { stopTimer(); game.paused = true; }
    },
    reveal(a) {
      if (!inPhase('acting', 'judge') || !sameWord(a)) return;
      stopTimer();
      Object.assign(game, { phase: 'judge', revealed: true, paused: false });
    },
    skip(a) {
      if (!inPhase('acting') || !sameWord(a)) return;
      if (!wordPool().length) fail('Pasirinktose temose nebėra žodžių.');
      record('skip');
      drawWord();
    },
    judge(a) {
      if (!inPhase('acting', 'judge') || !sameWord(a)) return;
      stopTimer();
      record(a.ok ? 'yes' : 'no');
      game.wordsDone += 1;
      const { wordsPerTurn, timer, timerScope, seconds } = game.settings;
      const wholeTurn = timer && timerScope === 'turn';
      if ((wordsPerTurn && game.wordsDone >= wordsPerTurn) || (wholeTurn && game.remaining <= 0) || !wordPool().length) return endTurn();
      drawWord();
      Object.assign(game, { phase: 'acting', timeUp: false, paused: false });
      runTimer(wholeTurn ? game.remaining : seconds * 1000);
    },
    endTurn(a) {
      if (!inPhase('acting', 'judge') || !sameWord(a)) return;
      record('skip');
      endTurn();
    },
    fix(a) {
      const entry = game.history.find((x) => x.id === a.id);
      if (entry) entry.result = entry.result === 'yes' ? 'no' : 'yes';
    },
    finish() {
      if (inPhase('lobby', 'finished')) return;
      if (inPhase('acting', 'judge')) record('skip');
      stopTimer();
      Object.assign(game, { phase: 'finished', word: null, currentId: null, revealed: false, timeUp: false, paused: false });
    },
    newGame() {
      stopTimer();
      game = emptyGame(game.players, game.settings, game.used);
    },
  };

  // Tiesioginis ryšys (SSE)
  const clients = new Set();
  function view(role) {
    const remaining = game.endsAt !== null ? Math.max(0, game.endsAt - Date.now()) : game.remaining;
    const lastTurn = game.phase === 'ready' || game.phase === 'finished' ? game.turnNo : null;
    return {
      phase: game.phase, settings: game.settings,
      players: game.players.map((p) => ({
        ...p, score: game.history.filter((x) => x.playerId === p.id && x.result === 'yes').length,
      })),
      currentId: game.currentId, wordId: game.wordId, wordsDone: game.wordsDone, turnNo: game.turnNo,
      revealed: game.revealed, timeUp: game.timeUp, paused: game.paused, reshuffled: game.reshuffled,
      history: game.history, lastTurn,
      topic: game.word?.topic || null, color: game.word?.color ?? 0,
      // Vedėjo ekraną mato visi, todėl žodis jam siunčiamas tik jį atskleidus.
      word: game.word && (role === 'ekranas' || game.revealed) ? game.word.word : null,
      timer: { remaining, running: game.endsAt !== null },
      screens: [...clients].filter((c) => c.role === 'ekranas').length,
    };
  }
  const push = (c) => c.res.write(`data: ${JSON.stringify(view(c.role))}\n\n`);
  const broadcast = () => clients.forEach(push);
  function commit() {
    writeJson(saveFile, game);
    broadcast();
  }

  armTimer();
  return {
    view,
    act(a) {
      if (!Object.hasOwn(actions, a.type)) fail('Nežinomas veiksmas.');
      actions[a.type](a);
      commit();
    },
    connect(client) { clients.add(client); broadcast(); },
    disconnect(client) { clients.delete(client); broadcast(); },
    ping() { clients.forEach((c) => c.res.write('event: ping\ndata: 1\n\n')); },
    summary: () => ({ id, phase: game.phase, players: game.players.length }),
  };
}
const rooms = new Map(Array.from({ length: ROOM_COUNT }, (_, i) => [String(i + 1), createRoom(i + 1)]));
setInterval(() => rooms.forEach((r) => r.ping()), 10000).unref();

// ---------- Prisijungimas ----------
const WEEK = 7 * 24 * 3600;
const sign = (exp) => crypto.createHmac('sha256', secret + PASSWORD).update(String(exp)).digest('hex');
const safeEqual = (a, b) => {
  const h = (x) => crypto.createHash('sha256').update(x).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
function loggedIn(req) {
  const m = /(?:^|;\s*)sarados=(\d+)\.([0-9a-f]+)/.exec(req.headers.cookie || '');
  return Boolean(m && Number(m[1]) > Date.now() / 1000 && safeEqual(m[2], sign(m[1])));
}
const failures = new Map();
setInterval(() => failures.clear(), 10 * 60 * 1000).unref();

// ---------- HTTP ----------
const PAGES = {
  '/': 'index.html', '/temos': 'temos.html',
  '/stilius.css': 'stilius.css', '/bendra.js': 'bendra.js', '/index.js': 'index.js',
  '/vedejas.js': 'vedejas.js', '/ekranas.js': 'ekranas.js', '/temos.js': 'temos.js',
};
const ROOM_PAGES = { vedejas: 'vedejas.html', ekranas: 'ekranas.html' };
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

// Prie stilių ir scenarijų adresų pridedama versija (/index.js?v=…), kad po atnaujinimo
// naršyklė ar Cloudflare nepateiktų senų failų kartu su nauju puslapiu.
const publicFile = (name) => fs.readFileSync(path.join(__dirname, 'public', name), 'utf8');
const ASSETS = Object.values(PAGES).filter((name) => !name.endsWith('.html'));
const VERSION = crypto.createHash('sha256').update(ASSETS.map(publicFile).join('\n')).digest('hex').slice(0, 12);
const withVersions = (text) => text.replace(/(["'])\/([a-z]+\.(?:js|css))\1/g,
  (match, quote, name) => (ASSETS.includes(name) ? `${quote}/${name}?v=${VERSION}${quote}` : match));

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) fail('Netinkama užklausa.');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1e6) fail('Per daug duomenų.');
    chunks.push(c);
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('Netinkama užklausa.'); }
  if (!parsed || typeof parsed !== 'object') fail('Netinkama užklausa.');
  return parsed;
}

function saveTopic(a) {
  const name = String(a.name || '').trim().slice(0, 60);
  if (!name) fail('Įrašyk temos pavadinimą.');
  if (topics.some((t) => t.id !== a.id && t.name.toLocaleLowerCase('lt') === name.toLocaleLowerCase('lt'))) fail(`Tema „${name}“ jau yra.`);
  const words = [...new Set((Array.isArray(a.words) ? a.words : [])
    .map((w) => String(w).trim().replace(/\s+/g, ' ').slice(0, 120)).filter(Boolean))].slice(0, 5000);
  let topic = topics.find((t) => t.id === a.id);
  if (topic) Object.assign(topic, { name, words });
  else {
    topic = { id: newId(), group: 'Mano temos', name, words };
    topics.push(topic);
  }
  writeJson(file('temos.json'), topics);
  return topic;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = `${req.method} ${url.pathname}`;

  // Senosios nuorodos be kambario numerio veda į pirmą kambarį.
  if (route === 'GET /vedejas' || route === 'GET /ekranas') {
    res.writeHead(302, { Location: `/1${url.pathname}` });
    return res.end();
  }
  // Kambario puslapiai: /1/vedejas, /1/ekranas, /2/vedejas, /2/ekranas
  const [, roomId, roomPage] = /^\/(\d+)\/(vedejas|ekranas)$/.exec(url.pathname) || [];
  const name = rooms.has(roomId) ? ROOM_PAGES[roomPage] : Object.hasOwn(PAGES, url.pathname) && PAGES[url.pathname];
  if (req.method === 'GET' && name) {
    res.writeHead(200, {
      'Content-Type': `${TYPES[path.extname(name)]}; charset=utf-8`,
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(withVersions(publicFile(name)));
  }
  if (route === 'GET /sveikata') return send(res, 200, { ok: true });
  if (route === 'POST /api/prisijungti') {
    const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
    if ((failures.get(ip) || 0) >= 10) return send(res, 429, { error: 'Per daug bandymų. Palauk 10 minučių.' });
    const { password } = await body(req);
    if (!safeEqual(String(password || ''), PASSWORD)) {
      failures.set(ip, (failures.get(ip) || 0) + 1);
      return send(res, 403, { error: 'Neteisingas slaptažodis.' });
    }
    const exp = Math.floor(Date.now() / 1000) + WEEK;
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `sarados=${exp}.${sign(exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${WEEK}${secure}`);
    return send(res, 200, { ok: true });
  }

  if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Puslapis nerastas.' });
  if (!loggedIn(req)) return send(res, 401, { error: 'Reikia prisijungti.' });
  const role = url.searchParams.get('role') === 'ekranas' ? 'ekranas' : 'vedejas';

  const room = rooms.get(url.searchParams.get('kambarys'));
  if (!room && ['/api/busena', '/api/srautas', '/api/veiksmas'].includes(url.pathname)) return send(res, 404, { error: 'Tokio kambario nėra.' });

  switch (route) {
    case 'GET /api/kambariai': return send(res, 200, [...rooms.values()].map((r) => r.summary()));
    case 'GET /api/busena': return send(res, 200, room.view(role));
    case 'GET /api/srautas': {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no',
      });
      const client = { res, role };
      room.connect(client);
      req.on('close', () => room.disconnect(client));
      return undefined;
    }
    case 'POST /api/veiksmas': {
      room.act(await body(req));
      return send(res, 200, { ok: true });
    }
    case 'GET /api/temos': return send(res, 200, topics);
    case 'POST /api/temos': return send(res, 200, saveTopic(await body(req)));
    case 'POST /api/temos/trinti': {
      const { id } = await body(req);
      topics = topics.filter((t) => t.id !== id);
      writeJson(file('temos.json'), topics);
      return send(res, 200, { ok: true });
    }
    default: return send(res, 404, { error: 'Nerasta.' });
  }
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!(e instanceof UserError)) console.error(e);
    if (res.headersSent) return res.end();
    return send(res, e instanceof UserError ? 400 : 500, { error: e instanceof UserError ? e.message : 'Serverio klaida.' });
  });
}).listen(PORT, () => console.log(`Šarados veikia: http://localhost:${PORT}`));

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
