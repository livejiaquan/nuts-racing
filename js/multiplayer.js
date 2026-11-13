// Room transport and lobby UI. Physics and rendering remain in main.js.
import { CHARACTERS, KARTS } from './garage.js';
import { KART_COLORS } from './kart.js';
const $ = id => document.getElementById(id);
const CODE = /^[A-HJ-NP-Z2-9]{4}$/;

export class Multiplayer {
  constructor(hooks) {
    this.hooks = hooks;
    this.id = crypto.randomUUID();
    try { this.id = sessionStorage.getItem('nuts-racing-player') || this.id; sessionStorage.setItem('nuts-racing-player', this.id); } catch { /* Single-player also works when storage is unavailable. */ }
    this.code = ''; this.room = null; this.offset = 0; this.bestRTT = Infinity;
    this.retry = 0; this.lastState = 0; this.lastPing = 0; this.pendingFinish = null;
    this.socket = null; this.stopped = true;
    for (const [id, definitions] of [['mp-character', CHARACTERS.filter(c => !c.upload)], ['mp-kart', KARTS], ['mp-color', KART_COLORS.map((c, i) => ({ ...c, id: String(i) }))]]) {
      for (const d of definitions) { const option = document.createElement('option'); option.value = d.id; option.textContent = d.name; $(id).append(option); }
      $(id).addEventListener('change', () => this.profile());
    }
    $('btn-multiplayer').onclick = () => this.open();
    $('mp-back').onclick = () => this.leave();
    $('mp-create').onclick = () => this.create();
    $('mp-join').onclick = () => this.join($('mp-code-input').value);
    $('mp-code-input').oninput = e => { e.target.value = e.target.value.toUpperCase(); };
    $('mp-name').onchange = () => this.profile();
    $('mp-ready').onclick = () => this.send({ type: 'ready', ready: !this.me?.ready });
    $('mp-start').onclick = () => this.send({ type: 'start' });
    $('mp-again').onclick = () => this.send({ type: 'lobby' });
    $('mp-leave').onclick = $('mp-race-leave').onclick = () => this.leave();
    $('mp-copy').onclick = async () => {
      try { await navigator.clipboard.writeText($('mp-share').value); this.message('連結複製好了，傳給朋友吧！'); }
      catch { $('mp-share').focus(); $('mp-share').select(); this.message('選好連結了，按複製分享！'); }
    };
    window.addEventListener('online', () => { if (!this.stopped && this.socket?.readyState === WebSocket.CLOSED) { clearTimeout(this.retryTimer); this.connect(); } });
    window.addEventListener('pagehide', () => this.socket?.close());
    const code = new URLSearchParams(location.search).get('room');
    if (code !== null) { this.open(); $('mp-code-input').value = code.toUpperCase(); this.message('填暱稱，按「加入房間」就能一起玩！'); }
  }
  get joined() { return !!this.code; }
  get me() { return this.room?.players.find(p => p.id === this.id); }
  get now() { return Date.now() + this.offset; }
  open() {
    $('mp-panel').classList.remove('hide');
    try { $('mp-name').value = localStorage.getItem('nuts-racing-name') || ''; } catch { $('mp-name').value = ''; }
    const s = this.hooks.selection();
    $('mp-character').value = s.character === 'custom' ? 'squirrel' : s.character;
    $('mp-kart').value = s.kart; $('mp-color').value = String(s.color);
    $('mp-name').focus();
  }
  message(text) { $('mp-status').textContent = text; }
  selection() { return { character: $('mp-character').value, kart: $('mp-kart').value, color: +$('mp-color').value }; }
  name() { return $('mp-name').value.trim(); }
  validName() {
    if (!this.name() || this.name().length > 16) { this.message('先填暱稱，最多 16 字喔！'); return false; }
    try { localStorage.setItem('nuts-racing-name', this.name()); } catch { /* optional preference */ }
    return true;
  }
  async create() {
    if (!this.validName() || this.busy) return;
    this.busy = true; $('mp-create').disabled = true; this.message('正在建立房間…');
    try {
      const r = await fetch('/api/rooms', { method: 'POST' });
      if (!r.ok) throw new Error('建立失敗，請確認這是多人連線網址');
      const { code } = await r.json(); this.join(code);
    } catch (e) { this.message(e.message || '連不上，請再試一次'); }
    finally { this.busy = false; $('mp-create').disabled = false; }
  }
  join(code) {
    if (!this.validName()) return;
    code = code.trim().toUpperCase();
    if (!CODE.test(code)) { this.message('房號要填 4 碼（不含 I、O、0、1）'); return; }
    this.code = code; this.stopped = false; this.retry = 0; this.bestRTT = Infinity;
    this.message('連線中…'); this.connect();
  }
  connect() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    const url = new URL(`/ws/${this.code}`, location.href); url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = new URLSearchParams({ id: this.id, name: this.name(), ...this.selection() });
    const ws = new WebSocket(url); this.socket = ws; this.lastMessage = Date.now();
    ws.onopen = () => { this.bestRTT = Infinity; this.ping(); };
    ws.onmessage = e => {
      if (ws !== this.socket) return;
      this.lastMessage = Date.now();
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'error') { this.message(m.message); if (m.code === 'full') { this.stopped = true; this.code = ''; } return; }
      if (m.type === 'pong') {
        const rtt = Date.now() - m.at;
        if (rtt <= this.bestRTT) { this.bestRTT = rtt; this.offset = m.serverTime - (m.at + rtt / 2); }
        return;
      }
      if (m.type === 'welcome') {
        this.retry = 0;
        if (!Number.isFinite(this.bestRTT)) this.offset = m.serverTime - Date.now();
        this.hooks.enter();
        const url = new URL(location.href); url.searchParams.set('room', this.code); history.replaceState(null, '', url);
        $('mp-share').value = url.href; $('mp-room-code').textContent = this.code;
        this.message(m.phase === 'racing' && !m.players.find(p => p.id === this.id)?.active ? '比賽中，留在這裡等下一場！' : '連上了，準備好就出發！');
        this.applyRoom(m);
        if (this.pendingFinish && this.pendingFinish.raceId === m.raceId) this.send(this.pendingFinish);
        // A few early samples, then sparse pings in tick().
        for (const delay of [250, 750]) setTimeout(() => { if (this.socket === ws) this.ping(); }, delay);
      }
      if (['room', 'start', 'results'].includes(m.type)) this.applyRoom(m);
      if (m.type === 'states' && m.raceId === this.room?.raceId) this.hooks.states(m.states);
      if (m.type === 'finished') {
        const p = this.room?.players.find(p => p.id === m.id); if (p) p.finishTime = m.time;
        this.hooks.finished(m.id, m.time); this.message('有人到終點了！還有 60 秒');
      }
      if (m.type === 'disconnected') this.hooks.toast(`${m.name} 斷線了`);
    };
    ws.onclose = e => {
      if (this.socket !== ws || this.stopped) return;
      if ([4001, 4010].includes(e.code)) { this.stopped = true; this.message(e.reason); this.hooks.connection(false); return; }
      this.hooks.connection(false);
      this.message('連線中斷，正在重連…');
      $('mp-connection').textContent = '連線中斷，正在重連…';
      if (!this.room) {
        // Browser hides failed-upgrade responses. Read the same endpoint for a friendly diagnosis.
        fetch(`/api/rooms/${this.code}`).then(async r => {
          if (r.status === 404) { this.stopped = true; this.code = ''; clearTimeout(this.retryTimer); this.message('找不到房間，請確認房號'); }
        }).catch(() => {});
      }
      this.retryTimer = setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** Math.min(this.retry++, 5)));
    };
    ws.onerror = () => {}; // onclose owns recovery.
  }
  applyRoom(room) {
    const old = this.room;
    this.room = room;
    this.hooks.connection(true); $('mp-connection').textContent = '';
    this.hooks.players(room.players);
    $('mp-entry').classList.add('hide'); $('mp-lobby').classList.remove('hide');
    const lobby = room.phase === 'lobby';
    $('mp-profile').disabled = !lobby;
    $('mp-ready').classList.toggle('hide', !lobby); $('mp-start').classList.toggle('hide', !lobby);
    $('mp-again').classList.toggle('hide', room.phase !== 'results');
    $('mp-again').disabled = room.host !== this.id;
    $('mp-start').disabled = room.host !== this.id || !room.players.every(p => p.ready);
    $('mp-ready').textContent = this.me?.ready ? '取消準備' : '準備好了';
    $('mp-ready-count').textContent = `準備 ${room.players.filter(p => p.ready).length} / ${room.players.length} 人`;
    $('mp-hint').textContent = room.players.length === 1 ? '一個人也能試跑！邀朋友更好玩' : room.host === this.id ? '大家準備好後，由你開始比賽' : '等房主開始比賽';
    $('mp-players').replaceChildren(...room.players.map(p => {
      const li = document.createElement('li');
      li.textContent = `${p.id === room.host ? '★ 房主 ' : ''}${p.name}${p.id === this.id ? '（你）' : ''} · ${CHARACTERS.find(c => c.id === p.selection.character)?.name} / ${KARTS.find(k => k.id === p.selection.kart)?.name} · ${p.ready ? '準備好了' : '等一下'}`;
      return li;
    }));
    if (lobby) {
      this.pendingFinish = null;
      if (!old || old.phase !== 'lobby') this.hooks.lobby();
      $('mp-panel').classList.remove('hide'); $('mp-results').classList.add('hide');
    } else if (room.phase === 'racing' && this.me?.active) {
      $('mp-panel').classList.add('hide');
      this.hooks.start(room, !old || old.raceId !== room.raceId || old.phase !== 'racing');
    } else if (room.phase === 'results') {
      this.pendingFinish = null; this.hooks.results();
      $('mp-panel').classList.remove('hide'); $('mp-results').classList.remove('hide');
      $('mp-results-body').replaceChildren(...room.results.map(r => {
        const tr = document.createElement('tr');
        for (const value of [r.rank, r.name, r.time ? `${r.time.toFixed(2)} 秒` : '未完賽']) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
        return tr;
      }));
      if (room.host !== this.id) this.message('等房主按「再來一場」');
    }
  }
  profile() {
    if (!this.joined || this.room?.phase !== 'lobby' || !this.validName()) return;
    this.hooks.select(this.selection()); this.send({ type: 'profile', name: this.name(), ...this.selection() });
  }
  send(message) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  ping() { this.lastPing = Date.now(); this.send({ type: 'ping', at: this.lastPing }); }
  tick(state) {
    if (!this.joined) return;
    if (this.socket?.readyState === WebSocket.OPEN && Date.now() - this.lastMessage > 45000) this.socket.close();
    if (Date.now() - this.lastPing > 20000) this.ping();
    if (state && this.room?.phase === 'racing' && this.me?.active && this.now >= this.room.startAt && Date.now() - this.lastState >= 1000 / 15) {
      this.lastState = Date.now(); this.send({ type: 'state', raceId: this.room.raceId, state: { ...state, t: Math.round(this.now) } });
    }
  }
  finish(time) { this.pendingFinish = { type: 'finish', raceId: this.room.raceId, time }; this.send(this.pendingFinish); }
  leave() {
    this.send({ type: 'leave' }); this.stopped = true; clearTimeout(this.retryTimer);
    this.socket?.close(); this.socket = null; this.code = ''; this.room = null; this.pendingFinish = null;
    const url = new URL(location.href); url.searchParams.delete('room'); history.replaceState(null, '', url);
    $('mp-panel').classList.add('hide'); $('mp-entry').classList.remove('hide'); $('mp-lobby').classList.add('hide'); $('mp-results').classList.add('hide');
    $('mp-profile').disabled = false;
    $('mp-race-tools').classList.add('hide'); this.hooks.leave();
  }
}
