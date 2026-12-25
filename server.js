import http from 'http';
import fs from 'fs';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import path from 'path';
import { WebSocketServer } from 'ws';
import { ROUND, HOLE, EAT_R, G, power, buildWorld, key, pullDir, lost } from './shared.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MAX_LOOSE = 320;
const TIME_SCALE = Number(process.env.TIME_SCALE || 1);   // samo za testiranje

const FILES = {
  '/': ['index.html', 'text/html'],
  '/shared.js': ['shared.js', 'text/javascript'],
  '/three.js': ['node_modules/three/build/three.module.js', 'text/javascript'],
};
const cache = {};
const server = http.createServer((req, res) => {
  const f = FILES[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  cache[f[0]] ||= zlib.gzipSync(fs.readFileSync(path.join(DIR, f[0])));
  res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Content-Encoding': 'gzip', 'Access-Control-Allow-Origin': '*' });
  res.end(cache[f[0]]);
});
const wss = new WebSocketServer({ server, maxPayload: 2048, perMessageDeflate: false });

let blocks, grid, loose, phase, t, timer, nextId = 1, results = [];
const players = new Map();

function reset() {
  blocks = buildWorld().map(([x, y, z, c, s], id) => ({ id, x, y, z, c, s, state: 0 }));  // 0 stoji, 1 leti, 2 nestala
  grid = new Map(blocks.map(b => [key(b.x, b.y, b.z), b]));
  loose = new Set(); t = 0;
}
const worldMsg = () => ({ type: 'world', blocks: blocks.map(b => [b.x, b.y, b.z, b.c, b.state]) });
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const all = o => { const s = JSON.stringify(o); for (const p of players.values()) p.ws.readyState === 1 && p.ws.send(s); };

function detach(b, out) {
  b.state = 1; grid.delete(key(b.x, b.y, b.z)); loose.add(b);
  b.px = b.x + .5; b.py = b.y + .5; b.pz = b.z + .5;
  b.vx = (Math.random() - .5) * 2; b.vy = 1 + Math.random() * 2; b.vz = (Math.random() - .5) * 2;
  out.push(b.id);
}

const N = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
function breakUp() {
  const p = power(t), out = [];
  const cand = [];
  for (const b of grid.values()) if (b.s > 0 && p * (1 + Math.max(0, b.y) * .05) > b.s) cand.push(b);
  for (let i = 0; i < 4 && cand.length && loose.size < MAX_LOOSE; i++)
    detach(cand.splice(Math.random() * cand.length | 0, 1)[0], out);
  // kocke koje više ništa ne drži također otpadaju
  const seen = new Set(), stack = [];
  for (const b of grid.values()) if (b.y === -1) { seen.add(b); stack.push(b); }
  while (stack.length) {
    const b = stack.pop();
    for (const [dx, dy, dz] of N) {
      const n = grid.get(key(b.x + dx, b.y + dy, b.z + dz));
      if (n && !seen.has(n)) { seen.add(n); stack.push(n); }
    }
  }
  for (const b of [...grid.values()]) if (!seen.has(b) && loose.size < MAX_LOOSE) detach(b, out);
  if (out.length) all({ type: 'detach', ids: out });
}

function physics(dt) {
  const p = power(t), gone = [], cells = new Map();
  const solid = (x, y, z) => grid.has(key(Math.floor(x), Math.floor(y), Math.floor(z)));
  for (const b of loose) {
    let dx = HOLE.x - b.px, dy = HOLE.y - b.py, dz = HOLE.z - b.pz;
    const d = Math.hypot(dx, dy, dz);
    if (d < EAT_R || b.py < -30) { b.state = 2; loose.delete(b); gone.push(b.id); continue; }
    const far = Math.hypot(b.px, b.pz) > 30 || b.py > 20;   // izvan otoka ubrzava prema rupi
    const u = far ? [dx / d, dy / d, dz / d] : pullDir(b.px, b.py, b.pz);
    const a = far ? p * 3 + 20 : p;
    b.vx += (u[0] * a - dz / d * 3) * dt;            // privlačenje + vrtlog
    b.vy += (u[1] * a - (far ? 0 : G * .4)) * dt;
    b.vz += (u[2] * a + dx / d * 3) * dt;
    b.vx *= .99; b.vy *= .99; b.vz *= .99;
    const nx = b.px + b.vx * dt, ny = b.py + b.vy * dt, nz = b.pz + b.vz * dt;
    if (solid(nx + Math.sign(b.vx) * .45, b.py, b.pz)) b.vx *= -.4; else b.px = nx;
    if (solid(b.px, ny + Math.sign(b.vy) * .45, b.pz)) { b.vy *= -.35; b.vx *= .9; b.vz *= .9; } else b.py = ny;
    if (solid(b.px, b.py, nz + Math.sign(b.vz) * .45)) b.vz *= -.4; else b.pz = nz;
    const k = key(Math.floor(b.px), Math.floor(b.py), Math.floor(b.pz));
    const o = cells.get(k);
    if (o) {                                          // sudar dviju letećih kocaka
      let ex = b.px - o.px, ey = b.py - o.py, ez = b.pz - o.pz;
      const l = Math.hypot(ex, ey, ez) || 1;
      if (l < 1) {
        const f = (1 - l) * 4 / l;
        b.vx += ex * f; b.vy += ey * f; b.vz += ez * f;
        o.vx -= ex * f; o.vy -= ey * f; o.vz -= ez * f;
      }
    } else cells.set(k, b);
  }
  if (gone.length) all({ type: 'gone', ids: gone });
}

function spawn(p) {
  p.x = Math.random() * 2.4 - 1.2; p.z = Math.random() * 6 - 3; p.y = .1;      // na cesti u sredini
  p.alive = true; p.survived = 0;
  send(p.ws, { type: 'spawn', x: p.x, y: p.y, z: p.z });
}
function die(p) {
  if (!p.alive) return;
  p.alive = false; p.survived = t;
  all({ type: 'died', id: p.id, name: p.name });
}
function toLobby() {
  phase = 'lobby'; reset(); all(worldMsg());
  for (const p of players.values()) spawn(p);
}
function endRound() {
  phase = 'end'; timer = 10;
  results = [...players.values()].filter(p => p.inRound)
    .map(p => ({ name: p.name, alive: p.alive, time: Math.round(p.alive ? t : p.survived) }))
    .sort((a, b) => b.time - a.time);
  all({ type: 'results', results });
}

wss.on('connection', ws => {
  let p = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'join' && !p) {
      const colors = [0xff5252, 0x40a9ff, 0xffd23f, 0x7ee06a, 0xc77dff, 0xff9f43, 0x3ee6d0, 0xff7ac6];
      const id = nextId++;
      p = { id, ws, name: String(m.name || 'Igrač').slice(0, 14), color: colors[(id - 1) % colors.length],
            x: 0, y: 0, z: 0, yaw: 0, hold: 0, alive: false, inRound: false, survived: 0, pushAt: 0 };
      players.set(id, p);
      send(ws, { type: 'welcome', id });
      send(ws, worldMsg());
      if (phase === 'lobby' || phase === 'count') spawn(p);
    } else if (!p) return;
    else if (m.type === 'pos') {
      if (![m.x, m.y, m.z, m.yaw].every(Number.isFinite)) return;
      Object.assign(p, { x: m.x, y: m.y, z: m.z, yaw: m.yaw, hold: m.hold ? 1 : 0 });
    } else if (m.type === 'start' && phase === 'lobby') { phase = 'count'; timer = 5; }
    else if (m.type === 'dead') { if (phase === 'play') die(p); else if (p.alive) spawn(p); }
    else if (m.type === 'push' && p.alive && Date.now() - p.pushAt > 1200) {
      p.pushAt = Date.now();
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      for (const o of players.values()) {
        if (o === p || !o.alive) continue;
        const dx = o.x - p.x, dz = o.z - p.z, d = Math.hypot(dx, dz);
        if (d < 2.2 && Math.abs(o.y - p.y) < 1.6 && (d < .7 || (dx * fx + dz * fz) / d > .4))
          send(o.ws, { type: 'pushed', x: fx * 11, z: fz * 11, by: p.name });
      }
    }
  });
  ws.on('close', () => p && players.delete(p.id));
  ws.on('error', () => {});
});

