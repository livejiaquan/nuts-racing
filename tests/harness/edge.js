// 邊角情境測試：道具、掉落重生、倒車過線、低畫質＋黃昏、倒數中暫停、帶著護盾重新開始。
// 用法：node tests/run.mjs --script tests/harness/edge.js
(() => {
  const FRAME_MS = 1000 / 60;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const frames = (n, each) => { for (let i = 0; i < n; i++) { if (each) each(i); window.__frameCb(window.__tick(FRAME_MS)); } };
  function pilot() {
    const g = window.__game, p = g.player, S = g.S, N = S.p.length;
    const look = (p.hint + 22) % N;
    const want = Math.atan2(S.p[look].x - p.pos.x, S.p[look].z - p.pos.z);
    let d = want - p.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    g.keys.left = d > 0.04; g.keys.right = d < -0.04; g.keys.down = Math.abs(d) > 0.30 && p.speed > 38; g.keys.up = !g.keys.down;
  }
  const keysOff = () => { const k = window.__game.keys; k.left = k.right = k.up = k.down = false; };
  const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
  window.__run = async function () {
    for (let i = 0; i < 600 && !(window.__game && window.__game.state === 'title' && window.__frameCb); i++) await sleep(100);
    const g = window.__game, S = g.S, N = S.p.length;
    localStorage.setItem('nuts-racing-tutorial-v1', '1'); localStorage.setItem('nuts-racing-coach-v1', '1');
    const checks = [];
    const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
    const allFinite = () => finite(g.player.pos) && g.rivals.every((r) => finite(r.pos)) && Number.isFinite(g.player.speed);
    const shieldBall = () => g.player.kart.group.children.find((c) => c.geometry && c.geometry.type === 'SphereGeometry');
    const startRace = () => { g.startRace(); frames(300); };

    // 1. 七種道具各用一次
    startRace(); frames(240, pilot);
    for (const pu of g.POWERUPS) {
      const before = window.__errors.length;
      g.usePowerup(pu); frames(150, pilot);
      check('道具 ' + pu.name + ' 用了沒出錯', window.__errors.length === before && allFinite(), { speed: +g.player.speed.toFixed(1), hazards: [g.hazards.bananas.length, g.hazards.missiles.length] });
    }
    frames(200, pilot);
    check('飛彈飛完會消失', g.hazards.missiles.length === 0, g.hazards.missiles.length);

    // 2. 帶著護盾按重新開始：倒數時護盾泡泡不該還亮著、車子大小要回到 1、道具格要收起來
    g.usePowerup(g.POWERUPS.find((p) => p.id === 'shield')); g.usePowerup(g.POWERUPS.find((p) => p.id === 'grow')); g.usePowerup(g.POWERUPS.find((p) => p.id === 'banana'));
    g.startRoulette(g.POWERUPS[0]); frames(10, pilot);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); frames(3);
    $('pause-restart').click(); frames(30);
    const ball = shieldBall();
    check('重新開始後護盾泡泡不見', ball && !ball.visible, ball && ball.visible);
    check('重新開始後車子大小回到 1', Math.abs(g.player.kart.group.scale.x - 1) < 1e-6, g.player.kart.group.scale.x);
    check('重新開始後香蕉皮清掉、道具格收起來', g.hazards.bananas.length === 0 && $('item-slot').classList.contains('hide'), [g.hazards.bananas.length, $('item-slot').className]);
    check('重新開始後是倒數狀態、時間歸零', g.state === 'countdown' && g.time === 0, [g.state, g.time]);

    // 3. 倒數中暫停再繼續：倒數不會偷跑
    frames(30);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p' })); frames(3);
    check('倒數中可以暫停', g.paused && g.state === 'countdown', [g.paused, g.state]);
    frames(600);
    check('暫停 10 秒後還在倒數', g.state === 'countdown', g.state);
    $('pause-resume').click(); frames(330);
    check('繼續後會開賽', g.state === 'race', g.state);

    // 4. 掉下沒有護欄的高架：會掉下去、再回到賽道上
    frames(120, pilot);
    let noRail = -1; for (let i = 0; i < N; i++) if (!S.railSoft[i] && S.p[i].y > 5) { noRail = i; break; }
    check('找得到沒有護欄的高架段', noRail >= 0, noRail);
    const p = g.player, sp = S.p[noRail + 20], sr = S.r[noRail + 20], st = S.t[noRail + 20];
    p.pos.set(sp.x + sr.x * (S.w[noRail + 20] + 6), sp.y, sp.z + sr.z * (S.w[noRail + 20] + 6));
    p.heading = Math.atan2(st.x, st.z); p.hint = noRail + 20; p.prevIndex = noRail + 20; p.speed = 20; p.vel.set(st.x * 20, 0, st.z * 20);
    keysOff(); frames(5);
    check('衝出高架會開始掉', p.falling === true, p.falling);
    frames(180);
    check('掉下去之後回到賽道', !p.falling && p.pos.y > 4 && allFinite(), { y: +p.pos.y.toFixed(1), falling: p.falling });

    // 5. 倒車過起跑線再開回來：圈數與圈速不會多算
    $('pause') && 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); frames(2); $('pause-restart').click(); frames(300);
    g.keys.up = true; frames(240); keysOff();
    const lapsAfterStart = p.laps.length, lap1 = p.lap;
    g.keys.down = true; frames(1500); keysOff();
    const lapBack = p.lap;
    g.keys.up = true; frames(700); keysOff();
    check('倒車退回起跑線後面，圈數變 0', lap1 === 1 && lapBack === 0, [lap1, lapBack]);
    check('再開回來圈數回到 1、沒有多記圈速', p.lap === 1 && p.laps.length === lapsAfterStart, [p.lap, p.laps.length]);

    // 6. 低畫質＋黃昏跑 10 秒
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); frames(2); $('pause-title').click(); frames(5);
    g.setQuality('low'); g.applyTimeOfDay('dusk');
    const before = window.__errors.length;
    startRace(); frames(600, pilot);
    check('低畫質＋黃昏跑 10 秒沒出錯', window.__errors.length === before && allFinite() && g.state === 'race', { speed: +p.speed.toFixed(1) });
    g.setQuality('high'); g.applyTimeOfDay('day'); frames(30, pilot);
    check('切回高畫質＋白天沒出錯', window.__errors.length === before, null);

    // 7. 每個角色配每款車都能開賽
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); frames(2); $('pause-title').click(); frames(5);
    $('btn-garage').click(); frames(3);
    let combos = 0, bad = [];
    for (let c = 0; c < g.CHARACTERS.length; c++) {
      if (g.CHARACTERS[c].upload) continue;
      for (let k = 0; k < g.KARTS.length; k++) {
        $('g-chars').children[c].click(); $('g-karts').children[k].click(); frames(2);
        const t = g.player.tune; combos++;
        if (!(t && t.maxSpeed > 40 && t.maxSpeed < 80 && t.accel > 5 && g.player.kart.character)) bad.push(g.CHARACTERS[c].id + '+' + g.KARTS[k].id);
      }
    }
    check('角色 × 車款 ' + combos + ' 種組合都有合理的手感數值', bad.length === 0, bad);
    $('g-chars').children[0].click(); $('g-karts').children[0].click(); $('btn-garage-done').click(); frames(3);

    return { ok: checks.every((c) => c.ok) && window.__errors.length === 0, failed: checks.filter((c) => !c.ok), passed: checks.filter((c) => c.ok).map((c) => c.name), errors: window.__errors };
  };
})();
