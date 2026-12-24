// 對話泡泡：車子頭上講話。每台車一個 div，用主鏡頭把車頭位置投影到畫面上；同一台車 3 秒內只講一句
import * as THREE from 'three';

const bubbles = [];
const bubbleBox = document.getElementById('bubbles');
function bubbleFor(racer) {
  let b = bubbles.find(x => x.racer === racer);
  if (!b) { const el = document.createElement('div'); el.className = 'bubble'; bubbleBox.appendChild(el); b = { racer, el, t: 0, cool: 0 }; bubbles.push(b); }
  return b;
}
export function say(racer, text, dur = 1.6) {
  const b = bubbleFor(racer);
  if (b.cool > 0) return;
  b.el.textContent = text; b.t = dur; b.cool = 3;
}
// 開新的一場：上一場沒講完的話不要帶過來
export function resetBubbles() { for (const b of bubbles) { b.t = 0; b.cool = 0; b.el.classList.remove('show'); } }

const _proj = new THREE.Vector3();
let bubbleLast = performance.now();
// paused：暫停時泡泡的時間不走；hidden：首頁和結算不顯示
export function updateBubbles(camera, paused, hidden) {
  const now = performance.now(), dt = paused ? 0 : Math.min(0.1, (now - bubbleLast) / 1000); bubbleLast = now;
  const W = window.innerWidth, H = window.innerHeight;
  for (const b of bubbles) {
    if (b.cool > 0) b.cool -= dt;
    if (b.t <= 0 || hidden) { b.el.classList.remove('show'); continue; }
    b.t -= dt;
    _proj.copy(b.racer.pos); _proj.y += 2.9; _proj.project(camera);
    const dist = b.racer.pos.distanceTo(camera.position);
    if (_proj.z > 1 || Math.abs(_proj.x) > 1.1 || Math.abs(_proj.y) > 1.1 || dist > 70) { b.el.classList.remove('show'); continue; }
    const sc = Math.max(0.55, Math.min(1.1, 12 / dist));
    b.el.style.transform = 'translate(-50%, -100%) translate(' + ((_proj.x + 1) / 2 * W).toFixed(0) + 'px,' + ((1 - _proj.y) / 2 * H).toFixed(0) + 'px) scale(' + sc.toFixed(2) + ')';
    b.el.classList.add('show');
  }
}
