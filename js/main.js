// 核果賽車 3D — 主程式
import * as THREE from 'three';
import { pick, createRenderer, createScene, addClouds, addLights, followShadow, addGround, addMountains, addTrees } from './world.js';
import { SAMPLES, buildCurve, sampleCurve, nearest, buildRoad, buildGate, placeItems, syncItems, buildCornerGear, buildBridges } from './track.js';
import { buildKaohsiung } from './kaohsiung.js';
import { buildCityRoads, buildBuildings, buildStreetFurniture, buildLandmarks, buildCrosswalks, parkTreeSpots, buildParkedCars, buildParkTrees, CITY_RUNS } from './city.js';
import { loadModels, cullByDistance, buildChunks, CHUNKS } from './models.js';
import { buildAtmosphere, setTimeOfDay, ATMOS, PRESETS, sunOnScreen, updateWater } from './atmos.js';
import { buildTraffic, updateTraffic } from './traffic.js';
import { KART_COLORS, animateKart, setCharacter } from './kart.js';
import { buildCharacter, CHAR_IDS } from './characters.js';
import { CHARACTERS, KARTS, STAT_NAMES, totalStats, sel, loadGarageSel, saveGarageSel, currentCharacter, currentKart } from './garage.js';
import { parseDriver, fitDriver, guessRot, saveDriver, loadSavedDriver, clearSavedDriver } from './driver.js';
import * as MBit from './microbit.js';
import { SFX, engineStart, engineUpdate, bgmStart, bgmSet, setMuted, isMuted, skidUpdate, audioState } from './audio.js';
import { PostFX } from './fx.js';
import { SkidMarks } from './skid.js';
import { KEYS, lsGet, lsSet, lsChoice } from './store.js';
import { el, fmt, setText, toast, showBanner, setLights, setSeg, onSeg, cssHex, errText, esc } from './ui.js';
import { Particles } from './particles.js';
import { drawGauge, buildMinimap, drawMinimap } from './hud.js';
import { say, resetBubbles, updateBubbles } from './bubbles.js';
import { loadBoard, saveBoard, renderBoard } from './board.js';
import { inputKind, updateCtrlHint, COACH_LEAD, coach, coachStart, updateCoach, coachReset } from './coach.js';
import { updateMbUI, updateMbChip, setMbOpen } from './mb_ui.js';
import { face, setMood, updateFace, drawFaceCam, isFaceOn, setFaceOn } from './facecam.js';
import { POWERUPS, buildItemBoxes, updateItemBoxes, resetItemBoxes, hitItemBox, pickPowerup, makeBanana, makeMissile } from './powerups.js';

// ---------- 參數（想調手感就改這裡） ----------
const TOTAL_LAPS = 2;        // 這條賽道一圈約 2.6 公里，2 圈剛好
const MAX_SPEED = 58;        // 公尺/秒
const BOOST_MAX = 74;
const ACCEL = 20;
const BRAKE = 55;
const DRAG = 9;
const OFFROAD_MAX = 20;
const RIVAL_COUNT = 7;
const STEP = 1 / 60;         // 物理固定時步，不同電腦手感一樣
// 漂移：按住煞車（A／↓）＋轉向＋夠快就甩尾；放開依蓄力給加速
const DRIFT_T1 = 0.8, DRIFT_T2 = 1.8;   // 蓄力秒數：藍火花 → 橘火花

// ---------- 基本建置 ----------
const canvas = document.getElementById('cv');
const renderer = createRenderer(canvas);
const scene = createScene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.5, 1600);
const UP = new THREE.Vector3(0, 1, 0);
let fx = null, skid = null;
let clouds, lights, S, items, landmarks;

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (fx) { const sz = renderer.getDrawingBufferSize(new THREE.Vector2()); fx.setSize(sz.x, sz.y); }
}
window.addEventListener('resize', resize);
resize();

// ---------- 載入畫面 ----------
const loadEl = { box: document.getElementById('loading'), bar: document.getElementById('load-bar'), tip: document.getElementById('load-tip'), pct: document.getElementById('load-pct') };
const TIPS = ['按住煞車進彎可以漂移，放開會加速', '核果在彎道裡會擺在內側，照著吃就是賽車線', '綠色加速板踩中央最有效', '港景高架沒有護欄，衝太快會掉下去', 'micro:bit 擺平按「校正置中」再開', '撞到三角錐會打滑，看到橘色箭頭先減速'];
async function stage(pct, text, fn) {
  loadEl.bar.style.width = pct + '%';
  loadEl.pct.textContent = text;
  await new Promise(r => setTimeout(r, 0));
  if (fn) fn();
}

// ---------- 車輛 ----------
// 數值 1～5 → 手感：極速 ±10%、加速 ±24%、操控 ±20%、越野極速 ±50%、重量影響碰撞
function tuneFrom(stats) {
  return {
    maxSpeed: MAX_SPEED * (1 + (stats.speed - 3) * 0.05),
    boostMax: MAX_SPEED * (1 + (stats.speed - 3) * 0.05) + (BOOST_MAX - MAX_SPEED),
    accel: ACCEL * (1 + (stats.accel - 3) * 0.12),
    handling: 1 + (stats.handling - 3) * 0.1,
    offroadMax: OFFROAD_MAX * (1 + (stats.offroad - 3) * 0.25),
    weight: stats.weight
  };
}
const DEFAULT_TUNE = tuneFrom({ speed: 3, accel: 3, handling: 3, offroad: 3, weight: 3 });
function makeRacer(colorHex, kartDef = KARTS[0], charId = null) {
  const k = kartDef.build(colorHex);
  if (charId) setCharacter(k, buildCharacter(charId, false));   // 對手的角色不用表情零件
  scene.add(k.group);
  return {
    kart: k, pos: new THREE.Vector3(), vel: new THREE.Vector3(), heading: 0, speed: 0, prevSpeed: 0,
    steer: 0, hint: 0, lap: 1, lapMax: 1, prog: 0, prevIndex: 0, boost: 0, spin: 0, offroad: false,
    nuts: 0, finishTime: 0, laps: [], lapStart: 0,
    drift: 0, driftCharge: 0, pitch: 0, susp: 0, suspVel: 0, visYaw: 0, shield: 0, big: 0, tune: DEFAULT_TUNE
  };
}

let player = null;
const rivals = [];
const RIVALS = [['藍藍', 0x3F8FD6], ['紫紫', 0x8E4FC0], ['黃黃', 0xE8C21A], ['綠綠', 0x2E8B57], ['粉粉', 0xF07AA8], ['青青', 0x1FB7B7], ['白白', 0xF2F2F2], ['棕棕', 0xB5651D]];

function forwardOf(h, out) { return out.set(Math.sin(h), 0, Math.cos(h)); }
function rightOf(h, out) { return out.set(-Math.cos(h), 0, Math.sin(h)); }

function placeOnTrack(racer, index, lat, back = 0) {
  const p = S.p[index], r = S.r[index], t = S.t[index];
  racer.pos.set(p.x + r.x * lat - t.x * back, p.y, p.z + r.z * lat - t.z * back);
  racer.heading = Math.atan2(t.x, t.z);
  racer.vel.set(0, 0, 0); racer.speed = 0; racer.prevSpeed = 0;
  racer.hint = nearest(S, racer.pos, -1).index; racer.prevIndex = racer.hint;
  // prog 是從起跑線算起、連續累計的取樣數（可負）；起跑線後面出發就是負的，過線一次等於一圈
  racer.lap = back > 0 ? 0 : 1; racer.lapMax = racer.lap; racer.prog = back > 0 ? racer.hint - SAMPLES : racer.hint;
  racer.boost = 0; racer.falling = false; racer.airborne = false; racer.vy = 0; racer.spin = 0; racer.nuts = 0; racer.finishTime = 0; racer.laps = []; racer.lapStart = 0;
  racer.drift = 0; racer.driftCharge = 0; racer.pitch = 0; racer.susp = 0; racer.suspVel = 0; racer.visYaw = 0;
  racer.shield = 0; racer.big = 0; racer.zap = 0; racer.spinT = 0; racer.kart.group.scale.setScalar(1);
  racer.kart.group.position.copy(racer.pos);
  racer.kart.group.rotation.set(0, racer.heading, 0);
}

function resetRace() {
  placeOnTrack(player, 0, 0, 10);
  const D = DIFFICULTIES[difficulty];
  rivals.forEach((r, i) => {
    const idx = 8 + Math.floor(i / 2) * 10;
    const lat = (i % 2 ? 1 : -1) * 3.2;
    placeOnTrack(r, idx, lat);
    r.u = idx / SAMPLES; r.lat = lat; r.targetLat = lat; r.wasAhead = true;
    r.base = MAX_SPEED * (D.base + D.step * i);   // 7 台從慢到快排開，範圍看難度
  });
  for (const n of items.nuts) n.alive = true;
  resetItemBoxes(items.boxes);
  clearHazards(); lastPowerup = null; roulette.t = 0; rouletteEl.classList.add('hide');
  shieldMesh.visible = false;   // 護盾泡泡只在比賽中每步更新，重新開始或回首頁時要自己關掉
  for (const c of items.cones) { c.hit = 0; c.vel = null; c.rot.set(0, 0, 0); const p = S.p[c.index], r = S.r[c.index]; c.pos.set(p.x + r.x * c.lat, p.y, p.z + r.z * c.lat); }
  syncItems(items, camera.quaternion, camera.position);
  skid.clear();
  raceTime = 0; countdown = 3.99; prevLapTime = 0;
}

// ---------- 輸入 ----------
const keys = { left: false, right: false, up: false, down: false };
const KEYMAP = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down' };
function typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'); }   // 在名字欄打字時不要搶走 a/d/w/s
window.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !tutorialOpen()) {
    if (startDlgOpen()) { e.preventDefault(); confirmStart(); return; }
    if (gameState === 'title' && !overlayOpen() && !garage.on) { openStartDialog(); return; }
    if (gameState === 'done' && !overlayOpen()) { startRace(); return; }
  }
  if (e.key === 'Escape' && closeOverlays()) return;
  if ((e.key === 'Escape' || e.key === 'p' || e.key === 'P') && (gameState === 'race' || gameState === 'countdown')) { togglePause(); return; }
  if (typing(e)) return;
  const k = KEYMAP[e.key]; if (k) { keys[k] = true; e.preventDefault(); }
});
window.addEventListener('keyup', e => { if (typing(e)) return; const k = KEYMAP[e.key]; if (k) keys[k] = false; });

