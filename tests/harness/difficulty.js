// 難度測試：三種難度各跑一場（同一個自動駕駛），對手應該一級比一級快。
// 用法：node tests/run.mjs --script tests/harness/difficulty.js
(() => {
  const FRAME_MS = 1000 / 60;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function pilot() {
    const g = window.__game, p = g.player, S = g.S, N = S.p.length;
    const look = (p.hint + 22) % N;
    const want = Math.atan2(S.p[look].x - p.pos.x, S.p[look].z - p.pos.z);
    let d = want - p.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    g.keys.left = d > 0.04; g.keys.right = d < -0.04;
    g.keys.down = Math.abs(d) > 0.30 && p.speed > 38;
    g.keys.up = !g.keys.down;
  }
  window.__run = async function () {
    for (let i = 0; i < 600 && !(window.__game && window.__game.state === 'title' && window.__frameCb); i++) await sleep(100);
    const g = window.__game; const out = {};
    localStorage.setItem('nuts-racing-tutorial-v1', '1'); localStorage.setItem('nuts-racing-coach-v1', '1');
    for (const d of ['easy', 'normal', 'hard']) {
      g.setDifficulty(d);
      g.startRace();
      let f = 0;
      while (g.state !== 'done' && f < 60 * 300) { pilot(); window.__frameCb(window.__tick(FRAME_MS)); f++; }
      const mine = g.player.finishTime;
      const ahead = g.rivals.filter((r) => r.finishTime).map((r) => +r.finishTime.toFixed(1));
      const prog = g.rivals.map((r) => +((r.lap - 1) + r.u).toFixed(2));   // 衝線當下各對手跑了幾圈
      for (let k = 0; k < 120; k++) window.__frameCb(window.__tick(FRAME_MS));
      out[d] = { rank: g.computeRank(), time: +mine.toFixed(2), finishedBeforeMe: ahead, rivalLaps: prog, nuts: g.player.nuts };
      document.getElementById('btn-title').click();
      for (let k = 0; k < 10; k++) window.__frameCb(window.__tick(FRAME_MS));
    }
    // 衝線當下對手平均跑了幾圈：輕鬆 < 普通 < 困難；名次不會越難越好
    const avg = (d) => out[d].rivalLaps.reduce((x, y) => x + y, 0) / out[d].rivalLaps.length;
    out.ok = avg('easy') < avg('normal') && avg('normal') < avg('hard') && out.easy.rank <= out.normal.rank && out.normal.rank <= out.hard.rank && !window.__errors.length;
    out.errors = window.__errors;
    return out;
  };
})();