reset(); phase = 'lobby';
let last = Date.now(), breakAcc = 0, netAcc = 0;
setInterval(() => {
  const now = Date.now(), dt = Math.min(.1, (now - last) / 1000); last = now;
  if (!players.size) { if (phase !== 'lobby' || t || loose.size) { phase = 'lobby'; reset(); } return; }
  if (phase === 'count' && (timer -= dt) <= 0) {
    phase = 'play'; reset(); all(worldMsg());
    for (const p of players.values()) { p.inRound = true; spawn(p); }
  } else if (phase === 'play') {
    t += dt * TIME_SCALE;
    if ((breakAcc += dt * TIME_SCALE) > .25) { breakAcc = 0; breakUp(); }
    physics(dt);
    for (const p of players.values())
      if (p.alive && lost(p.x, p.y, p.z)) die(p);
    const alive = [...players.values()].filter(p => p.alive).length;
    if (t >= ROUND || !alive) endRound();
  } else if (phase === 'end') {
    physics(dt);
    if ((timer -= dt) <= 0) toLobby();
  }
  if ((netAcc += dt) >= .049) {
    netAcc = 0;
    all({ type: 'state', phase, t: +t.toFixed(2), timer: Math.ceil(timer || 0),
      players: [...players.values()].map(p => [p.id, p.name, p.color, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(2), p.alive ? 1 : 0, p.hold]) });
    if (loose.size) {                                 // leteće kocke šaljemo binarno: 8 bajtova po kocki
      const a = new Int16Array(loose.size * 4); let i = 0;
      for (const b of loose) { a[i++] = b.id; a[i++] = b.px * 100; a[i++] = b.py * 100; a[i++] = b.pz * 100; }
      for (const p of players.values()) p.ws.readyState === 1 && p.ws.bufferedAmount < 65536 && p.ws.send(a);
    }
  }
}, 1000 / 30);

server.listen(PORT, () => console.log('Crna rupa radi: http://localhost:' + PORT));
