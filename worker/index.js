import { DurableObject } from 'cloudflare:workers';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM = /^[A-HJ-NP-Z2-9]{4}$/;
const ID = /^[a-zA-Z0-9_-]{16,64}$/;
const CHARACTERS = ['squirrel', 'nutman', 'owl', 'capybara', 'bear', 'robot'];
const KARTS = ['kart', 'sport', 'offroad', 'bus'];
const TTL = 24 * 60 * 60 * 1000;
const json = (body, status = 200) => Response.json(body, { status });
const error = (message, status = 400) => json({ error: message }, status);
const validName = name => typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 16 && !/[\x00-\x1f\x7f]/.test(name);
const selectionOf = m => ({ character: CHARACTERS.includes(m.character) ? m.character : 'squirrel', kart: KARTS.includes(m.kart) ? m.kart : 'kart', color: Number.isInteger(m.color) && m.color >= 0 && m.color < 6 ? m.color : 0 });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ ok: true, service: 'nuts-racing', time: new Date().toISOString() });
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      for (let tries = 0; tries < 8; tries++) {
        const bytes = crypto.getRandomValues(new Uint8Array(4));
        const code = Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join('');
        const response = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/create', { method: 'POST' });
        if (response.ok) return json({ code }, 201);
      }
      return error('房間忙碌中，請再試一次', 503);
    }
    if (url.pathname.startsWith('/api/rooms/') && request.method === 'GET') {
      const code = url.pathname.slice('/api/rooms/'.length);
      if (!ROOM.test(code)) return error('房號要填 4 碼（不含 I、O、0、1）');
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/status');
    }
    if (url.pathname.startsWith('/ws/')) {
      const code = url.pathname.slice(4);
      if (!ROOM.test(code)) return error('房號要填 4 碼（不含 I、O、0、1）');
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return error('請用遊戲連線', 426);
      if (!ID.test(url.searchParams.get('id') || '') || !validName(url.searchParams.get('name'))) return error('暱稱請填 1～16 字，請重新加入');
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return error('請從遊戲網頁連線', 403);
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    if (url.pathname.startsWith('/api/')) return error('找不到這個功能', 404);
    return env.ASSETS.fetch(request);
  }
};