// ---------- 粒子（類別在 particles.js） ----------
let flame, dust, sparkle, smoke, sparkB, sparkO;

// ---------- 遊戲狀態 ----------
let gameState = 'loading';   // loading | title | countdown | race | done
let raceTime = 0, countdown = 0, lastCount = 4, prevLapTime = 0;
let shake = 0, hitSlow = 0;
const tmpF = new THREE.Vector3(), tmpR = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpW = new THREE.Vector3(), tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();

function getInput(dt) {
  const tilt = MBit.steer(dt);
  let steer, gas, brake;
  if (tilt !== null) { steer = tilt; gas = MBit.MB.b; brake = MBit.MB.a; }   // 像開車：右手 B 油門、左手 A 煞車
  else { steer = (keys.left ? -1 : 0) + (keys.right ? 1 : 0); gas = keys.up; brake = keys.down; }
  return { steer, gas, brake };
}

// 玩家的一個物理步。分成幾段依序做，順序不能換：後面的段落會用到前面算好的速度、位置，以及共用的暫存向量 tmpF（車頭方向）、tmpR（右邊）
function updatePlayer(dt) {
  const inp = getInput(dt);
  const p = player;
  const T = p.tune || DEFAULT_TUNE;
  const pct = Math.min(1, p.speed / T.maxSpeed);   // 這一步開始時的速度比例（轉向用）
  p.prevSpeed = p.speed;
  const drifting = stepDrift(p, T, inp, dt);         // 這一步開始時有沒有在漂移；中途被撞掉也照「有」算完這一步
  stepControls(p, T, inp, pct, drifting, dt);
  const n = stepRoad(p, T, drifting, dt);
  const roadY = stepVertical(p, n, dt);
  stepLap(p, n);
  stepPickups(p, T, dt);
  stepRivalBumps(p, T);
  emitDriveParticles(p, drifting);
  stepPose(p, drifting, roadY, dt);
}

function stepDrift(p, T, inp, dt) {
  // ----- 漂移 -----
  const canDrift = Math.abs(inp.steer) > 0.35 && p.speed > (T.maxSpeed * 0.42) && !p.offroad && !p.airborne && !p.falling;
  if (!p.drift && inp.brake && canDrift) {
    p.drift = inp.steer < 0 ? -1 : 1; p.driftCharge = 0;
    SFX.click();
  }
  if (p.drift) {
    const keep = inp.brake && p.speed > T.maxSpeed * 0.28 && !p.offroad && !p.airborne && !p.falling;
    if (keep) {
      p.driftCharge += dt;
      if (Math.abs(p.driftCharge - DRIFT_T1) < dt) SFX.nut();
      if (Math.abs(p.driftCharge - DRIFT_T2) < dt) SFX.boost();
    } else {
      // 放開：依蓄力給加速
      const c = p.driftCharge;
      if (c >= DRIFT_T2) { p.boost = Math.max(p.boost, 1.4); p.speed = Math.min(T.boostMax, p.speed + 10); SFX.boost(); SFX.whoosh(); toast('超級加速！'); showBanner('SUPER BOOST', 'boost'); setMood('happy', 1.2); say(player, '衝啊！'); }
      else if (c >= DRIFT_T1) { p.boost = Math.max(p.boost, 0.7); p.speed = Math.min(T.boostMax, p.speed + 5); SFX.boost(); toast('漂移加速！'); }
      p.drift = 0; p.driftCharge = 0;
    }
  }
  return p.drift !== 0;
}

function stepControls(p, T, inp, pct, drifting, dt) {
  // ----- 轉向：高速時轉得少一點；漂移時往漂移方向多轉、還能用方向微調 -----
  let steerAmount = inp.steer * (1.0 - 0.45 * pct);
  if (drifting) steerAmount = p.drift * 0.55 + inp.steer * 0.55;
  p.steer += (steerAmount - p.steer) * Math.min(1, dt * 12);
  let turn = p.steer * (drifting ? 2.9 : 2.3) * T.handling * Math.min(1, p.speed / 10);
  if (p.spin > 0) { p.spin -= dt; turn += Math.sin(p.spin * 25) * 3.5; }
  p.heading -= turn * dt;   // heading 變大是左轉，所以右轉要減

  // ----- 油門／煞車 -----
  p.braking = !!inp.brake && p.speed > 2 && !drifting;
  p.throttle = !!inp.gas;
  if (drifting) {
    p.speed -= 5 * dt;                                   // 漂移時只慢一點點
    if (inp.gas) p.speed += T.accel * 0.5 * dt;
  } else if (inp.brake) p.speed -= BRAKE * dt;           // 煞到底會慢慢倒車（最多 -8）
  else if (inp.gas) p.speed += T.accel * dt;
  else if (p.speed > 0) p.speed = Math.max(0, p.speed - DRAG * dt);
  else if (p.speed < 0) p.speed = Math.min(0, p.speed + DRAG * dt);
  if (p.boost > 0) { p.boost -= dt; p.speed += T.accel * 1.6 * dt; }
}

// 回傳離車最近的賽道取樣點（多帶一個 absLat：移動前離中線多遠）
function stepRoad(p, T, drifting, dt) {
  // ----- 路面判定 -----
  const n = nearest(S, p.pos, p.hint);
  p.hint = n.index;
  const absLat = Math.abs(n.lateral);
  const half = n.w;
  p.offroad = absLat > half + 0.3;
  if (p.offroad && p.speed > T.offroadMax) p.speed -= 40 * dt;
  const LIMIT = half + 2.6;
  if (absLat > LIMIT && (S.railSoft[n.index] || S.p[n.index].y < 1.5) && !p.falling) {
    const push = (absLat - LIMIT) + 0.15;
    const sgn = Math.sign(n.lateral);
    p.pos.x -= n.right.x * push * sgn;
    p.pos.z -= n.right.z * push * sgn;
    const vLat = p.vel.x * n.right.x + p.vel.z * n.right.z;
    if (vLat * sgn > 0) { p.vel.x -= n.right.x * vLat; p.vel.z -= n.right.z * vLat; }
    if (p.speed > 14 && !p.wallHit) {
      p.speed *= 0.6; shake = 0.4; SFX.bump(); setMood('ouch', 1.0);
      const want = Math.atan2(n.tangent.x, n.tangent.z);
      let diff = want - p.heading; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      p.heading += diff * 0.5;
      p.drift = 0; p.driftCharge = 0;
    }
    p.wallHit = true;
  } else p.wallHit = false;
  const cap = p.boost > 0 ? T.boostMax : T.maxSpeed;
  p.speed = Math.max(-8, Math.min(p.speed, cap));

  // ----- 速度向量有一點滑；漂移時更滑 -----
  forwardOf(p.heading, tmpF);
  tmpV.copy(tmpF).multiplyScalar(p.speed);
  const grip = p.offroad ? 3.5 : (drifting ? 2.6 : 7);
  p.vel.lerp(tmpV, 1 - Math.exp(-dt * grip));
  p.pos.addScaledVector(p.vel, dt);
  n.absLat = absLat;
  return n;
}

// 回傳腳下的路面高度
function stepVertical(p, n, dt) {
  const absLat = n.absLat, half = n.w;
  // ----- 垂直 -----
  const roadY = S.p[n.index].y;
  const onRoad = absLat <= half + 2.0;
  const edgeOk = S.railSoft[n.index] || roadY < 1.5;
  if (p.falling) {
    p.vy -= 30 * dt; p.pos.y += p.vy * dt;
    p.speed *= (1 - dt * 0.8);
    if (p.pos.y < -8) respawn(p, n.index);
  } else if (!onRoad && !edgeOk) {
    p.falling = true; p.vy = 0; p.airborne = true; shake = 0.6; SFX.bump(); toast('掉下去了！'); setMood('ouch', 1.6); say(player, '啊啊啊', 1.6);
    p.drift = 0; p.driftCharge = 0;
  } else if (p.airborne) {
    p.vy -= 30 * dt; p.pos.y += p.vy * dt;
    if (p.pos.y <= roadY) { p.pos.y = roadY; p.airborne = false; p.suspVel = Math.min(0, p.vy) * 0.08; p.vy = 0; shake = Math.max(shake, 0.25); }
  } else {
    const dy = roadY - p.pos.y;
    if (dy < -0.9 && p.speed > 15) { p.airborne = true; p.vy = Math.max(0, p.speed * 0.08); toast('飛起來了！'); p.drift = 0; }
    else p.pos.y += dy * Math.min(1, dt * 14);
  }
  return roadY;
}

function stepLap(p, n) {
  // ----- 圈數：累計前進量，倒車回頭再過線不會多算一圈，也不會多記一筆圈速 -----
  let di = n.index - p.prevIndex;
  if (di > SAMPLES / 2) di -= SAMPLES; else if (di < -SAMPLES / 2) di += SAMPLES;
  p.prog += di; p.prevIndex = n.index;
  const lapIdx = Math.floor(p.prog / SAMPLES) + 1;   // 0 = 還沒過起跑線，1 = 第一圈…
  if (lapIdx > p.lapMax) onLap(p, lapIdx);
  else p.lap = Math.max(0, lapIdx);
}

