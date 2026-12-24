// HUD 的兩張 2D 畫布：右下角的數位時速表、左下角的小地圖
import { el } from './ui.js';
import { ROADS } from './osm_data.js';

const gctx = el.gauge.getContext('2d');
const mctx = el.minimap.getContext('2d');

// 數位式時速表：上排換檔燈、中間大數字、下面一條弧形速度帶，右下三顆狀態燈。沒有指針
let gaugeSpeed = 0, gaugeBlink = 0;
function arcSeg(cx, cy, r, a0, a1, color, width, glow) {
  gctx.strokeStyle = color; gctx.lineWidth = width;
  gctx.shadowColor = glow ? color : 'transparent'; gctx.shadowBlur = glow ? 10 : 0;
  gctx.beginPath(); gctx.arc(cx, cy, r, a0, a1); gctx.stroke();
  gctx.shadowBlur = 0;
}
export function drawGauge(player, racing) {
  const W = el.gauge.width, H = el.gauge.height;
  gctx.clearRect(0, 0, W, H);
  const kmh = Math.abs(player.speed) * 2.2, maxK = 170;
  gaugeSpeed += (kmh - gaugeSpeed) * 0.3;
  const pct = Math.min(1, gaugeSpeed / maxK);
  const boosting = player.boost > 0;
  // 弧形速度帶：圓心在下面，只畫上半圈的一段
  const cx = W / 2, cy = H - 14, R = 92;
  const a0 = Math.PI * 1.12, a1 = Math.PI * 1.88;
  gctx.lineCap = 'round';
  arcSeg(cx, cy, R, a0, a1, 'rgba(253,246,227,.12)', 16, false);
  gctx.lineCap = 'butt';
  const N = 30, span = (a1 - a0), gap = span / N * 0.22;
  const lit = pct * N;
  for (let i = 0; i < N; i++) {
    const f = i / N;
    const col = boosting ? '#FFB043' : (f < 0.6 ? '#49E07A' : f < 0.82 ? '#FFD34D' : '#FF4B4B');
    const on = i < lit;
    const s0 = a0 + span * f + gap / 2, s1 = a0 + span * (i + 1) / N - gap / 2;
    arcSeg(cx, cy, R, s0, s1, on ? col : 'rgba(253,246,227,.07)', on ? 12 : 8, on && i >= lit - 3);
  }
  // 大數字
  gctx.textAlign = 'center'; gctx.textBaseline = 'alphabetic';
  gctx.fillStyle = boosting ? '#FFB043' : '#FDF6E3';
  gctx.shadowColor = boosting ? '#FF9A3C' : 'rgba(0,0,0,.4)'; gctx.shadowBlur = boosting ? 18 : 4;
  gctx.font = '60px "Russo One",ui-monospace,monospace';
  gctx.fillText(String(Math.round(gaugeSpeed)), cx, cy - 10);
  gctx.shadowBlur = 0;
  gctx.fillStyle = 'rgba(253,246,227,.6)'; gctx.font = '700 11px sans-serif'; gctx.fillText('km/h', cx, cy + 6);
  // 檔位（左下）
  const gear = player.speed < 1 ? 'N' : Math.min(6, 1 + Math.floor(kmh / 28));
  gctx.fillStyle = 'rgba(253,246,227,.1)'; gctx.beginPath(); gctx.roundRect(10, H - 40, 40, 32, 8); gctx.fill();
  gctx.fillStyle = 'rgba(253,246,227,.6)'; gctx.font = '700 9px sans-serif'; gctx.fillText('檔', 30, H - 30);
  gctx.fillStyle = '#FDF6E3'; gctx.font = '20px "Russo One",ui-monospace,monospace'; gctx.fillText(String(gear), 30, H - 12);
  // 狀態燈（右下）：油門、煞車、漂移／加速
  const lamp = (x, on, color, text) => {
    gctx.fillStyle = on ? color : 'rgba(253,246,227,.12)';
    gctx.shadowColor = color; gctx.shadowBlur = on ? 10 : 0;
    gctx.beginPath(); gctx.arc(x, H - 27, 5, 0, 7); gctx.fill(); gctx.shadowBlur = 0;
    gctx.fillStyle = on ? '#FFF' : 'rgba(253,246,227,.45)'; gctx.font = '700 9px sans-serif'; gctx.fillText(text, x, H - 10);
  };
  lamp(W - 74, player.throttle && racing, '#49E07A', '油門');
  lamp(W - 48, player.braking, '#FF3B3B', '煞車');
  lamp(W - 22, boosting || player.drift !== 0, player.drift ? '#59C8FF' : '#FF9A3C', player.drift ? '漂移' : '加速');
  // 換檔燈：上面一排 9 顆，綠→黃→紅，接近極速全部閃藍
  gaugeBlink += 0.25;
  const n = 9, litN = Math.round(pct * n), redline = pct > 0.95;
  for (let i = 0; i < n; i++) {
    const x = cx - (n - 1) * 11 + i * 22;
    let col = i < 3 ? '#49E07A' : i < 6 ? '#FFD34D' : '#FF4B4B';
    let on = i < litN;
    if (redline) { on = Math.sin(gaugeBlink) > 0; col = '#59C8FF'; }
    gctx.fillStyle = on ? col : 'rgba(253,246,227,.1)';
    gctx.shadowColor = col; gctx.shadowBlur = on ? 8 : 0;
    gctx.beginPath(); gctx.roundRect(x - 7, 8, 14, 7, 3); gctx.fill();
  }
  gctx.shadowBlur = 0;
}

