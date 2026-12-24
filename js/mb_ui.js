// micro:bit 的介面：設定頁裡那個可展開的區塊（連接、橋接、校正、速率），以及比賽中右上角的連線狀態片
import * as MBit from './microbit.js';
import { el, toast, errText } from './ui.js';
import { SFX } from './audio.js';

// 設定頁 micro:bit 區塊的狀態文字、按鈕字樣、傾斜指針
export function updateMbUI() {
  el.mbState.textContent = MBit.MB.status;
  el.mbBtn.textContent = MBit.MB.connected ? '中斷連線' : '連接 micro:bit';
  el.tilt.style.left = (50 + MBit.MB.steer * 46) + '%';
  el.mbSecDesc.textContent = MBit.MB.connected ? MBit.MB.status : '用鍵盤玩的話不用管這裡';
}
// 比賽畫面的狀態片：連著而且 0.7 秒內有收到資料才顯示
export function updateMbChip() {
  const live = MBit.MB.connected && performance.now() - MBit.MB.lastData < 700;
  el.mbChip.classList.toggle('hide', !live);
  if (live) el.mbChipTilt.textContent = String(Math.round(MBit.MB.rawRoll - MBit.MB.zero));
}
// 區塊預設收合，點標題展開
export function setMbOpen(open) { el.mbSec.classList.toggle('open', open); }
document.getElementById('mb-sec-head').addEventListener('click', () => { setMbOpen(!el.mbSec.classList.contains('open')); SFX.click(); });

const ONLINE = location.protocol === 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
if (ONLINE) {
  document.getElementById('mb-hint').textContent = '傾斜轉彎，B 油門、A 煞車。Chrome／Edge 按「連接 micro:bit」選 mbed Serial Port（最簡單）。電腦有跑橋接程式的話也可以按「用橋接程式連」。板子要先燒好下面的 .hex。';
}

el.mbBtn.disabled = !MBit.serialAvailable;
if (!MBit.serialAvailable) { MBit.MB.status = '這個瀏覽器沒有 Web Serial，請用「橋接」'; }
el.mbBtn.addEventListener('click', async () => { try { await MBit.connect(); } catch (err) { MBit.MB.status = '連線失敗：' + errText(err); } });
document.getElementById('mb-bridge').addEventListener('click', async () => { try { await MBit.connectBridge(); } catch (err) { MBit.MB.status = String(errText(err)); } });
document.getElementById('mb-zero').addEventListener('click', () => { MBit.zero(); toast('方向盤已置中'); });
el.mbBaud.addEventListener('click', () => { el.mbBaud.textContent = String(MBit.toggleBaud()); toast('序列速率改成 ' + MBit.MB.baud + '，請重新連接'); });