export class RaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.players = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.meta = await ctx.storage.get('room');
      for (const ws of ctx.getWebSockets()) {
        const p = ws.deserializeAttachment();
        if (p && !p.closed) {
          this.players.set(p.id, { ws, ...p });
          if (this.meta?.racers?.[p.id] && p.state) this.meta.racers[p.id].progress = p.state.progress;
        }
      }
    });
  }
  async save() { await this.ctx.storage.put('room', this.meta); }
  attach(p) {
    const { ws, ...data } = p;
    ws.serializeAttachment(data);
  }
  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch { /* close event removes the seat */ } }
  broadcast(data) { for (const p of this.players.values()) this.send(p.ws, data); }
  snapshot() {
    return { phase: this.meta.phase, host: this.meta.host, raceId: this.meta.raceId, startAt: this.meta.startAt,
      deadline: this.meta.deadline, results: this.meta.results,
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, selection: p.selection, ready: p.ready, seat: p.seat,
        active: !!this.meta.racers?.[p.id], state: p.state })) };
  }
  roomUpdate() { this.broadcast({ type: 'room', ...this.snapshot() }); }
  async schedule() { await this.ctx.storage.setAlarm(this.meta.deadline || this.meta.expires); }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/create') {
      if (this.meta && this.meta.expires > Date.now()) return error('房間已存在', 409);
      this.meta = { phase: 'lobby', host: null, raceId: null, racers: {}, results: null, nextSeat: 0, expires: Date.now() + TTL };
      await this.save(); await this.schedule();
      return json({ ok: true });
    }
    if (!this.meta || this.meta.expires <= Date.now()) return error('找不到房間，請確認房號或建立新房間', 404);
    if (url.pathname === '/status') return json({ exists: true, phase: this.meta.phase });
    const id = url.searchParams.get('id');
    const name = url.searchParams.get('name')?.trim();
    if (!ID.test(id || '') || !validName(name)) return error('暱稱請填 1～16 字');
    const previous = this.players.get(id);
    if (!previous && this.players.size >= 8) {
      // Upgrade first so browsers can display a useful error instead of an opaque HTTP failure.
      const pair = new WebSocketPair();
      pair[1].accept(); pair[1].send(JSON.stringify({ type: 'error', code: 'full', message: '房間滿了（最多 8 人）' })); pair[1].close(4008, '房間滿了');
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const pair = new WebSocketPair();
    const ws = pair[1];
    this.ctx.acceptWebSocket(ws);
    if (previous) { previous.closed = true; this.attach(previous); previous.ws.close(4001, '已在另一個分頁連線'); }
    const racer = this.meta.racers?.[id];
    const p = { ws, id, name, selection: previous?.selection || racer?.selection || selectionOf({ ...Object.fromEntries(url.searchParams), color: Number(url.searchParams.get('color')) }),
      ready: previous?.ready || false, seat: previous?.seat ?? racer?.seat ?? this.meta.nextSeat++,
      state: previous?.state || racer?.state || null, window: Date.now(), count: 0 };
    this.players.set(id, p); this.attach(p);
    if (!this.meta.host) this.meta.host = id;
    await this.save();
    this.send(ws, { type: 'welcome', id, serverTime: Date.now(), ...this.snapshot() });
    this.roomUpdate();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async webSocketMessage(ws, raw) {
    const attachment = ws.deserializeAttachment();
    const p = attachment && this.players.get(attachment.id);
    if (!p || p.ws !== ws) return;
    const now = Date.now();
    if (now - p.window >= 1000) { p.window = now; p.count = 0; }
    if (++p.count > 30) { this.attach(p); return; }
    this.attach(p);
    if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 2048) { this.send(ws, { type: 'error', message: '訊息太大了' }); return; }
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'ping' && Number.isFinite(m.at)) { this.send(ws, { type: 'pong', at: m.at, serverTime: now }); return; }
    if (m.type === 'profile' && this.meta.phase === 'lobby') {
      if (!validName(m.name)) { this.send(ws, { type: 'error', message: '暱稱請填 1～16 字' }); return; }
      p.name = m.name.trim(); p.selection = selectionOf(m); p.ready = false; this.attach(p); this.roomUpdate(); return;
    }
    if (m.type === 'ready' && this.meta.phase === 'lobby') { p.ready = m.ready === true; this.attach(p); this.roomUpdate(); return; }
    if (m.type === 'start' && p.id === this.meta.host && this.meta.phase === 'lobby') {
      if (![...this.players.values()].every(x => x.ready)) { this.send(ws, { type: 'error', message: '等大家按準備好再出發！' }); return; }
      this.meta.phase = 'racing'; this.meta.raceId = crypto.randomUUID(); this.meta.startAt = now + 3500;
      this.meta.deadline = null; this.meta.results = null;
      this.meta.racers = Object.fromEntries([...this.players.values()].map((x, i) => {
        x.state = null; x.seat = i; this.attach(x);
        return [x.id, { id: x.id, name: x.name, selection: x.selection, seat: i, finishTime: null, progress: 0 }];
      }));
      await this.save(); this.broadcast({ type: 'start', serverTime: now, ...this.snapshot() }); return;
    }
    const racer = this.meta.racers?.[p.id];
    if (m.type === 'state' && this.meta.phase === 'racing' && racer && m.raceId === this.meta.raceId && now >= this.meta.startAt && !racer.finishTime) {
      const s = m.state;
      if (!s || !['x', 'y', 'z', 'heading', 'speed', 'lap', 'progress'].every(k => Number.isFinite(s[k])) ||
        [s.x, s.y, s.z].some(v => Math.abs(v) > 10000) || Math.abs(s.speed) > 200 || Math.abs(s.heading) > 10000 || s.lap < 0 || s.lap > 3 || Math.abs(s.progress) > 100000) return;
      const at = Number.isFinite(s.t) && Math.abs(s.t - now) < 1500 ? s.t : now;   // sender clock (already synced to server) removes relay jitter
      if (p.state && at <= p.state.at) return;
      p.state = { x: s.x, y: s.y, z: s.z, heading: s.heading, speed: s.speed, lap: s.lap, progress: s.progress, at, finishTime: null };
      racer.progress = s.progress; this.attach(p);
      // Relay every update straight away: outgoing WebSocket messages are not billed, and skipping
      // updates is what made remote karts stutter.
      const relay = JSON.stringify({ type: 'states', raceId: this.meta.raceId, states: [{ id: p.id, ...p.state }] });
      for (const x of this.players.values()) if (x !== p) { try { x.ws.send(relay); } catch { /* close event cleans up */ } }
      return;
    }
    if (m.type === 'finish' && this.meta.phase === 'racing' && racer && m.raceId === this.meta.raceId && !racer.finishTime && now > this.meta.startAt && Number.isFinite(m.time) && m.time > 0 && m.time <= (now - this.meta.startAt) / 1000 + 1) {
      racer.finishTime = m.time;
      if (p.state) { p.state.finishTime = m.time; this.attach(p); }
      if (!this.meta.deadline) { this.meta.deadline = now + 60000; await this.schedule(); }
      await this.save(); this.broadcast({ type: 'finished', id: p.id, time: m.time, deadline: this.meta.deadline });
      if (this.everyoneDone()) await this.results();
      return;
    }
    if (m.type === 'lobby' && p.id === this.meta.host && this.meta.phase === 'results') {
      this.meta.phase = 'lobby'; this.meta.racers = {}; this.meta.results = null; this.meta.deadline = null; this.meta.startAt = null;
      for (const x of this.players.values()) { x.ready = false; x.state = null; this.attach(x); }
      await this.save(); await this.schedule(); this.roomUpdate();
    }
    if (m.type === 'leave') { await this.remove(ws); ws.close(1000, '已離開房間'); }
  }
  everyoneDone() { return Object.values(this.meta.racers).every(r => r.finishTime || !this.players.has(r.id)); }
  async results() {
    if (this.meta.phase !== 'racing') return;
    this.meta.phase = 'results'; this.meta.deadline = null;
    this.meta.results = Object.values(this.meta.racers).sort((a, b) => a.finishTime && b.finishTime ? a.finishTime - b.finishTime : a.finishTime ? -1 : b.finishTime ? 1 : b.progress - a.progress)
      .map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, time: r.finishTime }));
    await this.save(); await this.schedule(); this.broadcast({ type: 'results', ...this.snapshot() });
  }
  async remove(ws) {
    const data = ws.deserializeAttachment();
    const p = data && this.players.get(data.id);
    if (!p || p.ws !== ws) return;
    p.closed = true; this.attach(p); this.players.delete(p.id);
    const racer = this.meta.racers?.[p.id];
    if (racer) { racer.state = p.state; racer.progress = p.state?.progress ?? racer.progress; }
    if (this.meta.host === p.id) this.meta.host = [...this.players.values()].sort((a, b) => a.seat - b.seat)[0]?.id || null;
    await this.save(); this.broadcast({ type: 'disconnected', id: p.id, name: p.name }); this.roomUpdate();
    if (this.meta.phase === 'racing' && this.everyoneDone()) await this.results();
  }
  async webSocketClose(ws) { await this.remove(ws); try { ws.close(1000, '再見'); } catch { /* already closed */ } }
  async webSocketError(ws) { await this.remove(ws); }
  async alarm() {
    if (this.meta?.phase === 'racing' && this.meta.deadline && Date.now() >= this.meta.deadline) { await this.results(); return; }
    if (this.meta && Date.now() >= this.meta.expires) {
      for (const p of this.players.values()) p.ws.close(4010, '房間到期了，請建立新房間');
      this.players.clear(); this.meta = null; await this.ctx.storage.deleteAll();
    } else if (this.meta) await this.schedule();
  }
}