const mini = { base: null, sx: 1, sz: 1, ox: 0, oz: 0 };
export function buildMinimap(S) {
  const W = el.minimap.width, H = el.minimap.height;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of S.p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const pad = 16;
  minX -= 120; maxX += 120; minZ -= 120; maxZ += 120;
  const sc2 = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxZ - minZ));
  mini.sx = sc2; mini.sz = sc2; mini.ox = pad - minX * sc2 + ((W - pad * 2) - (maxX - minX) * sc2) / 2; mini.oz = pad - minZ * sc2 + ((H - pad * 2) - (maxZ - minZ) * sc2) / 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = 'rgba(253,246,227,.28)'; g.lineWidth = 2;
  for (const r of ROADS) { g.beginPath(); r.pts.forEach((p, i) => { const x = p[0] * sc2 + mini.ox, y = p[1] * sc2 + mini.oz; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
  g.strokeStyle = 'rgba(253,246,227,.95)'; g.lineWidth = 8; path(g); g.stroke();
  g.strokeStyle = '#E8743B'; g.lineWidth = 5; path(g); g.stroke();
  const s0 = S.p[0];
  g.fillStyle = '#FDF6E3'; g.beginPath(); g.arc(s0.x * sc2 + mini.ox, s0.z * sc2 + mini.oz, 4, 0, 7); g.fill();
  mini.base = c;
  function path(g) { g.beginPath(); S.p.forEach((p, i) => { const x = p.x * sc2 + mini.ox, y = p.z * sc2 + mini.oz; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); }
}
export function drawMinimap(player, rivals) {
  const W = el.minimap.width, H = el.minimap.height;
  mctx.clearRect(0, 0, W, H);
  mctx.drawImage(mini.base, 0, 0);
  for (const r of rivals) {
    mctx.fillStyle = '#' + r.kart.color.getHexString();
    mctx.beginPath(); mctx.arc(r.pos.x * mini.sx + mini.ox, r.pos.z * mini.sz + mini.oz, 4, 0, 7); mctx.fill();
  }
  const px = player.pos.x * mini.sx + mini.ox, pz = player.pos.z * mini.sz + mini.oz;
  mctx.fillStyle = '#FDF6E3'; mctx.beginPath(); mctx.arc(px, pz, 7, 0, 7); mctx.fill();
  mctx.fillStyle = '#E8743B'; mctx.beginPath(); mctx.arc(px, pz, 5, 0, 7); mctx.fill();
}
