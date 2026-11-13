import assert from 'node:assert/strict';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from './server.mjs';
import { testRecovery } from './recovery.mjs';

class Client {
  constructor(base, code, name, id = crypto.randomUUID()) {
    this.id = id; this.messages = [];
    const url = new URL(`/ws/${code}`, base); url.protocol = 'ws:'; url.search = new URLSearchParams({ id, name, character: 'owl', kart: 'sport', color: '2' });
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', e => this.messages.push(JSON.parse(e.data)));
    this.ws.addEventListener('error', () => {});
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async take(type, predicate = () => true, timeout = 5000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const i = this.messages.findIndex(m => m.type === type && predicate(m));
      if (i >= 0) return this.messages.splice(i, 1)[0];
      await delay(10);
    }
    throw new Error(`Missing ${type}: ${JSON.stringify(this.messages).slice(-2000)}`);
  }
  close() { this.ws.close(); }
}
const server = await startServer();
const clients = [];
const join = (code, name, id) => { const c = new Client(server.base, code, name, id); clients.push(c); return c; };
const create = async () => { const response = await fetch(server.base + '/api/rooms', { method: 'POST' }); assert.equal(response.status, 201); const { code } = await response.json(); assert.match(code, /^[A-HJ-NP-Z2-9]{4}$/); return code; };
try {
  assert.equal((await fetch(server.base + '/ws/IO01')).status, 400);
  assert.equal((await fetch(server.base + '/ws/ABCDE')).status, 400);
  assert.equal((await fetch(server.base + '/api/rooms/ZZZZ')).status, 404);
  assert.equal((await fetch(server.base + '/.codex-task.md')).status, 404);
  assert.equal((await fetch(server.base + '/worker/index.js')).status, 404);
  const invalidNameCode = await create();
  const invalidNameURL = new URL(`/ws/${invalidNameCode}`, server.base);
  invalidNameURL.search = new URLSearchParams({ id: crypto.randomUUID(), name: 'x'.repeat(17) });
  const badNameStatus = await new Promise((resolve, reject) => {
    const req = request(invalidNameURL, { headers: { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.on('upgrade', (_, socket) => { socket.destroy(); reject(new Error('Invalid name was accepted')); }); req.end();
  });
  assert.equal(badNameStatus, 400);
  console.log('PASS invalid codes/names, missing rooms, private assets excluded');
  const code = await create();
  const a = join(code, '小松鼠'); const aw = await a.take('welcome'); assert.equal(aw.host, a.id);
  const b = join(code, '小貓頭鷹'); await b.take('welcome');
  await a.take('room', m => m.players.length === 2);
  a.send({ type: 'ping', at: 123 }); assert.equal((await a.take('pong')).at, 123);
  a.send({ type: 'ready', ready: true }); b.send({ type: 'ready', ready: true });
  await a.take('room', m => m.players.length === 2 && m.players.every(p => p.ready));
  b.send({ type: 'start' }); await delay(100); assert(!a.messages.some(m => m.type === 'start'));
  a.send({ type: 'start' }); const start = await a.take('start'); const bs = await b.take('start');
  assert.equal(start.startAt, bs.startAt); assert.equal(start.raceId, bs.raceId);
  const waiting = join(code, '等下一場'); const waitWelcome = await waiting.take('welcome');
  assert.equal(waitWelcome.players.find(p => p.id === waiting.id).active, false);
  waiting.close();
  await delay(Math.max(0, start.startAt - Date.now()) + 40);
  const state = { x: 10, y: 0, z: 20, heading: 1, speed: 30, lap: 1, progress: 1000 };
  a.send({ type: 'state', raceId: start.raceId, state });
  assert.equal((await b.take('states', m => m.states.some(s => s.id === a.id))).states.find(s => s.id === a.id).x, 10);
  await delay(100);
  b.send({ type: 'state', raceId: start.raceId, state: { ...state, x: 30, progress: 900 } });
  assert.equal((await a.take('states', m => m.states.some(s => s.id === b.id))).states.find(s => s.id === b.id).x, 30);
  a.send({ type: 'state', raceId: start.raceId, state: { ...state, x: null } });
  a.send({ type: 'state', raceId: 'stale', state });
  a.send({ type: 'garbage', payload: 'x'.repeat(2050) }); await a.take('error', m => m.message === '訊息太大了');
  console.log('PASS two-player join, host-only start, aligned countdown, bidirectional state relay, late-join waiting, message validation');
  a.send({ type: 'finish', raceId: start.raceId, time: 0.1 }); await b.take('finished', m => m.id === a.id);
  b.send({ type: 'finish', raceId: start.raceId, time: 0.2 }); const results = await a.take('results');
  assert.equal(results.results.length, 2); assert.equal(results.results[0].id, a.id); assert.equal(results.results[1].time, 0.2);
  a.send({ type: 'lobby' }); await b.take('room', m => m.phase === 'lobby');
  a.close(); await b.take('disconnected', m => m.id === a.id); await b.take('room', m => m.host === b.id);
  // Reconnect uses the same identity, leaves host with the player who took over.
  const rejoined = join(code, '小松鼠', a.id); const rw = await rejoined.take('welcome'); assert.equal(rw.id, a.id); assert.equal(rw.host, b.id);
  for (let i = 0; i < 6; i++) await join(code, `朋友${i}`).take('welcome');
  const extra = join(code, '第九人'); assert.match((await extra.take('error')).message, /房間滿了/);
  console.log('PASS finish/results, same-room rematch, disconnect/host migration, stable reconnect identity, eight-player capacity');
  // Fresh socket has a full rate budget. Over 30 messages in one window must be dropped.
  const rateCode = await create(); const rate = join(rateCode, '速率測試'); await rate.take('welcome');
  for (let i = 0; i < 80; i++) rate.send({ type: 'ping', at: i });
  await delay(400); assert.equal(rate.messages.filter(m => m.type === 'pong').length, 30);
  console.log('PASS per-socket rate limit: 80 sent, 30 accepted');
  await testRecovery();
  // Exercise the real Durable Object alarm and wait the full 60 s after first finish.
  const deadlineCode = await create(); const d1 = join(deadlineCode, '先到'); await d1.take('welcome');
  const d2 = join(deadlineCode, '慢慢跑'); await d2.take('welcome');
  d1.send({ type: 'ready', ready: true }); d2.send({ type: 'ready', ready: true });
  await d1.take('room', m => m.players.length === 2 && m.players.every(p => p.ready));
  d1.send({ type: 'start' }); const ds = await d1.take('start');
  await delay(Math.max(0, ds.startAt - Date.now()) + 100);
  d1.send({ type: 'finish', raceId: ds.raceId, time: 0.1 }); const f = await d2.take('finished');
  console.log('Waiting for the real 60-second DNF alarm…');
  const dr = await d1.take('results', () => true, 65000);
  assert(Date.now() >= f.deadline - 100); assert.equal(dr.results[1].time, null);
  console.log('PASS real 60-second finish deadline produces DNF');
  console.log('Protocol tests: all passed');
} finally { clients.forEach(c => c.close()); server.stop(); }
