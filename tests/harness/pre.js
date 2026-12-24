// 測試前置：由 tests/run.mjs 的測試伺服器插在 index.html 最前面，正式版不會載入這支。
// 做三件事：亂數改成固定種子、把主迴圈的 requestAnimationFrame 接到測試手上、（golden 模式）時鐘改成假的。
(() => {
  const T = window.__TEST || { seed: 12345, mode: 'golden' };
  // mulberry32：固定種子的亂數，順便數被叫了幾次（重構前後次數要一樣）
  // three.js 每建立一個物件、幾何、材質、貼圖都會用 Math.random 產生 UUID。那些呼叫如果和遊戲共用同一條亂數，
  // 只要多建或少建一個物件，後面整串就位移、整個世界長得不一樣。所以測試伺服器把 three.js 裡 generateUUID 的亂數
  // 換成 window.__uuidRnd（見 run.mjs），和遊戲的亂數分成兩條。
  const make = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const gameRnd = make(T.seed);
  const rnd = { n: 0 };
  Math.random = () => { rnd.n++; return gameRnd(); };
  window.__uuidRnd = make(T.seed ^ 0x5bd1e995);
  window.__rnd = rnd;

  // 主迴圈：遊戲每幀結尾會再要一次 rAF，這裡只把 callback 存起來，由測試一幀一幀叫
  window.__realRaf = window.requestAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);
  window.requestAnimationFrame = (cb) => { if (!window.__bootDone) window.__bootDone = realNow(); window.__frameCb = cb; return 1; };

  // 時鐘
  window.__realNow = realNow;
  if (T.mode === 'golden') {
    let fake = 100000;
    performance.now = () => fake;
    window.__tick = (ms) => { fake += ms; return fake; };
    Date.prototype.toLocaleDateString = () => '12/7';   // 排行榜的日期固定，golden 才不會隔天就不一樣
  } else {
    window.__tick = () => realNow();
  }
  window.__t0 = realNow();

  // 開機每個階段結束時亂數被叫了幾次：重構後世界長得不一樣時，用這個找是哪個階段變了
  window.__stages = [];
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('load-pct');
    if (el) new MutationObserver(() => window.__stages.push([el.textContent, rnd.n])).observe(el, { childList: true, characterData: true, subtree: true });
  });

  // 截圖：run.mjs 加 --shots 時會提供 __shotBinding；頁面叫 __shot(名字) 後等它拍完再繼續。沒開就直接過
  window.__shotWait = {};
  window.__shot = (label) => new Promise((res) => {
    if (!window.__shotBinding) return res();
    window.__shotWait[label] = res;
    window.__realRaf(() => window.__realRaf(() => window.__shotBinding(label)));   // 等畫面真的送出去再拍
  });

  window.__errors = [];
  window.addEventListener('error', (e) => window.__errors.push(String(e.message || e.error)));
  window.addEventListener('unhandledrejection', (e) => window.__errors.push('unhandledrejection: ' + String(e.reason && e.reason.message || e.reason)));
})();