function stepPickups(p, T, dt) {
  // ----- 道具 -----
  for (const nut of items.nuts) {
    if (!nut.alive) continue;
    if (nut.pos.distanceToSquared(p.pos) < 2.4 * 2.4) {
      nut.alive = false;
      p.nuts++; p.boost = Math.max(p.boost, 1.1); p.speed = Math.min(T.boostMax, p.speed + 6);
      SFX.nut(); toast('核果 +1'); setMood('happy', 0.9); if (Math.random() < 0.25) say(player, pick(['好吃！', '核果！', '再來一顆']));
      for (let i = 0; i < 22; i++) sparkle.emit(nut.pos, tmpV2.set((Math.random() - .5) * 8, 3 + Math.random() * 5, (Math.random() - .5) * 8), 0.6);
    }
  }
  for (const c of items.cones) {
    if (c.hit > 0) continue;
    if (c.pos.distanceToSquared(p.pos) < 1.9 * 1.9 && p.speed > 6) {
      c.hit = 2.5;
      c.vel = tmpF.clone().multiplyScalar(p.speed * 0.5).add(tmpA.set((Math.random() - .5) * 6, 9, 0));
      c.spin = (Math.random() - .5) * 10;
      if (p.shield > 0 || p.big > 0) { SFX.bump(); toast(p.big > 0 ? '踩扁！' : '護盾擋住了'); continue; }
      p.speed *= 0.5; p.spin = 0.45; p.boost = 0; shake = 0.5; hitSlow = 0.12; p.drift = 0;
      SFX.cone(); toast('撞到三角錐！'); setMood('ouch', 1.3); say(player, pick(['哎呀', '誰放的！', '啊']));
    }
  }
  if (!p.falling && roulette.t <= 0) {
    if (hitItemBox(items.boxes, p.pos)) {
      const f = (computeRank() - 1) / RIVAL_COUNT;   // 0 = 第一名，1 = 最後一名
      startRoulette(pickPowerup(f, lastPowerup));
    }
  }
  updateHazards(dt);
  if (p.shield > 0) p.shield -= dt;
  if (p.big > 0) p.big -= dt;
  // 護盾泡泡與巨大化的縮放（純視覺）
  shieldMesh.visible = p.shield > 0; if (shieldMesh.visible) shieldMesh.material.opacity = 0.18 + Math.sin(raceTime * 8) * 0.06 + (p.shield < 1.5 ? Math.sin(raceTime * 30) * 0.1 : 0);
  const sc = p.big > 0 ? 1.55 : 1; p.kart.group.scale.lerp(tmpV2.set(sc, sc, sc), Math.min(1, dt * 6));
  for (const pad of items.pads) {
    if (pad.mesh.position.distanceToSquared(p.pos) < 3.2 * 3.2 && p.boost < 0.5) {
      p.boost = 1.6; p.speed = Math.min(T.boostMax, p.speed + 10); SFX.boost(); SFX.whoosh(); toast('加速板！');
    }
  }
}

function stepRivalBumps(p, T) {
  // ----- 對手碰撞：對方也會被撞開 -----
  for (const r of rivals) {
    const d = r.pos.distanceTo(p.pos);
    if (d < 2.7) {
      tmpV2.subVectors(p.pos, r.pos).normalize().multiplyScalar((2.7 - d) * 0.6);
      p.pos.add(tmpV2);
      r.lat += (tmpV2.x * -Math.cos(r.heading) + tmpV2.z * Math.sin(r.heading)) * -(1.5 + (T.weight - 3) * 0.5);   // 重的車把對手推得遠
      r.bump = p.big > 0 ? 1.2 : 0.4;
      if (p.big > 0) { r.lat += (tmpV2.x * -Math.cos(r.heading) + tmpV2.z * Math.sin(r.heading)) * -4; r.spinT = Math.max(r.spinT, 0.8); say(r, pick(['好大！', '救命', '哇'])); continue; }
      if (p.shield > 0) continue;
      if (p.speed > r.speed) { p.speed = Math.max(r.speed * 0.8, p.speed * (0.75 + (T.weight - 3) * 0.05)); shake = Math.max(shake, 0.25); SFX.bump(); setMood('ouch', 0.8); if (Math.random() < 0.5) say(r, pick(['別撞我！', '喂！', '小心一點'])); }
    }
  }
}

function emitDriveParticles(p, drifting) {
  // ----- 粒子 -----
  rightOf(p.heading, tmpR);
  if (p.boost > 0 && p.speed > 20) {
    for (let i = 0; i < 3; i++) {
      tmpV2.copy(p.pos).addScaledVector(tmpF, -2.1).add(tmpA.set((Math.random() - .5) * 0.9, 0.65, 0));
      flame.emit(tmpV2, tmpB.set((Math.random() - .5) * 2 - tmpF.x * 6, 1 + Math.random() * 2, (Math.random() - .5) * 2 - tmpF.z * 6), 0.35);
    }
  }
  if ((p.braking && p.speed > 18) || drifting) {
    for (let i = 0; i < (drifting ? 2 : 4); i++) {
      const side = i % 2 ? 1 : -1;
      tmpV2.copy(p.pos).addScaledVector(tmpF, -1.3).addScaledVector(tmpR, side * 1.15).add(tmpA.set(0, 0.25, 0));
      smoke.emit(tmpV2, tmpB.set((Math.random() - .5) * 2.5 - tmpF.x * 3, 1.2 + Math.random() * 2, (Math.random() - .5) * 2.5 - tmpF.z * 3), 0.55);
    }
  }
  if (drifting && !p.airborne) {
    // 火花從外側後輪噴出來；蓄力越久顏色越燙
    const outer = -p.drift;   // 左漂（drift=-1）外側是右輪
    tmpV2.copy(p.pos).addScaledVector(tmpF, -1.2).addScaledVector(tmpR, outer * 1.2).add(tmpA.set(0, 0.15, 0));
    const sys = p.driftCharge >= DRIFT_T2 ? sparkO : (p.driftCharge >= DRIFT_T1 ? sparkB : null);
    if (sys) for (let i = 0; i < 4; i++) sys.emit(tmpV2, tmpB.set((Math.random() - .5) * 4 - tmpF.x * 8 + tmpR.x * outer * 3, 1 + Math.random() * 3, (Math.random() - .5) * 4 - tmpF.z * 8 + tmpR.z * outer * 3), 0.3, -12);
  }
  if (p.offroad && p.speed > 5) {
    for (let i = 0; i < 2; i++) {
      tmpV2.copy(p.pos).addScaledVector(tmpF, -1.2).add(tmpA.set((Math.random() - .5) * 2.4, 0.3, (Math.random() - .5) * 2.4));
      dust.emit(tmpV2, tmpB.set((Math.random() - .5) * 3, 2 + Math.random() * 3, (Math.random() - .5) * 3), 0.7);
    }
  }
}

function stepPose(p, drifting, roadY, dt) {
  // ----- 懸吊與車身姿態（純視覺） -----
  const accel = (p.speed - p.prevSpeed) / dt;
  const pitchTarget = Math.max(-0.09, Math.min(0.11, -accel * 0.0035)) + (p.airborne || p.falling ? -Math.max(-0.5, Math.min(0.4, p.vy * 0.03)) : 0);
  p.pitch += (pitchTarget - p.pitch) * Math.min(1, dt * 8);
  p.suspVel += (-p.susp * 160 - p.suspVel * 14) * dt;
  p.susp += p.suspVel * dt;
  const yawTarget = drifting ? p.drift * 0.32 : 0;
  p.visYaw += (yawTarget - p.visYaw) * Math.min(1, dt * 6);
  const roll = -p.steer * 0.08 - (drifting ? p.drift * 0.1 : 0);

  p.kart.group.position.copy(p.pos); p.kart.group.position.y += p.susp;
  p.kart.group.rotation.set(p.pitch, p.heading + p.visYaw, roll, 'YXZ');
  animateKart(p.kart, p.speed, p.steer, dt, raceTime, p.braking || drifting);

  // ----- 輪胎痕 -----
  const marking = (drifting || (p.braking && p.speed > 18)) && !p.airborne && !p.falling && !p.offroad;
  p.kart.rearWheels.forEach((rw, i) => {
    if (marking) { tmpW.copy(rw); p.kart.group.localToWorld(tmpW); tmpW.y = roadY; skid.mark('p' + i, tmpW, tmpR, drifting ? 0.6 : 0.45); }
    else skid.lift('p' + i);
  });
}

function respawn(p, index) {
  const i = (index - 20 + SAMPLES) % SAMPLES;
  const sp = S.p[i], t = S.t[i];
  p.pos.set(sp.x, sp.y, sp.z); p.vel.set(0, 0, 0); p.speed = 0; p.vy = 0;
  p.heading = Math.atan2(t.x, t.z); p.falling = false; p.airborne = false; p.boost = 0; p.spin = 0; p.drift = 0;
  p.hint = i; p.prevIndex = i; p.prog -= (index - i + SAMPLES) % SAMPLES;   // 往回放 20 格，累計進度也要退
  forwardOf(p.heading, tmpF);
  camera.position.copy(p.pos).addScaledVector(tmpF, -9).addScaledVector(UP, 4.2);
  toast('回到賽道');
}

function onLap(p, lapIdx) {
  // 只有第一次進到新的一圈才會呼叫（lapIdx > lapMax）
  p.lap = lapIdx; p.lapMax = lapIdx;
  if (lapIdx === 1) { p.lapStart = raceTime; return; }
  const t = raceTime - p.lapStart;
  p.laps.push(t); p.lapStart = raceTime;
  if (p.lap > TOTAL_LAPS) { finishRace(); return; }
  SFX.lap();
  if (p.lap === TOTAL_LAPS) { setMood('happy', 1.2); say(player, '最後一圈！'); }
  if (prevLapTime > 0) {
    const d = t - prevLapTime;
    showBanner((p.lap === TOTAL_LAPS ? '最後一圈！' : '第 ' + p.lap + ' 圈') + '　' + (d <= 0 ? '比上圈快 ' + Math.abs(d).toFixed(2) + ' 秒' : '比上圈慢 ' + d.toFixed(2) + ' 秒'), d <= 0 ? 'good' : 'bad');
  } else showBanner(p.lap === TOTAL_LAPS ? '最後一圈！' : '第 ' + p.lap + ' 圈', p.lap === TOTAL_LAPS ? 'final' : '');
  prevLapTime = t;
}

