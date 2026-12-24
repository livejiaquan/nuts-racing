// 效能量測：開機時間、每幀時間（含 GPU，用 gl.finish 等畫完）、純物理步時間、記憶體、draw call。
// 亂數固定種子、每幀時間戳是自己給的，所以兩個版本跑的是同一段路；計時用真的時鐘。
(() => {
  const FRAME_MS = 1000 / 60;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const now = () => window.__realNow();
  let ts = 0;

  function pilot() {
    const g = window.__game, p = g.player, S = g.S, N = S.p.length;
    const look = (p.hint + 22) % N;
    const want = Math.atan2(S.p[look].x - p.pos.x, S.p[look].z - p.pos.z);
    let d = want - p.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    g.keys.left = d > 0.04; g.keys.right = d < -0.04;
    g.keys.down = Math.abs(d) > 0.30 && p.speed > 38;
    g.keys.up = !g.keys.down;
  }
  function frame(each) { if (each) each(); ts += FRAME_MS; window.__frameCb(ts); }
  function stats(a) {
    const s = a.slice().sort((x, y) => x - y), n = s.length;
    return { mean: +(a.reduce((x, y) => x + y, 0) / n).toFixed(3), median: +s[Math.floor(n / 2)].toFixed(3), p95: +s[Math.floor(n * 0.95)].toFixed(3), min: +s[0].toFixed(3), max: +s[n - 1].toFixed(3), n };
  }
  function timedFrames(n, each) {
    const gl = window.__game.fx.renderer.getContext(), out = [];
    for (let i = 0; i < n; i++) { const t0 = now(); frame(each); gl.finish(); out.push(now() - t0); }
    return stats(out);
  }
  function heap() {
    if (typeof gc === 'function') { gc(); gc(); }
    return performance.memory ? performance.memory.usedJSHeapSize : null;
  }

  window.__runBench = async function () {
    for (let i = 0; i < 600 && !(window.__game && window.__game.state === 'title' && window.__frameCb); i++) await sleep(50);
    const g = window.__game;
    if (!g || g.state !== 'title') throw new Error('開機沒有進到首頁 ' + JSON.stringify(window.__errors));
    await sleep(300);
    ts = 1e7;   // 固定的起點（不是真實時鐘）：每幀的 dt 才會逐位元相同，每次跑的物理步數才一樣
    const out = {};
    const gl = g.fx.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    out.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
    out.canvas = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    out.bootMs = +(window.__bootDone - window.__t0).toFixed(1);          // 從頁面第一支 script 到主迴圈第一次要 rAF
    out.bootFromNavMs = +window.__bootDone.toFixed(1);                  // 從開始導覽算起
    out.rndAfterBoot = window.__rnd.n;

    for (let i = 0; i < 120; i++) frame();                              // 暖機：shader 編譯、貼圖上傳
    out.frameTitle = timedFrames(300);
    out.heapTitle = heap();
    out.memTitle = { geometries: g.fx.renderer.info.memory.geometries, textures: g.fx.renderer.info.memory.textures, programs: g.fx.renderer.info.programs.length };
    out.measureTitle = g.measure();

    $('btn-start').click(); $('btn-go').click(); if (!$('tutorial').classList.contains('hide')) $('tut-go').click();
    for (let i = 0; i < 300; i++) frame();                              // 倒數
    for (let i = 0; i < 180; i++) frame(pilot);                         // 起跑加速
    out.frameRace = timedFrames(900, pilot);                            // 15 秒比賽畫面
    out.measureRace = g.measure();
    const t0 = now();
    for (let i = 0; i < 6000; i++) { pilot(); g.step(1); }              // 純物理 100 秒（不畫）
    out.physicsUsPerStep = +((now() - t0) * 1000 / 6000).toFixed(2);
    out.stateAfter = { state: g.state, time: +g.time.toFixed(3), rnd: window.__rnd.n };
    out.heapRace = heap();
    out.memRace = { geometries: g.fx.renderer.info.memory.geometries, textures: g.fx.renderer.info.memory.textures, programs: g.fx.renderer.info.programs.length };
    out.errors = window.__errors.slice();
    return out;
  };
})();
