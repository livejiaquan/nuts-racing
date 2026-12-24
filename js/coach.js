// 教學提示：倒數時畫面下方的操作提示，以及第一場比賽前兩個彎道的「試試漂移」
import * as MBit from './microbit.js';
import { SAMPLES } from './track.js';
import { el } from './ui.js';
import { KEYS, lsGet, lsSet, lsDel } from './store.js';

// 現在用什麼在開車：連著 micro:bit 就是 mb，不然是鍵盤
export function inputKind() { return MBit.MB.connected ? 'mb' : 'kb'; }
const CTRL_HINT = {
  kb: '<kbd>↑</kbd> 油門<span class="sep">｜</span><kbd>↓</kbd> 煞車<span class="sep">｜</span><kbd>←</kbd><kbd>→</kbd> 轉彎<span class="sep">｜</span>按住 <kbd>↓</kbd> 再轉 = 漂移',
  mb: '左右傾斜 轉彎<span class="sep">｜</span><span class="mbk b">B</span> 油門<span class="sep">｜</span><span class="mbk a">A</span> 煞車<span class="sep">｜</span>按住 <span class="mbk a">A</span> 再傾斜 = 漂移'
};
let ctrlHintKind = '';
// show：倒數 3、2、1 和起跑後 2 秒內。鍵盤或 micro:bit 版本看當下有沒有連
export function updateCtrlHint(show) {
  if (show) { const k = inputKind(); if (k !== ctrlHintKind) { ctrlHintKind = k; el.ctrlHint.innerHTML = CTRL_HINT[k]; } }
  el.ctrlHint.classList.toggle('show', show);
}

// 第一場比賽：前兩個彎道前跳「這裡按住 ↓ 試試漂移」，兩個都跳過就記在這台電腦，之後不再出現（設定裡重看教學會再開）
export const COACH_LEAD = 70;   // 彎道前幾個取樣開始提示（約 100 公尺，全速大概 2 秒）
export const coach = { on: false, next: 0, timer: null };
export function coachStart() { coach.on = !lsGet(KEYS.coach); coach.next = 0; }
// cornerList：賽道上的彎道（照順序）；hint：玩家現在在第幾個取樣點
export function updateCoach(cornerList, hint) {
  if (!coach.on || coach.next >= 2 || !cornerList.length) return;
  const c = cornerList[coach.next];
  const d = (c.start - hint + SAMPLES) % SAMPLES;
  if (d > COACH_LEAD) return;
  const left = c.dir > 0;
  const kb = inputKind() === 'kb';
  el.coach.innerHTML = '前面' + (left ? '左' : '右') + '彎：按住 ' + (kb ? '<kbd>↓</kbd> 再按 <kbd>' + (left ? '←' : '→') + '</kbd>' : '<span class="mbk">A</span> 再往' + (left ? '左' : '右') + '傾斜') + ' 試試漂移';
  el.coach.classList.add('show');
  clearTimeout(coach.timer); coach.timer = setTimeout(() => el.coach.classList.remove('show'), 3200);
  coach.next++;
  if (coach.next >= 2) { coach.on = false; lsSet(KEYS.coach, '1'); }
}
export function coachReset() { lsDel(KEYS.coach); }