function updateRivals(dt) {
  const playerProg = progressOf(player);
  const D = DIFFICULTIES[difficulty];
  for (const r of rivals) {
    // 超車與被超：對手會講話
    const ahead = progressOf(r) > playerProg;
    if (ahead !== r.wasAhead && gameState === 'race' && raceTime > 2) {
      if (ahead) say(r, pick(['借過～', '先走囉', '跟上來啊', '太慢了吧']));
      else say(r, pick(['等等我！', '不會吧', '你太快了', '下次再比']));
      r.wasAhead = ahead;
    }
    const myProg = r.lap * SAMPLES + r.u * SAMPLES;
    const gap = (playerProg - myProg) / SAMPLES;
    let target = r.base * (1 + Math.max(D.ease, Math.min(D.catchUp, gap * 0.25)));   // 橡皮筋：落後玩家就加速追、領先就放慢等
    if (r.finishTime) target = r.base * 0.6;
    if (r.bump > 0) { r.bump -= dt; target *= 0.7; }
    if (r.zap > 0) { r.zap -= dt; target *= 0.45; }
    if (r.spinT > 0) r.spinT -= dt;
    const zs = r.zap > 0 ? 0.6 : 1; r.kart.group.scale.lerp(tmpV2.set(zs, zs, zs), Math.min(1, dt * 6));
    r.speed += (target - r.speed) * Math.min(1, dt * 1.5);

    r.wobble += dt;
    const lookIdx = (Math.floor(r.u * SAMPLES) + 30) % SAMPLES;
    let want = Math.sin(r.wobble * 0.5) * 2.5;
    for (const c of items.cones) {
      const dIdx = ((c.index - lookIdx) % SAMPLES + SAMPLES) % SAMPLES;
      if (dIdx < 40 && Math.abs(c.lat - r.lat) < 2.5) want = c.lat > r.lat ? c.lat - 3.6 : c.lat + 3.6;
    }
    const hwR = S.w[lookIdx];
    r.targetLat = Math.max(-hwR + 1.5, Math.min(hwR - 1.5, want));
    r.lat += (r.targetLat - r.lat) * Math.min(1, dt * 1.2);
    r.lat = Math.max(-hwR + 1.2, Math.min(hwR - 1.2, r.lat));

    const prevU = r.u;
    r.u = (r.u + r.speed * dt / S.length) % 1;
    if (r.u < prevU) { r.lap++; if (r.lap > TOTAL_LAPS && !r.finishTime) r.finishTime = raceTime; }

    const i = Math.floor(r.u * SAMPLES) % SAMPLES;
    const p = S.p[i], rr = S.r[i], t = S.t[i];
    r.pos.set(p.x + rr.x * r.lat, p.y, p.z + rr.z * r.lat);
    const want2 = Math.atan2(t.x, t.z);
    let diff = want2 - r.heading; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    r.heading += diff * Math.min(1, dt * 8);
    r.steer = Math.max(-1, Math.min(1, diff * 3));
    r.kart.group.position.copy(r.pos);
    r.kart.group.rotation.set(0, r.heading + (r.spinT > 0 ? r.spinT * 12 : 0), -r.steer * 0.06);
    animateKart(r.kart, r.speed, r.steer, dt, raceTime + r.wobble);
  }
}

function progressOf(p) { return p === player ? p.prog + SAMPLES : p.lap * SAMPLES + p.u * SAMPLES; }   // 兩邊同一個尺：對手從第 1 圈的起跑線算
let finalRank = 0;   // 衝線當下的名次。結算時其他車還在跑，會開過停在終點的玩家，不能再用位置算
function computeRank() {
  if (gameState === 'done') return finalRank;
  const mine = progressOf(player);
  let rank = 1;
  for (const r of rivals) if (progressOf(r) > mine) rank++;
  return rank;
}

function updateItems(dt) {
  for (const n of items.nuts) {
    if (!n.alive) continue;
    n.spin += dt * 2.2;
    n.pos.y = S.p[n.index].y + 1.15 + Math.sin(n.spin * 1.5) * 0.15;
  }
  for (const c of items.cones) {
    if (c.hit <= 0) continue;
    c.hit -= dt;
    c.vel.y -= 25 * dt;
    c.pos.addScaledVector(c.vel, dt);
    c.rot.x += c.spin * dt; c.rot.z += c.spin * 0.7 * dt;
    const gy = S.p[c.index].y;
    if (c.pos.y < gy) { c.pos.y = gy; c.vel.y = Math.abs(c.vel.y) * 0.3; c.vel.x *= 0.6; c.vel.z *= 0.6; }
  }
  items.padMat.emissiveIntensity = 0.9 + Math.sin(raceTime * 6) * 0.5;
  landmarks.roofNut.rotation.y += dt * 0.6;
  updateItemBoxes(items.boxes, dt, performance.now() / 1000);
}

// ---------- 道具效果 ----------
// 閃身步用的殘影光束：一條發光的方柱從原地拉到新位置，半秒內淡掉
const dashBeam = (() => {
  const core = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  const glow = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x59C8FF, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  core.visible = glow.visible = false; core.frustumCulled = glow.frustumCulled = false;
  scene.add(core); scene.add(glow);
  let life = 0;
  return {
    show(from, to, color) {
      const len = from.distanceTo(to);
      tmpV.addVectors(from, to).multiplyScalar(0.5); tmpV.y += 0.7;
      for (const m of [core, glow]) { m.position.copy(tmpV); m.rotation.set(0, Math.atan2(to.x - from.x, to.z - from.z), 0); m.visible = true; }
      core.scale.set(0.5, 0.4, len); glow.scale.set(1.8, 1.0, len);
      glow.material.color.set(color); life = 1;
    },
    update(dt) {
      if (life <= 0) return;
      life -= dt * 2.2;
      if (life <= 0) { core.visible = glow.visible = false; return; }
      core.material.opacity = life * 0.9; glow.material.opacity = life * 0.45;
      glow.scale.x = 1.8 + (1 - life) * 2; glow.scale.y = 1.0 + (1 - life) * 1.2;
    }
  };
})();
const flashEl = document.getElementById('flash');
function flashScreen(color) {
  flashEl.style.transition = 'none'; flashEl.style.background = color; flashEl.style.opacity = '0.55';
  setTimeout(() => { flashEl.style.transition = 'opacity .4s'; flashEl.style.opacity = '0'; }, 40);
}
// 往前瞬移 meters 公尺：落在賽道中心線往前數的那一點，左右位置照原本（夾在路面內），速度保留再補一點
function teleportForward(meters, color = 0x59C8FF) {
  const p = player;
  if (p.falling) return false;
  const n = nearest(S, p.pos, p.hint);
  const steps = Math.max(1, Math.round(meters / (S.length / SAMPLES)));
  const j = (n.index + steps) % SAMPLES;
  const hw = Math.max(1, S.w[j] - 1.6);
  const lat = Math.max(-hw, Math.min(hw, n.lateral));
  const from = p.pos.clone();
  const pj = S.p[j], rj = S.r[j], tj = S.t[j];
  p.pos.set(pj.x + rj.x * lat, pj.y, pj.z + rj.z * lat);
  p.heading = Math.atan2(tj.x, tj.z);
  p.hint = j;   // prevIndex 不動，下一步算圈數時 di 就是往前的格數，過起跑線也會算到
  p.airborne = false; p.vy = 0; p.drift = 0; p.driftCharge = 0; p.spin = 0;
  p.speed = Math.min(p.tune.boostMax, Math.max(p.speed, 20) + 4);
  forwardOf(p.heading, tmpF); p.vel.copy(tmpF).multiplyScalar(p.speed);
  p.boost = Math.max(p.boost, 0.5);
  p.kart.group.position.copy(p.pos); p.kart.group.rotation.set(0, p.heading, 0);
  camera.position.add(tmpV2.subVectors(p.pos, from));   // 鏡頭跟著跳，不然會慢慢飄過去
  dashBeam.show(from, p.pos, color);
  for (let i = 0; i < 48; i++) {
    tmpV2.lerpVectors(from, p.pos, i / 48); tmpV2.y += 0.5 + Math.random() * 0.8;
    sparkB.emit(tmpV2, tmpB.set((Math.random() - .5) * 5, 1 + Math.random() * 3, (Math.random() - .5) * 5), 0.55, -6);
  }
  shake = Math.max(shake, 0.2);
  return true;
}
// 護盾泡泡：掛在玩家車上
const shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(2.6, 18, 12), new THREE.MeshBasicMaterial({ color: 0x59C8FF, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
shieldMesh.position.y = 1.0; shieldMesh.visible = false;
function addNuts(n) { player.nuts += n; SFX.nut(); toast('核果 +' + n); for (let i = 0; i < 30; i++) sparkle.emit(player.pos, tmpV2.set((Math.random() - .5) * 8, 3 + Math.random() * 5, (Math.random() - .5) * 8), 0.7); }
function boost(sec, add) { player.boost = Math.max(player.boost, sec); player.speed = Math.min(player.tune.boostMax, player.speed + add); }
function shield(sec) { player.shield = sec; }
function grow(sec) { player.big = sec; }
function lightning(sec) { for (const r of rivals) { r.zap = sec; r.spinT = Math.max(r.spinT, 0.5); say(r, pick(['啊！', '被電到了', '哇'])); } shake = Math.max(shake, 0.4); }
// 香蕉皮與飛彈：放在賽道上的「會害人的東西」
const hazards = { bananas: [], missiles: [] };
function banana() {
  forwardOf(player.heading, tmpF);
  const m = makeBanana(); m.position.copy(player.pos).addScaledVector(tmpF, -3.5); m.rotation.y = Math.random() * 6;
  scene.add(m);
  hazards.bananas.push({ mesh: m, pos: m.position.clone(), life: 40, owner: raceTime });
  if (hazards.bananas.length > 8) { const old = hazards.bananas.shift(); scene.remove(old.mesh); disposeObj(old.mesh); }
}
// 飛彈：從車頭沿著賽道中心線往前飛 2.5 秒，打到第一台對手就讓它轉圈變慢。回傳前面 80 公尺內有沒有目標
function missile() {
  const n = nearest(S, player.pos, player.hint);
  const m = makeMissile(); m.position.copy(player.pos); m.position.y += 0.9; scene.add(m);
  hazards.missiles.push({ mesh: m, u: n.index, lat: n.lateral, life: 2.5, speed: 110 });
  let target = false;
  for (const r of rivals) { const d = ((Math.floor(r.u * SAMPLES) - n.index) % SAMPLES + SAMPLES) % SAMPLES; if (d > 0 && d < 60) target = true; }
  return target;
}
// 把一個 Object3D 底下的幾何與材質都釋放掉（不釋放共用的貼圖）
function disposeObj(o) {
  o.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => { m.dispose(); ATMOS.envUsers.delete(m); }); });
}
function clearHazards() {
  for (const b of hazards.bananas) { scene.remove(b.mesh); disposeObj(b.mesh); }
  for (const m of hazards.missiles) { scene.remove(m.mesh); disposeObj(m.mesh); }
  hazards.bananas.length = 0; hazards.missiles.length = 0;
}
function updateHazards(dt) {
  const p = player;
  for (let i = hazards.bananas.length - 1; i >= 0; i--) {
    const b = hazards.bananas[i];
    b.life -= dt; b.mesh.rotation.y += dt * 2;
    let gone = b.life <= 0;
    for (const r of rivals) if (!gone && r.spinT <= 0 && r.pos.distanceToSquared(b.pos) < 2.2 * 2.2) { r.spinT = 1.2; r.bump = 1.2; say(r, pick(['滑倒了！', '誰丟的！', '哇啊'])); SFX.cone(); gone = true; }
    if (!gone && raceTime - b.owner > 2 && p.shield <= 0 && p.big <= 0 && b.pos.distanceToSquared(p.pos) < 2.0 * 2.0 && p.speed > 6) {
      p.speed *= 0.5; p.spin = 0.45; p.boost = 0; shake = 0.5; p.drift = 0; SFX.cone(); toast('踩到自己的香蕉皮！'); setMood('ouch', 1.3); gone = true;
    }
    if (gone) { scene.remove(b.mesh); disposeObj(b.mesh); hazards.bananas.splice(i, 1); }
  }
  for (let i = hazards.missiles.length - 1; i >= 0; i--) {
    const m = hazards.missiles[i];
    m.life -= dt; m.u += m.speed * dt / (S.length / SAMPLES);
    const idx = Math.floor(m.u) % SAMPLES;
    m.lat *= 0.96;   // 慢慢往中線靠
    const sp = S.p[idx], sr = S.r[idx];
    m.mesh.position.set(sp.x + sr.x * m.lat, sp.y + 0.9, sp.z + sr.z * m.lat);
    sparkO.emit(m.mesh.position, tmpV2.set((Math.random() - .5) * 2, 1 + Math.random(), (Math.random() - .5) * 2), 0.3, -3);
    let hit = false;
    for (const r of rivals) if (r.pos.distanceToSquared(m.mesh.position) < 2.6 * 2.6) { r.spinT = 1.3; r.bump = 1.4; say(r, pick(['被打到了！', '哎呀', '痛'])); hit = true; break; }
    if (hit) { SFX.cone(); shake = Math.max(shake, 0.2); for (let k = 0; k < 24; k++) sparkO.emit(m.mesh.position, tmpV2.set((Math.random() - .5) * 8, 2 + Math.random() * 5, (Math.random() - .5) * 8), 0.6, -8); }
    if (hit || m.life <= 0) { scene.remove(m.mesh); disposeObj(m.mesh); hazards.missiles.splice(i, 1); }
  }
}
function usePowerup(pu) {
  lastPowerup = pu.id;
  pu.apply({ player, teleportForward, flashScreen, banner: showBanner, toast, sfx: SFX, setMood, say, boost, shield, grow, lightning, missile, banana, addNuts });
}
// 轉盤：撞到箱子先在畫面上方轉 0.9 秒，停在抽到的道具，再生效（像瑪利歐賽車的道具格）
let lastPowerup = null;
const roulette = { t: 0, pu: null, tick: 0, revealed: false };
const rouletteEl = document.getElementById('item-slot');
function startRoulette(pu) {
  roulette.pu = pu; roulette.t = 0.9; roulette.tick = 0; roulette.revealed = false;
  rouletteEl.classList.remove('hide', 'reveal');
  SFX.click();
}
function updateRoulette(dt) {
  if (roulette.t <= 0 && !rouletteEl.classList.contains('hide')) { if (roulette.revealed) { roulette.hide = (roulette.hide || 0) + dt; if (roulette.hide > 1.6) { rouletteEl.classList.add('hide'); roulette.hide = 0; } } return; }
  if (roulette.t <= 0) return;
  roulette.t -= dt; roulette.tick += dt;
  if (roulette.t > 0) {
    if (roulette.tick > 0.08) { roulette.tick = 0; const p = pick(POWERUPS); rouletteEl.innerHTML = p.icon + '<span>' + p.name + '</span>'; SFX.click(); }
  } else {
    const p = roulette.pu; rouletteEl.innerHTML = p.icon + '<span>' + p.name + '</span>'; rouletteEl.classList.add('reveal'); roulette.revealed = true; roulette.hide = 0;
    usePowerup(p);
  }
}

