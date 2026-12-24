// 排行榜：這台電腦跑完的前 10 名，存在 localStorage
import { KEYS, lsGet, lsSet } from './store.js';
import { fmt, esc } from './ui.js';

export function loadBoard() { try { return JSON.parse(lsGet(KEYS.board, '[]')); } catch (e) { return []; } }
export function saveBoard(b) { lsSet(KEYS.board, JSON.stringify(b.slice(0, 10))); }
// highlight：剛跑完的那一筆，表格裡標出來
export function renderBoard(elm, highlight) {
  const b = loadBoard();
  if (!b.length) { elm.innerHTML = '<div class="tiny">還沒有人跑完，你來當第一個</div>'; return; }
  elm.innerHTML = '<table>' + b.map((r, i) => '<tr class="' + (highlight && r.t === highlight.t && r.name === highlight.name ? 'me' : '') + '"><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td><td>' + fmt(r.t) + '</td><td class="tiny">' + r.date + '</td></tr>').join('') + '</table>';
}
