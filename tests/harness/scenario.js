// 回歸情境：固定種子下，把整個遊戲從首頁玩到結算、車庫、設定、暫停都走一遍，沿路記錄狀態。
// 只透過 window.__game（遊戲自己留的測試口）和真的按鈕操作，不碰遊戲內部。
// 由 tests/run.mjs 用 Runtime.evaluate 載入；window.__runGolden() 回傳一個可以直接比對的物件。
(() => {
  const FRAME_MS = 1000 / 60;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);

  // FNV-1a，把長字串壓成短的指紋
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  const v3 = (v) => [v.x, v.y, v.z];

  function frames(n, each) {
    for (let i = 0; i < n; i++) {
      if (each) each(i);
      window.__frameCb(window.__tick(FRAME_MS));
    }
  }

  // 自動駕駛：看前面 22 個取樣點的方向決定左右；彎太急而且夠快就按煞車（會觸發漂移）
  function pilot() {
    const g = window.__game, p = g.player, S = g.S, N = S.p.length;
    const look = (p.hint + 22) % N;
    const want = Math.atan2(S.p[look].x - p.pos.x, S.p[look].z - p.pos.z);
    let d = want - p.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    g.keys.left = d > 0.04; g.keys.right = d < -0.04;
    g.keys.down = Math.abs(d) > 0.30 && p.speed > 38;
    g.keys.up = !g.keys.down;
  }
  function releaseKeys() { const k = window.__game.keys; k.left = k.right = k.up = k.down = false; }

  // 遊戲狀態快照：數字原樣留著（重構不改運算順序的話應該逐位元相同）
  function snap(label) {
    const g = window.__game, p = g.player;
    return {
      label, state: g.state, time: g.time, rnd: window.__rnd.n, rank: g.computeRank(),
      player: { pos: v3(p.pos), vel: v3(p.vel), heading: p.heading, speed: p.speed, lap: p.lap, prog: p.prog, nuts: p.nuts, boost: p.boost, shield: p.shield, big: p.big, drift: p.drift, laps: p.laps.slice(), tune: p.tune },
      rivals: g.rivals.map((r) => ({ u: r.u, lap: r.lap, lat: r.lat, speed: r.speed, finish: r.finishTime, spinT: r.spinT, zap: r.zap, bump: r.bump })),
      nutsAlive: g.items.nuts.filter((n) => n.alive).length,
      conesHit: g.items.cones.filter((c) => c.hit > 0).length,
      hazards: [g.hazards.bananas.length, g.hazards.missiles.length],
      roulette: [g.roulette.t, g.roulette.pu ? g.roulette.pu.id : null],
      cam: v3(g.fx.camera.position), fov: g.fx.camera.fov
    };
  }

  // 畫面上每個有 id 的元素：有沒有 hide class、hidden 屬性、open class（會隨真實時間變的 show class 不記）
  function domSig() {
    const out = [];
    document.querySelectorAll('[id]').forEach((e) => {
      out.push(e.id + ':' + (e.classList.contains('hide') ? 'h' : '') + (e.hidden ? 'H' : '') + (e.classList.contains('open') ? 'o' : '') + (e.classList.contains('on') ? 'n' : ''));
    });
    return out.join(' ');
  }
  function dom(label, ids = []) {
    const texts = {};
    for (const id of ids) { const e = $(id); texts[id] = e ? e.innerHTML : null; }
    return { label, sig: hash(domSig()), ids: document.querySelectorAll('[id]').length, texts };
  }

  // 目前畫面縮成 16×9 的平均色（GPU 算的，只做容差比對）
  function thumb(label) {
    const g = window.__game, gl = g.fx.renderer.getContext();
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const GX = 16, GY = 9, grid = [];
    for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
      let r = 0, gg = 0, b = 0, n = 0;
      const x0 = Math.floor(gx * W / GX), x1 = Math.floor((gx + 1) * W / GX), y0 = Math.floor(gy * H / GY), y1 = Math.floor((gy + 1) * H / GY);
      for (let y = y0; y < y1; y += 4) for (let x = x0; x < x1; x += 4) { const i = (y * W + x) * 4; r += px[i]; gg += px[i + 1]; b += px[i + 2]; n++; }
      grid.push(Math.round(r / n), Math.round(gg / n), Math.round(b / n));
    }
    return { label, size: [W, H], grid };
  }

  function sceneStats() {
    const g = window.__game, r = g.fx.renderer;
    let meshes = 0, objects = 0;
    g.fx.scene.traverse((o) => { objects++; if (o.isMesh || o.isPoints || o.isSprite) meshes++; });
    return { objects, meshes, geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs.length };
  }

  const shot = (label) => window.__shot(label);
  function key(type, k) { window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true })); }
  function click(idOrEl) { const e = typeof idOrEl === 'string' ? $(idOrEl) : idOrEl; if (!e) throw new Error('找不到按鈕 ' + idOrEl); e.click(); }

  window.__runGolden = async function () {
    const out = { snaps: [], doms: [], thumbs: [], notes: {} };
    for (let i = 0; i < 600 && !(window.__game && window.__game.state === 'title' && window.__frameCb); i++) await sleep(100);
    const g = window.__game;
    if (!g || g.state !== 'title') throw new Error('開機沒有進到首頁：' + ($('load-pct') ? $('load-pct').textContent : '') + ' ' + JSON.stringify(window.__errors));
    await sleep(300);   // 等上次上傳的角色（IndexedDB，空的）那個 promise 結束

    // ---- 世界指紋 ----
    const S = g.S;
    out.world = {
      rndAfterBoot: window.__rnd.n, stages: window.__stages.slice(),
      trackLength: S.length, samples: S.p.length,
      trackHash: hash(JSON.stringify(S.p.map((p, i) => [p.x, p.y, p.z, S.w[i], S.rail[i], S.railSoft[i], S.name[i]]))),
      nuts: g.items.nuts.length, cones: g.items.cones.length, pads: g.items.pads.length, boxes: g.items.boxes ? g.items.boxes.length : 0, corners: g.cornerList.length,
      itemsHash: hash(JSON.stringify([g.items.nuts.map((n) => [n.index, n.lat]), g.items.cones.map((c) => [c.index, c.lat]), g.items.pads.map((p) => p.index)])),
      rivals: g.rivals.map((r) => [r.name, r.kart.color.getHexString(), r.wobble]),
      scene: sceneStats(),
      characters: g.CHARACTERS.map((c) => c.id), karts: g.KARTS.map((k) => k.id), powerups: g.POWERUPS.map((p) => p.id),
      localStorageKeys: Object.keys(localStorage).sort()
    };

    // ---- 首頁 ----
    frames(30);
    out.snaps.push(snap('title')); out.doms.push(dom('title')); out.thumbs.push(thumb('title')); await shot('01-首頁');
    out.world.measureTitle = g.measure();

    // ---- 開始流程：小視窗 → 教學卡（第一次）→ 倒數 ----
    click('btn-start');
    $('player-name').value = '測試員'; $('player-name').dispatchEvent(new Event('input'));
    out.doms.push(dom('start-dialog', ['start-title'])); await shot('02-開始視窗');
    frames(5);
    click('btn-go');
    out.doms.push(dom('tutorial-first')); await shot('03-教學卡');
    frames(5);
    click('tut-go');
    out.doms.push(dom('countdown'));
    frames(150);
    out.snaps.push(snap('countdown-150')); out.thumbs.push(thumb('countdown'));
    out.doms.push(dom('countdown-mid', ['ctrl-hint', 'countdown'])); await shot('04-倒數');

    // ---- 第一場：自動駕駛跑到結束 ----
    let f = 0, finished = false;
    const MAX = 60 * 240;
    while (f < MAX && !finished) {
      frames(1, pilot); f++;
      if (g.state === 'done') finished = true;
      else if (f % 300 === 0) { out.snaps.push(snap('race1-' + f)); }
      if (f === 60 || f === 300 || f === 1200 || f === 1800 || f === 3000 || f === 3600 || f === 4200) await shot('05-比賽-' + String(f).padStart(4, '0'));
      if (f === 600 || f === 2400) { await shot('05-比賽-' + String(f).padStart(4, '0')); out.thumbs.push(thumb('race1-' + f)); out.doms.push(dom('race1-' + f, ['hud-lap', 'hud-rank', 'hud-nuts', 'hud-street', 'hud-time'])); }
    }
    releaseKeys();
    out.notes.race1Frames = f; out.notes.race1Finished = finished;
    out.snaps.push(snap('race1-end'));
    out.doms.push(dom('result', ['result-body', 'result-table', 'board-result'])); await shot('06-衝線瞬間');
    frames(90);
    out.snaps.push(snap('done-90')); out.thumbs.push(thumb('result')); await shot('07-結算');
    out.notes.boardAfterRace1 = localStorage.getItem('nuts-racing-board-v1');

    // ---- 回首頁、排行榜 ----
    click('btn-title'); frames(10);
    click('btn-board'); out.doms.push(dom('board-open', ['board-title'])); frames(3); await shot('08-排行榜');
    click('btn-board-close'); frames(3);

    // ---- 車庫：每隻內建角色、每款車、每個顏色都換一次 ----
    click('btn-garage'); frames(10);
    out.doms.push(dom('garage', ['g-stats', 'g-pick'])); await shot('09-車庫');
    const garageLog = [];
    const nChars = $('g-chars').children.length, nKarts = $('g-karts').children.length;
    for (let i = 0; i < nChars; i++) {
      const def = g.CHARACTERS[i];
      if (def.upload) continue;   // 「我的角色」會開選檔視窗，不在自動測試裡點
      click($('g-chars').children[i]); frames(3);
      garageLog.push(['char', def.id, hash($('g-stats').innerHTML + $('g-pick').innerHTML), g.player.tune]);
      if (window.__shotBinding) frames(40);   // 截圖時等鏡頭轉到位（會多跑幾幀，所以截圖模式不比對 golden）
      await shot('10-角色-' + def.id);
    }
    for (let i = 0; i < nKarts; i++) {
      click($('g-karts').children[i]); frames(3);
      garageLog.push(['kart', g.KARTS[i].id, hash($('g-stats').innerHTML + $('g-pick').innerHTML), g.player.tune, sceneStats().meshes]);
      if (window.__shotBinding) frames(40);   // 截圖時等鏡頭轉到位（會多跑幾幀，所以截圖模式不比對 golden）
      await shot('11-車款-' + g.KARTS[i].id);
    }
    const nCol = $('swatches').children.length;
    for (let i = 0; i < nCol; i++) { click($('swatches').children[i]); frames(2); garageLog.push(['color', i, $('color-name').textContent, g.player.kart.color.getHexString()]); }
    // 最後選第 2 隻角色、第 2 款車、第 3 個顏色，第二場用這組跑
    click($('g-chars').children[1]); click($('g-karts').children[1]); click($('swatches').children[2]);
    frames(20);
    out.garage = garageLog;
    out.thumbs.push(thumb('garage'));
    out.notes.garageSel = localStorage.getItem('nuts-racing-garage-v1');
    out.world.sceneAfterGarage = sceneStats();
    click('btn-garage-done'); frames(5);

    // ---- 設定：每個開關都切一次 ----
    click('btn-settings'); frames(3);
    out.doms.push(dom('settings')); await shot('12-設定');
    const segs = ['seg-quality', 'seg-time', 'seg-face', 'seg-sound'];
    for (const id of segs) {
      const btns = [...document.querySelectorAll('#' + id + ' button')];
      const cur = btns.findIndex((b) => b.classList.contains('on'));
      for (let k = 1; k <= btns.length; k++) { btns[(cur + k) % btns.length].click(); frames(4); if (k === 1) { out.doms.push(dom(id + '-toggled')); if (id === 'seg-time' || id === 'seg-quality') out.thumbs.push(thumb(id + '-toggled')); } }
    }
    click('mb-sec-head'); frames(2); out.doms.push(dom('mb-open', ['mb-state', 'mb-sec-desc'])); await shot('13-設定-microbit展開'); click('mb-sec-head');
    click('btn-howto'); frames(2); out.doms.push(dom('tutorial-review')); await shot('14-重看教學'); click('tut-go'); frames(2);
    click('btn-settings-close'); frames(3);
    out.notes.localStorageKeys = Object.keys(localStorage).sort();

    // ---- 第二場：Enter 開賽、暫停、暫停中開設定、重新開始、回首頁 ----
    key('keydown', 'Enter'); frames(2);
    out.doms.push(dom('start-dialog-2', ['start-title']));
    key('keydown', 'Enter'); frames(300);
    for (let i = 0; i < 420; i++) frames(1, pilot);
    out.snaps.push(snap('race2-420'));
    key('keydown', 'Escape'); frames(5);
    out.doms.push(dom('paused')); await shot('15-暫停');
    const tPaused = g.time; frames(30);
    out.notes.timeFrozenWhilePaused = g.time === tPaused;
    click('pause-settings'); frames(3); out.doms.push(dom('paused-settings')); await shot('16-暫停中開設定');
    key('keydown', 'Escape'); frames(3); out.doms.push(dom('paused-back'));
    click('pause-resume'); for (let i = 0; i < 240; i++) frames(1, pilot);
    out.snaps.push(snap('race2-660')); out.thumbs.push(thumb('race2')); await shot('17-第二場');
    click('btn-pause'); frames(3); click('pause-restart'); frames(60);
    out.snaps.push(snap('race2-restart'));
    key('keydown', 'p'); frames(3); click('pause-title'); frames(20);
    releaseKeys();
    out.snaps.push(snap('title-again')); out.doms.push(dom('title-again'));

    out.world.sceneEnd = sceneStats();
    out.notes.rndTotal = window.__rnd.n;
    out.notes.errors = window.__errors.slice();
    out.notes.audio = g.audioState();
    return out;
  };
})();