// ---------- 鏡頭 ----------
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let titleAngle = 0;
function updateCamera(dt) {
  if (gameState === 'title' && garage.on) {
    // 車庫：鏡頭繞著玩家的車慢慢轉，車放在畫面正中間（左右兩邊是選項和數值）
    if (garage.drag) garage.idle = 0; else { garage.idle += dt; if (garage.idle > 1.5) garage.angle += dt * 0.35; }
    const kp = player.kart.group.position;
    const R = 10.5, H = 3.6;
    camPos.set(kp.x + Math.sin(garage.angle) * R, kp.y + H, kp.z + Math.cos(garage.angle) * R);
    camera.position.lerp(camPos, 1 - Math.exp(-dt * 4));
    camLook.set(kp.x, kp.y + 1.0, kp.z);
    camera.lookAt(camLook);
    camera.fov += (44 - camera.fov) * Math.min(1, dt * 5);
    camera.updateProjectionMatrix();
    return;
  }
  if (gameState === 'title' || gameState === 'loading') {
    // 首頁：鏡頭繞著玩家自己的車慢慢轉，車是主角（約 8 公尺遠、3 公尺高）
    // 看的點往鏡頭的左邊偏一點，車就落在畫面右半邊，左邊留給標題和按鈕
    if (!player) return;
    titleAngle += dt * 0.22;
    const kp = player.kart.group.position;
    const R = 8.0, H = 3.0;
    camPos.set(kp.x + Math.sin(titleAngle) * R, kp.y + H, kp.z + Math.cos(titleAngle) * R);
    camera.position.lerp(camPos, 1 - Math.exp(-dt * 2.5));
    tmpF.subVectors(kp, camera.position); tmpF.y = 0; tmpF.normalize();
    tmpR.set(-tmpF.z, 0, tmpF.x);
    camLook.set(kp.x, kp.y + 1.1, kp.z).addScaledVector(tmpR, -1.6);
    camera.lookAt(camLook);
    camera.fov += (50 - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
    return;
  }
  const p = player;
  const pct = Math.min(1, Math.abs(p.speed) / MAX_SPEED);
  forwardOf(p.heading, tmpF); rightOf(p.heading, tmpR);
  const brakeDip = p.braking ? 1 : 0;
  camPos.copy(p.pos).addScaledVector(tmpF, -(8.5 + pct * 3.5 - brakeDip * 1.6)).addScaledVector(UP, 4.0 + pct * 0.6 - brakeDip * 0.5);
  // 轉彎與漂移時鏡頭往外甩一點，看得到車尾在滑
  const sway = p.steer * 1.2 * pct + (p.drift ? p.drift * 1.4 : 0);
  camPos.addScaledVector(tmpR, -sway);
  camera.position.lerp(camPos, 1 - Math.exp(-dt * (gameState === 'countdown' ? 2 : 6)));
  camLook.copy(p.pos).addScaledVector(tmpF, 7).addScaledVector(UP, 1.6);
  if (camera.position.y < p.pos.y + 1.2) camera.position.y = p.pos.y + 1.2;
  if (camera.position.y < 1.0) camera.position.y = 1.0;
  if (shake > 0) {
    shake -= dt;
    camera.position.x += (Math.random() - .5) * shake * 0.8;
    camera.position.y += (Math.random() - .5) * shake * 0.6;
  }
  camera.lookAt(camLook);
  const targetFov = 60 + pct * 12 + (p.boost > 0 ? 8 : 0) - (p.braking ? 4 : 0) + (p.drift ? 3 : 0);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();
}

// ---------- HUD（元素與小工具在 ui.js，時速表與小地圖在 hud.js） ----------
let hudRank = 0;
function updateHUD() {
  setText(el.lap, Math.max(1, Math.min(player.lap, TOTAL_LAPS)) + ' / ' + TOTAL_LAPS);
  el.time.textContent = fmt(raceTime);
  const rank = computeRank();
  if (rank !== hudRank) { hudRank = rank; el.rank.innerHTML = rank + '<small>/' + (RIVAL_COUNT + 1) + '</small>'; }
  setText(el.nuts, player.nuts);
  setText(el.street, S.name[player.hint] || '');
  el.boost.classList.toggle('show', player.boost > 0);
  el.vignette.classList.toggle('show', player.boost > 0 && !(fx && fx.enabled));
  // 漂移蓄力條
  const d = player.drift !== 0;
  el.driftBar.classList.toggle('show', d);
  if (d) {
    const c = player.driftCharge;
    el.driftFill.style.width = Math.min(100, c / DRIFT_T2 * 100) + '%';
    el.driftFill.className = c >= DRIFT_T2 ? 'orange' : (c >= DRIFT_T1 ? 'blue' : '');
  }
  if (!el.hud.classList.contains('hide')) { drawGauge(player, gameState === 'race'); drawMinimap(player, rivals); }
  refreshMbUI(); updateMbChip();
  updateCtrlHint(gameState === 'countdown' || (gameState === 'race' && raceTime < 2));
}

// 車手臉部小畫面（facecam.js）：倒數和比賽中才顯示，教學卡開著時不顯示
function faceVisible() { return isFaceOn() && (gameState === 'countdown' || gameState === 'race') && !tutorialOpen(); }
function drawFace() { drawFaceCam(renderer, scene, player, faceVisible(), quality === 'high' ? 2 : 4); }
function stepFace(dt) { updateFace(dt, player, rivals, gameState, computeRank); }
function refreshMbUI() { if (!el.settings.classList.contains('hide')) updateMbUI(); }   // micro:bit 區塊在設定頁裡，開著才需要更新
function drawBubbles() { updateBubbles(camera, paused, gameState === 'title' || gameState === 'done'); }
let cornerList = [];   // 給彎道提示用的彎道清單（boot 時算）

// ---------- 流程 ----------
// 浮層：開始小視窗、設定頁、排行榜。開著的時候 Enter 不會直接開賽
function startDlgOpen() { return !el.startDlg.classList.contains('hide'); }
function overlayOpen() { return startDlgOpen() || !el.settings.classList.contains('hide') || el.board.classList.contains('open'); }
function closeOverlays() {
  let closed = false;
  if (startDlgOpen()) { el.startDlg.classList.add('hide'); closed = true; }
  if (!el.settings.classList.contains('hide')) { el.settings.classList.add('hide'); closed = true; if (paused) pauseEl.classList.remove('hide'); }
  if (el.board.classList.contains('open')) { el.board.classList.remove('open'); closed = true; }
  return closed;
}
function showGear(on) { el.gear.classList.toggle('hide', !on); }

// 難度：對手的速度（最慢那台是玩家極速的 base 倍，每台多 step）和橡皮筋（落後玩家時最多加速 catchUp、領先時最多放慢 ease）。
// 普通是一直以來的數值；輕鬆整體慢一截、也不太追人；困難最快的幾台比沒加速的玩家還快，要靠核果、加速板和漂移才贏得了
const DIFFICULTIES = {
  easy:   { name: '輕鬆', base: 0.66, step: 0.03, catchUp: 0.06, ease: -0.12 },
  normal: { name: '普通', base: 0.78, step: 0.03, catchUp: 0.12, ease: -0.08 },
  hard:   { name: '困難', base: 0.86, step: 0.03, catchUp: 0.16, ease: -0.04 }
};
let difficulty = lsChoice(KEYS.difficulty, DIFFICULTIES, 'normal');
function setDifficulty(d) {
  if (!DIFFICULTIES[d]) return;
  difficulty = d;
  lsSet(KEYS.difficulty, d);
  setSeg('difficulty', d);
}
// 開始比賽的小視窗：名字（記得上次的）、難度、出發
function openStartDialog() {
  if (gameState !== 'title' || overlayOpen()) return;
  el.startDlg.classList.remove('hide');
  updateStartTitle();
  el.nameInput.focus(); el.nameInput.select();
  SFX.click();
}
function updateStartTitle() {
  const n = el.nameInput.value.trim();
  el.startTitle.innerHTML = n ? '以 <span>' + esc(n) + '</span> 出賽' : '你叫什麼名字？';
}
function confirmStart() {
  lsSet(KEYS.name, el.nameInput.value);
  el.startDlg.classList.add('hide');
  requestStart();
}

let tutorialMode = 'start';   // start：看完就開賽；review：從設定重看，看完回到原來的畫面
function tutorialOpen() { return !el.tutorial.classList.contains('hide'); }
function openTutorial(mode) {
  tutorialMode = mode;
  el.tutorial.dataset.input = inputKind();
  el.tutGo.textContent = mode === 'start' ? '知道了，開始！' : '知道了';
  el.tutSkip.classList.toggle('hide', mode !== 'start');
  if (mode === 'review') coachReset();   // 重看教學的人，下一場的彎道提示也再跳一次
  el.tutorial.classList.remove('hide'); SFX.click();
}
function requestStart() {
  if (!lsGet(KEYS.tutorial)) { openTutorial('start'); return; }
  startRace();
}
function closeTutorial() {
  lsSet(KEYS.tutorial, '1');
  el.tutorial.classList.add('hide');
  if (tutorialMode === 'start') startRace();
}

function startRace() {
  exitGarage(); closeOverlays(); if (paused) togglePause(false);
  resetBubbles();   // 上一場沒講完的話不要帶到這場
  resetRace();
  gameState = 'countdown'; lastCount = 4;
  coachStart(); el.coach.classList.remove('show');
  el.title.classList.add('hide'); el.result.classList.add('hide');
  el.hud.classList.remove('hide');
  setLights(0, false);
  showGear(false);
  engineStart(); bgmStart(); bgmSet('race');
  SFX.click();
  dyn.t = 0; dyn.frames = 0; dyn.slow = 0;
}

function playerName() { return (el.nameInput.value || '').trim() || '無名賽車手'; }

function finishRace() {
  player.finishTime = raceTime;
  player.boost = 0;   // 衝線後加速不再倒數，不清掉的話結算畫面邊緣會一直泛橘
  const entry = { name: playerName(), t: +raceTime.toFixed(2), date: new Date().toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }), nuts: player.nuts, mb: MBit.MB.connected ? 1 : 0 };
  const board = loadBoard(); board.push(entry); board.sort((a, b) => a.t - b.t); saveBoard(board);
  const myRank = board.findIndex(r => r === entry) + 1;
  const rank = finalRank = computeRank();
  gameState = 'done';
  SFX.finish(); bgmSet('title');
  const rows = [{ name: '你', time: player.finishTime, prog: progressOf(player), me: true, color: cssHex(KART_COLORS[sel.color].hex) }];
  for (const r of rivals) rows.push({ name: r.name, time: r.finishTime, prog: progressOf(r), color: r.css });
  rows.sort((a, b) => (a.time && b.time) ? a.time - b.time : (a.time ? -1 : b.time ? 1 : b.prog - a.prog));
  const best = Math.min(...player.laps);
  // 左邊：名次、時間、圈速、按鈕；右邊：這場的成績表與排行榜
  el.resultBody.innerHTML =
    '<div class="big"><span>' + rank + '</span>第 ' + rank + ' 名</div>' +
    '<div class="total">總時間 ' + fmt(player.finishTime) + '</div>' +
    '<div class="sub">最快單圈 ' + fmt(best) + '　吃到核果 ' + player.nuts + ' 顆</div>' +
    '<div class="laps">' + player.laps.map((t, i) => '第' + (i + 1) + '圈 ' + fmt(t)).join('　') + '</div>' +
    (myRank && myRank <= 10 ? '<div class="newbest">班級排行榜 第 ' + myRank + ' 名' + (myRank === 1 ? '　新紀錄！' : '') + '</div>' : '') +
    '<div class="tip">把名次和時間報給老師登記積分</div>';
  el.resultTable.innerHTML =
    '<table>' + rows.map((r, i) => '<tr class="' + (r.me ? 'me' : '') + '" style="animation-delay:' + (i * 0.12) + 's"><td>' + (i + 1) + '</td><td><i style="background:' + r.color + '"></i>' + r.name + '</td><td>' + (r.time ? fmt(r.time) : '還在跑') + '</td></tr>').join('') + '</table>';
  renderBoard(el.boardResult, entry);
  if (myRank === 1) SFX.cheer();
  el.result.classList.remove('hide');
  el.hud.classList.add('hide');
  showGear(true);
}

