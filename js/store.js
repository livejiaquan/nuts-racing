// 記在這台電腦（localStorage）的東西：key 集中在這裡，讀寫都包好例外（無痕模式或被停用時不會壞掉）
export const KEYS = {
  garage: 'nuts-racing-garage-v1',      // 車庫選的角色、車款、顏色（JSON）
  board: 'nuts-racing-board-v1',        // 排行榜前 10 名（JSON）
  name: 'nuts-racing-name',             // 上次輸入的名字
  difficulty: 'nuts-racing-difficulty', // easy／normal／hard
  time: 'nuts-racing-time',             // day／dusk
  face: 'nuts-racing-facecam',          // 車手小畫面 on／off
  tutorial: 'nuts-racing-tutorial-v1',  // 看過教學卡
  coach: 'nuts-racing-coach-v1'         // 跳過彎道提示
};
export function lsGet(key, fallback = null) {
  try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
}
export function lsSet(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }
export function lsDel(key) { try { localStorage.removeItem(key); } catch (e) {} }
// 讀一個「只能是 table 裡某個 key」的設定，不合法就用 fallback
export function lsChoice(key, table, fallback) { const v = lsGet(key); return table[v] ? v : fallback; }
