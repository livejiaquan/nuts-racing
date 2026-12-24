// 介面小工具：常用的 DOM 元素、時間格式、提示、橫幅、倒數燈、分段按鈕
import { SFX } from './audio.js';

const $ = (id) => document.getElementById(id);
export const el = {
  lap: $('hud-lap'), time: $('hud-time'), rank: $('hud-rank'), nuts: $('hud-nuts'), gauge: $('gauge'),
  minimap: $('minimap'), count: $('countdown'), lightsBox: $('lights'), toast: $('toast'),
  banner: $('banner'), boost: $('boost-tag'), hud: $('hud'), driftBar: $('drift-bar'), driftFill: $('drift-fill'),
  title: $('title'), result: $('result'), resultBody: $('result-body'), resultTable: $('result-table'),
  mbState: $('mb-state'), mbBtn: $('mb-connect'), mbBaud: $('mb-baud'),
  tilt: $('tilt-needle'), street: $('hud-street'), colorName: $('color-name'), swatches: $('swatches'),
  tutorial: $('tutorial'), startDlg: $('start-dlg'), startTitle: $('start-title'), nameInput: $('player-name'),
  settings: $('settings'), board: $('board-drawer'), mbChip: $('mb-chip'), mbChipTilt: $('mb-chip-tilt'),
  mbSec: $('mb-sec'), mbSecDesc: $('mb-sec-desc'), gear: $('btn-gear'),
  ctrlHint: $('ctrl-hint'), coach: $('coach'), tutGo: $('tut-go'), tutSkip: $('tut-skip'),
  vignette: $('vignette'), boardTitle: $('board-title'), boardResult: $('board-result')
};

export function fmt(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return (m > 0 ? m + ':' + (s < 10 ? '0' : '') : '') + s.toFixed(2) + (m > 0 ? '' : ' 秒');
}
export const cssHex = (n) => '#' + n.toString(16).padStart(6, '0');           // 0xE8743B → '#e8743b'
export const errText = (err) => (err && err.message ? err.message : err);     // 例外 → 給人看的字
export const esc = (s) => s.replace(/</g, '&lt;');                            // 放進 innerHTML 前先擋掉標籤

// 值有變才寫進 DOM（每幀都會叫，沒變就什麼都不做）
export function setText(node, v) { if (node._v !== v) { node._v = v; node.textContent = v; } }

let toastTimer = null;
export function toast(msg) {
  el.toast.textContent = msg; el.toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1100);
}
let bannerTimer = null;
export function showBanner(text, cls = '', ms = 1800) {
  el.banner.textContent = text; el.banner.className = 'show ' + cls;
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { el.banner.className = ''; }, ms);
}
export function setLights(n, go) {
  const dots = el.lightsBox.children;
  for (let i = 0; i < dots.length; i++) dots[i].className = go ? 'on go' : (i < n ? 'on' : '');
}

// 分段按鈕（輕鬆／普通／困難、開／關、高／低…）：亮起選到的那顆
export function setSeg(id, v) { document.querySelectorAll('#' + id + ' button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
export function onSeg(id, fn) { document.querySelectorAll('#' + id + ' button').forEach(b => b.addEventListener('click', () => { fn(b.dataset.v); SFX.click(); })); }