function backToTitle() {
  if (paused) togglePause(false);
  gameState = 'title';
  el.result.classList.add('hide'); el.hud.classList.add('hide');
  el.title.classList.remove('hide');
  showGear(true);
  resetRace();
}

// ---------- 車庫介面：左邊角色／車款／顏色，右邊五條數值 ----------
function buildSwatches() {
  el.swatches.innerHTML = '';
  KART_COLORS.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (i === sel.color ? ' on' : '');
    b.style.background = cssHex(c.hex);
    b.title = c.name;
    b.addEventListener('click', () => { sel.color = i; saveGarageSel(); rebuildPlayer(); SFX.click(); });
    el.swatches.appendChild(b);
  });
  el.colorName.textContent = KART_COLORS[sel.color].name;
}
// 顏色或車款變了：把玩家的車整台重建，位置、角色照舊
function rebuildPlayer() {
  scene.remove(player.kart.group);
  player.kart.group.remove(shieldMesh);
  if (player.kart.character && player.kart.character.builtIn) disposeObj(player.kart.character.group);
  player.kart.driver.clear(); disposeObj(player.kart.group);
  const old = player;
  player = makeRacer(KART_COLORS[sel.color].hex, currentKart());
  player.kart.group.add(shieldMesh);
  player.pos.copy(old.pos); player.heading = old.heading; player.hint = old.hint;
  player.kart.group.position.copy(player.pos); player.kart.group.rotation.y = player.heading;
  applyDriver();
  renderGarageUI();
}
function tile(def, on, onClick) {
  const b = document.createElement('button');
  b.className = 'gtile' + (on ? ' on' : '');
  b.innerHTML = '<i>' + def.icon + '</i><span>' + def.name + '</span>';
  b.title = def.desc || '';
  b.addEventListener('click', onClick);
  return b;
}
function renderGarageUI() {
  const chars = document.getElementById('g-chars'), karts = document.getElementById('g-karts');
  chars.innerHTML = ''; karts.innerHTML = '';
  for (const c of CHARACTERS) chars.appendChild(tile(c, c.id === sel.character, () => selectCharacter(c)));
  for (const k of KARTS) karts.appendChild(tile(k, k.id === sel.kart, () => { sel.kart = k.id; saveGarageSel(); rebuildPlayer(); SFX.click(); }));
  buildSwatches();
  const ch = currentCharacter(), kart = currentKart(), st = totalStats(ch, kart);
  document.getElementById('g-stats').innerHTML = STAT_NAMES.map(([k, name]) => '<div class="stat-row"><span>' + name + '</span><div class="pips">' + [1, 2, 3, 4, 5].map(i => '<i class="' + (i <= st[k] ? 'on' : '') + '"></i>').join('') + '</div><b>' + st[k] + '</b></div>').join('');
  document.getElementById('g-pick').innerHTML = '<b>' + ch.name + '</b><span class="wc">' + (ch.weightClass || '中') + '量級</span>　' + ch.desc + '<br><b>' + kart.name + '</b>　' + kart.desc;
  // 上傳角色的工具：選「我的角色」才出現；還沒上傳就只有「選檔案」
  const upload = document.getElementById('g-upload');
  upload.hidden = !ch.upload;
  drvEl.tools.hidden = !driver.rec;
}
function selectCharacter(c) {
  sel.character = c.id; saveGarageSel();
  applyDriver(); renderGarageUI(); SFX.click();
  if (c.upload && !driver.rec) drvEl.file.click();   // 選「我的角色」但還沒有檔：直接開選檔視窗
}

// ---------- 自訂角色（學生上傳的 OBJ／STL／GLB 坐在駕駛座） ----------
const driver = { group: null, colorMats: [], rec: null };   // rec = { name, buffer, color, rot }
const drvEl = { btn: document.getElementById('btn-driver'), file: document.getElementById('driver-file'), tools: document.getElementById('garage-tools'), color: document.getElementById('driver-color'), name: document.getElementById('driver-name'), size: document.getElementById('driver-size'), sizeVal: document.getElementById('driver-size-val') };
// 車庫：整頁。on 的時候 updateCamera 繞著車轉；拖曳畫面可以手動轉
const garage = { on: false, angle: 2.6, idle: 9, drag: null };
const garageEl = document.getElementById('garage');
function enterGarage() {
  if (gameState !== 'title' || garage.on) return;
  garage.on = true; garage.idle = 9;
  closeOverlays(); showGear(false);
  renderGarageUI();
  el.title.classList.add('hide'); garageEl.classList.remove('hide');
  SFX.click();
}
function exitGarage() {
  if (!garage.on) return;
  garage.on = false; garage.drag = null;
  garageEl.classList.add('hide');
  if (gameState === 'title') { el.title.classList.remove('hide'); showGear(true); }
}
canvas.addEventListener('pointerdown', e => { if (garage.on) { garage.drag = { x: e.clientX, a: garage.angle }; canvas.setPointerCapture(e.pointerId); } });
canvas.addEventListener('pointermove', e => { if (garage.drag) garage.angle = garage.drag.a - (e.clientX - garage.drag.x) * 0.012; });
canvas.addEventListener('pointerup', () => { garage.drag = null; garage.idle = 0; });
canvas.addEventListener('pointercancel', () => { garage.drag = null; });
function applyDriverSize() {
  const sc = (driver.rec && driver.rec.scale) || 1;
  if (driver.group) driver.group.scale.setScalar(sc);
  drvEl.size.value = Math.round(sc * 100); drvEl.sizeVal.textContent = Math.round(sc * 100) + '%';
}
// 把選到的角色放上駕駛座（玩家的角色帶表情零件），並依角色＋車款算手感
function applyDriver() {
  if (!player) return;
  const ch = currentCharacter(), kart = currentKart();
  const old = player.kart.character;
  setCharacter(player.kart, ch.build({ driverGroup: driver.group, face: true }));
  if (old && old.builtIn) disposeObj(old.group);
  player.tune = tuneFrom(totalStats(ch, kart));
}
function driverStatus(text) { drvEl.name.textContent = text; }
async function useDriver(rec, persist) {
  const { inner, tris, colorMats } = await parseDriver(rec.name, rec.buffer, rec.color);
  if (!rec.rot) rec.rot = guessRot(inner, rec.name);
  const group = new THREE.Group(); group.add(inner);
  fitDriver(group, rec.rot);
  driver.group = group; driver.colorMats = colorMats; driver.rec = rec;
  applyDriverSize();
  applyDriver();
  drvEl.color.value = rec.color; drvEl.color.style.display = colorMats.length ? '' : 'none';
  driverStatus(rec.name + '（' + (tris >= 10000 ? (tris / 10000).toFixed(1) + ' 萬' : tris) + ' 個三角形）' + (colorMats.length ? '，沒有自帶顏色，用色票改' : ''));
  if (persist) { saveDriver(rec); sel.character = 'custom'; saveGarageSel(); applyDriver(); }   // 剛上傳的直接選起來
  renderGarageUI();
}
function clearDriver() {
  driver.group = null; driver.colorMats = []; driver.rec = null;
  clearSavedDriver();
  sel.character = CHARACTERS[0].id; saveGarageSel();
  applyDriver(); driverStatus('可以放自己做的 .obj／.stl／.glb'); renderGarageUI();
}
drvEl.btn.addEventListener('click', () => drvEl.file.click());
document.getElementById('btn-garage-done').addEventListener('click', () => { exitGarage(); SFX.click(); });
drvEl.size.addEventListener('input', () => { if (!driver.rec) return; driver.rec.scale = drvEl.size.value / 100; applyDriverSize(); });
drvEl.size.addEventListener('change', () => { if (driver.rec) saveDriver(driver.rec); });
drvEl.file.addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 25 * 1024 * 1024) { driverStatus('檔案超過 25 MB，請匯出小一點的'); return; }
  driverStatus('讀取中…');
  try { await useDriver({ name: f.name, buffer: await f.arrayBuffer(), color: drvEl.color.value, rot: null }, true); SFX.click(); }
  catch (err) { console.warn(err); driverStatus('讀不進來：' + errText(err)); }
});
drvEl.color.addEventListener('input', () => { for (const m of driver.colorMats) m.color.set(drvEl.color.value); });
drvEl.color.addEventListener('change', () => { if (driver.rec) { driver.rec.color = drvEl.color.value; saveDriver(driver.rec); } });
document.getElementById('btn-driver-flip').addEventListener('click', () => { if (!driver.rec) return; driver.rec.rot.x = (driver.rec.rot.x + 1) % 4; fitDriver(driver.group, driver.rec.rot); saveDriver(driver.rec); });
document.getElementById('btn-driver-turn').addEventListener('click', () => { if (!driver.rec) return; driver.rec.rot.y = (driver.rec.rot.y + 1) % 4; fitDriver(driver.group, driver.rec.rot); saveDriver(driver.rec); });
document.getElementById('btn-driver-clear').addEventListener('click', clearDriver);
async function restoreDriver() {
  const rec = await loadSavedDriver();
  if (!rec || !rec.buffer) return;
  try { await useDriver(rec, false); } catch (err) { console.warn('上次的角色讀不回來', err); clearSavedDriver(); }
}

// ---------- 畫質 ----------
let quality = 'high';
// 動態解析度：每 0.5 秒看平均幀時間，太慢就把 pixelRatio 降 0.1（最低 0.75），夠快就升回來（最高 1.5 或螢幕的 DPR）
// 升的門檻用 17.5 ms 而不是 13 ms：60 Hz 螢幕 vsync 之下，順的時候每幀就是 16.7 ms，13 ms 永遠等不到
const dyn = { t: 0, frames: 0, pr: Math.min(window.devicePixelRatio, 1.5), max: Math.min(window.devicePixelRatio, 1.5), min: 0.75, slow: 0 };
function applyPixelRatio(pr) {
  dyn.pr = Math.round(pr * 10) / 10;
  renderer.setPixelRatio(dyn.pr);
  resize();   // 會一起叫 fx.setSize
}
function updateDynamicRes(dt) {
  if (gameState === 'loading') return;
  if (dt > 0.25) return;   // 分頁切回來的那一幀不算
  dyn.t += dt; dyn.frames++;
  if (dyn.t < 0.5) return;
  const avg = dyn.t / dyn.frames * 1000;
  dyn.t = 0; dyn.frames = 0;
  if (avg > 20 && dyn.pr > dyn.min + 1e-6) applyPixelRatio(Math.max(dyn.min, dyn.pr - 0.1));
  else if (avg < 17.5 && dyn.pr < dyn.max - 1e-6) applyPixelRatio(Math.min(dyn.max, dyn.pr + 0.1));
  // 解析度已經降到底還是不到 50 fps，連續 3 秒就整個切低畫質（關陰影與後製）
  if (quality === 'high' && gameState === 'race' && avg > 20 && dyn.pr <= dyn.min + 1e-6) { dyn.slow += 0.5; if (dyn.slow >= 3) { setQuality('low'); toast('這台電腦跑不順，已自動調低畫質'); } }
  else dyn.slow = 0;
}
function setQuality(q) {
  quality = q;
  const high = q === 'high';
  renderer.shadowMap.enabled = high;
  dyn.max = high ? Math.min(window.devicePixelRatio, 1.5) : 1;
  dyn.pr = Math.min(dyn.pr, dyn.max);
  renderer.setPixelRatio(dyn.pr);
  if (fx) fx.enabled = high;
  scene.traverse(o => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => m.needsUpdate = true); } });
  resize();
  setSeg('seg-quality', q);
}

// ---------- 主迴圈：物理固定 60Hz，畫面跟著螢幕 ----------
let last = performance.now(), acc = 0;
function physicsStep(dt) {
  if (gameState === 'countdown') {
    countdown -= dt;
    const n = Math.ceil(countdown);
    if (n !== lastCount) {
      lastCount = n;
      if (n > 0) { el.count.textContent = n; setLights((4 - n) * 2 - 1, false); SFX.countdown(); if (n === 3) { for (const r of rivals.slice().sort(() => Math.random() - .5).slice(0, 2)) say(r, pick(['我一定贏', '看我的', '今天狀態很好', '誰怕誰']), 2.2); } }
      else { el.count.textContent = 'GO!'; setLights(5, true); SFX.go(); }
      el.count.classList.remove('pop'); void el.count.offsetWidth; el.count.classList.add('pop');
    }
    if (countdown <= -0.7) { gameState = 'race'; raceTime = 0; player.lapStart = 0; el.count.textContent = ''; setLights(0, false); }
    MBit.steer(dt);
  } else if (gameState === 'race') {
    raceTime += dt;
    updatePlayer(dt);
    updateRivals(dt);
    updateItems(dt);
    updateCoach(cornerList, player.hint);
    stepFace(dt);
    updateRoulette(dt);
  } else if (gameState === 'done') {
    updateRivals(dt); updateItems(dt); stepFace(dt);
  } else {
    updateItems(dt); MBit.steer(dt);
  }
}

function frame(now) {
  let dt = (now - last) / 1000; last = now;
  const rawDt = dt;
  if (dt > 0.1) dt = 0.1;
  if (paused) { dt = 0; acc = 0; }   // 暫停：時間不走，畫面照畫
  if (hitSlow > 0) { hitSlow -= dt; dt *= 0.35; }   // 撞到東西的一瞬間慢動作

  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 4) { physicsStep(STEP); acc -= STEP; steps++; }
  if (steps === 4) acc = 0;

  if (gameState === 'countdown' || gameState === 'done') animateKart(player.kart, 0, 0, dt, now / 1000);

  flame.update(dt); dust.update(dt); sparkle.update(dt); smoke.update(dt); sparkB.update(dt); sparkO.update(dt);
  skid.update(); dashBeam.update(dt);
  for (const c of clouds.children) { c.position.x += c.userData.speed * dt * 2; if (c.position.x > 900) c.position.x = -900; }
  updateTraffic(dt); updateWater(dt);
  updateCamera(dt);
  syncItems(items, camera.quaternion, camera.position);
  const shadowAt = (gameState === 'title' || gameState === 'loading') ? camera.position : player.pos;
  cullByDistance(camera.position, shadowAt);
  followShadow(lights.sun, shadowAt, ATMOS.sunDir);
  engineUpdate(Math.min(1, Math.abs(player.speed) / MAX_SPEED), gameState === 'race' && !paused);
  skidUpdate(gameState === 'race' && !paused && (player.drift !== 0 || (Math.abs(player.steer) > 0.55 && player.speed > MAX_SPEED * 0.55) || (player.braking && player.speed > 20)) && !player.offroad);
  if (gameState !== 'title') updateHUD(); else refreshMbUI();

  updateDynamicRes(rawDt);

  // 後製參數：速度感只在比賽中、夠快才出現；太陽位置給鏡頭光暈
  const sp = gameState === 'race' ? Math.abs(player.speed) / MAX_SPEED : 0;
  const speedTarget = Math.min(1, THREE.MathUtils.smoothstep(sp, 0.7, 1.0) * 0.8 + (gameState === 'race' && player.boost > 0 ? 0.5 : 0));
  fxSpeed += (speedTarget - fxSpeed) * Math.min(1, dt * 5);
  if (fx.enabled) sunOnScreen(camera, sunVec);
  fx.render({ boostGlow: player.boost > 0 ? Math.min(1, player.boost) : 0, speed: fxSpeed, time: now / 1000, sun: sunVec, tint: PRESETS[ATMOS.preset].tint });
  drawFace();
  drawBubbles();
  requestAnimationFrame(frame);
}
let fxSpeed = 0;
const sunVec = new THREE.Vector3(0.5, 0.5, 0);

// ---------- 開機：分段建場景，進度條有東西動 ----------
async function boot() {
  try { await bootStages(); }
  catch (err) {
    // 任何一步失敗都要讓學生看得到，不要卡在進度條
    console.error(err);
    loadEl.bar.style.background = '#D7262C';
    loadEl.pct.textContent = '載入失敗：' + errText(err);
    loadEl.tip.textContent = '請重新整理頁面再試一次（Shift 加重新整理）。還是不行就換 Chrome 或 Edge。';
  }
}

async function bootStages() {
  await stage(3, '載入模型（Kenney，CC0）', null);
  await loadModels((f) => { loadEl.bar.style.width = (3 + f * 30) + '%'; });
  await stage(34, '天空與光線', () => {
    buildAtmosphere(scene, renderer); clouds = addClouds(scene, 22); lights = addLights(scene); addGround(scene);
    ATMOS.occluders.push(addMountains(scene));
    setTimeOfDay(timeOfDay, { scene, renderer, lights, clouds });
  });
  await stage(40, '鋪賽道', () => { const curve = buildCurve(); S = sampleCurve(curve); buildRoad(S, scene); buildGate(S, scene); });
  await stage(48, '畫左營的馬路', () => { buildCityRoads(scene, S); buildCrosswalks(scene, S); buildTraffic(scene, CITY_RUNS, S); });
  await stage(60, '蓋街屋與招牌', () => { buildBuildings(scene, S); buildStreetFurniture(scene, S); buildParkedCars(scene, S); });
  await stage(68, '彎道、高架、橋', () => { buildCornerGear(S, scene); buildBridges(S, scene); });
  await stage(76, '85 大樓、港口、愛河', () => { buildKaohsiung(scene, S); landmarks = buildLandmarks(scene, S); const spots = parkTreeSpots(S); if (!buildParkTrees(scene, spots)) addTrees(scene, spots);  buildChunks(scene); for (const c of CHUNKS) ATMOS.occluders.push(c); });
  await stage(84, '放核果與道具', () => {
    items = placeItems(S, scene);
    cornerList = items.corners.filter(c => c.start > COACH_LEAD + 10);
    items.boxes = buildItemBoxes(S, scene, items.corners);
    flame = new Particles(scene, 140, 0xFFB347, 0.9); dust = new Particles(scene, 160, 0xC9B98A, 1.1); sparkle = new Particles(scene, 80, 0xFFF1A8, 0.7); smoke = new Particles(scene, 160, 0xE8E6E0, 1.6);
    sparkB = new Particles(scene, 160, 0x59C8FF, 0.55, true); sparkO = new Particles(scene, 160, 0xFFB043, 0.6, true);
    skid = new SkidMarks(scene);
  });
  await stage(92, '車子進場', () => {
    loadGarageSel();
    player = makeRacer(KART_COLORS[sel.color].hex, currentKart());
    player.kart.group.add(shieldMesh);
    for (let i = 0; i < RIVAL_COUNT; i++) {
      const r = makeRacer(RIVALS[i][1], pick(KARTS), pick(CHAR_IDS));
      r.u = 0; r.lat = 0; r.targetLat = 0; r.base = 0; r.wobble = Math.random() * 10; r.bump = 0; r.name = RIVALS[i][0]; r.wasAhead = true; r.css = '#' + r.kart.color.getHexString();
      rivals.push(r);
    }
    applyDriver();   // 開機就把選的角色放上車、算手感（上次上傳的角色由 restoreDriver 之後再換）
    resetRace(); buildMinimap(S); renderGarageUI();
    fx = new PostFX(renderer, scene, camera); resize();
  });
  await stage(100, '好了', null);
  gameState = 'title';
  restoreDriver();   // 上次上傳的角色（存在 IndexedDB），讀不到就維持松鼠
  loadEl.box.classList.add('hide');
  requestAnimationFrame(frame);
}

// ---------- 按鈕 ----------
// 首頁三顆
document.getElementById('btn-start').addEventListener('click', openStartDialog);
document.getElementById('btn-garage').addEventListener('click', enterGarage);
document.getElementById('btn-settings').addEventListener('click', openSettings);
document.getElementById('btn-board').addEventListener('click', openBoard);
el.gear.addEventListener('click', openSettings);
// 開始小視窗
el.nameInput.value = lsGet(KEYS.name, '');
el.nameInput.addEventListener('input', updateStartTitle);
document.getElementById('btn-go').addEventListener('click', confirmStart);
document.getElementById('btn-start-cancel').addEventListener('click', () => { el.startDlg.classList.add('hide'); SFX.click(); });
el.startDlg.addEventListener('click', e => { if (e.target === el.startDlg) el.startDlg.classList.add('hide'); });   // 點旁邊關掉
onSeg('difficulty', setDifficulty); setSeg('difficulty', difficulty);
// 教學卡
el.tutGo.addEventListener('click', closeTutorial);
el.tutSkip.addEventListener('click', closeTutorial);
// 排行榜抽屜
function openBoard() { renderBoard(el.boardTitle); el.board.classList.add('open'); SFX.click(); }
document.getElementById('btn-board-close').addEventListener('click', () => { el.board.classList.remove('open'); SFX.click(); });
document.getElementById('btn-clear-board').addEventListener('click', () => { if (confirm('清掉這台電腦的排行榜？')) { saveBoard([]); renderBoard(el.boardTitle); } });
// 結算
document.getElementById('btn-again').addEventListener('click', startRace);
document.getElementById('btn-title').addEventListener('click', backToTitle);

// ---------- 設定頁 ----------
function openSettings() {
  if (gameState !== 'title' && gameState !== 'done' && !paused) return;
  closeOverlays();
  if (paused) pauseEl.classList.add('hide');   // 設定頁疊不過暫停選單，先把選單收起來
  el.settings.classList.remove('hide'); SFX.click();
}

// ---------- 暫停：Esc 或 P，HUD 右上也有一顆 ----------
let paused = false;
const pauseEl = document.getElementById('pause');
function togglePause(force) {
  const want = force === undefined ? !paused : force;
  if (want === paused) return;
  if (want && gameState !== 'race' && gameState !== 'countdown') return;
  paused = want;
  pauseEl.classList.toggle('hide', !paused);
  if (!paused) el.settings.classList.add('hide');
  bgmSet(paused ? 'title' : 'race');
  SFX.click();
}
document.getElementById('btn-pause').addEventListener('click', () => togglePause(true));
document.getElementById('pause-resume').addEventListener('click', () => togglePause(false));
document.getElementById('pause-restart').addEventListener('click', () => { togglePause(false); startRace(); });
document.getElementById('pause-settings').addEventListener('click', openSettings);
document.getElementById('pause-title').addEventListener('click', () => { togglePause(false); backToTitle(); });
pauseEl.addEventListener('click', e => { if (e.target === pauseEl) togglePause(false); });
document.getElementById('btn-settings-close').addEventListener('click', () => { closeOverlays(); SFX.click(); });
onSeg('seg-sound', v => { setMuted(v === 'off'); setSeg('seg-sound', v); }); setSeg('seg-sound', isMuted() ? 'off' : 'on');
onSeg('seg-quality', q => { setQuality(q); dyn.slow = 0; }); setSeg('seg-quality', quality);
onSeg('seg-face', v => { setFaceOn(v === 'on'); setSeg('seg-face', v); }); setSeg('seg-face', isFaceOn() ? 'on' : 'off');
document.getElementById('btn-howto').addEventListener('click', () => openTutorial('review'));
// 時段：白天／黃昏（記在這台電腦）
let timeOfDay = lsChoice(KEYS.time, PRESETS, 'day');
function applyTimeOfDay(name) {
  timeOfDay = name;
  setTimeOfDay(name, { scene, renderer, lights, clouds });
  setSeg('seg-time', timeOfDay);
  lsSet(KEYS.time, name);
}
setSeg('seg-time', timeOfDay);
onSeg('seg-time', applyTimeOfDay);

window.addEventListener('pointerdown', () => { bgmStart(); bgmSet(gameState === 'race' ? 'race' : 'title'); }, { once: true });
window.addEventListener('keydown', () => { bgmStart(); bgmSet(gameState === 'race' ? 'race' : 'title'); }, { once: true });

loadEl.tip.textContent = '小提示：' + pick(TIPS);
boot();

// 除錯口（測試用）：window.__game
window.__game = { audioState, driver, useDriver, clearDriver, garage, enterGarage, exitGarage, sel, selectCharacter, rebuildPlayer, CHARACTERS, KARTS, tuneFrom, buildCharacter, openSettings, openStartDialog, openBoard, openTutorial, setMbOpen, setDifficulty, setMood, say, face, drawFaceCam: drawFace, updateFace: stepFace, updateBubbles: drawBubbles, coach, coachReset, get cornerList() { return cornerList; }, get difficulty() { return difficulty; }, togglePause, get paused() { return paused; }, teleportForward, usePowerup, startRoulette, roulette, hazards, POWERUPS, dyn, applyPixelRatio, updateDynamicRes, applyTimeOfDay, ATMOS, get player() { return player; }, keys, get S() { return S; }, rivals, get items() { return items; }, get state() { return gameState; }, get time() { return raceTime; }, computeRank, nearest, startRace, setQuality, get fx() { return fx; }, step(n = 1) { for (let i = 0; i < n; i++) physicsStep(STEP); }, render() { updateCamera(STEP); syncItems(items, camera.quaternion, camera.position); cullByDistance(camera.position); updateHUD(); fx.render(); },
  // 量 draw call：renderer.info 每次 render 會歸零，後製最後一道只有 1 個 call，所以只量場景那一道
  measure() { const r = renderer; r.info.autoReset = false; r.info.reset(); r.setRenderTarget(fx.enabled ? fx.rt : null); r.render(scene, camera); const o = { calls: r.info.render.calls, triangles: r.info.render.triangles, pixelRatio: r.getPixelRatio() }; r.info.autoReset = true; r.setRenderTarget(null); return o; } };
