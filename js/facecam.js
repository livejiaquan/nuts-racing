// 車手臉部小畫面：第二支鏡頭架在車頭、往回拍車手的臉，背景就是你後面的路和追上來的車。
// 畫到一張小的 render target（每兩幀更新一次），再貼到畫面下方中間那一格
import * as THREE from 'three';
import { animateFace } from './kart.js';
import { KEYS, lsGet, lsSet } from './store.js';

let faceOn = lsGet(KEYS.face) !== 'off';
export function isFaceOn() { return faceOn; }
export function setFaceOn(on) { faceOn = on; lsSet(KEYS.face, on ? 'on' : 'off'); }

const faceCam = new THREE.PerspectiveCamera(34, 16 / 9, 0.3, 160);
const faceRT = new THREE.WebGLRenderTarget(352, 198, { type: THREE.HalfFloatType });
const blitScene = new THREE.Scene(), blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const blitQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: faceRT.texture }));
blitScene.add(blitQuad);
const faceEl = document.getElementById('facecam');
const UP = new THREE.Vector3(0, 1, 0);
const tF = new THREE.Vector3(), tR = new THREE.Vector3(), tV = new THREE.Vector3(), look = new THREE.Vector3(), size = new THREE.Vector2();

export const face = { mood: 'normal', t: 0, glance: 0, tick: 0 };
export function setMood(m, dur) { face.mood = m; face.t = dur; }

// 心情：撞到、吃到核果這些事件有時效；沒事件時看有沒有在漂移、後面有沒有車貼上來。
// state 是遊戲狀態（race／done…）；rank() 回傳現在第幾名（只在結算時問）
export function updateFace(dt, player, rivals, state, rank) {
  if (face.t > 0) { face.t -= dt; if (face.t <= 0) face.mood = 'normal'; }
  let glance = 0, worried = false;
  if (state === 'race') {
    tF.set(Math.sin(player.heading), 0, Math.cos(player.heading)); tR.set(-Math.cos(player.heading), 0, Math.sin(player.heading));
    for (const r of rivals) {
      tV.subVectors(r.pos, player.pos);
      const back = -tV.dot(tF), lat = tV.dot(tR);
      if (back > 1 && back < 11 && Math.abs(lat) < 7) { worried = true; glance = lat < 0 ? -1 : 1; break; }
    }
  }
  face.glance += (glance - face.glance) * Math.min(1, dt * 4);
  let mood = face.t > 0 ? face.mood : (player.drift ? 'focus' : (worried ? 'worried' : 'normal'));
  if (state === 'done') mood = rank() === 1 ? 'happy' : 'normal';
  animateFace(player.kart, mood, face.glance, dt);
  if (faceEl.dataset.mood !== mood) faceEl.dataset.mood = mood;
}

// show：這一幀要不要顯示；every：每幾幀重拍一次（高畫質 2、低畫質 4）
export function drawFaceCam(renderer, scene, player, show, every) {
  faceEl.classList.toggle('hide', !show);
  if (!show) return;
  const r = renderer;
  face.tick++;
  if (face.tick % every === 0) {
    tF.set(Math.sin(player.heading), 0, Math.cos(player.heading));
    const hy = player.kart.driver.position.y + 1.0;   // 角色頭的高度：座位高度加一點
    faceCam.position.copy(player.pos).addScaledVector(tF, 2.9).addScaledVector(UP, hy - 0.05);
    look.copy(player.pos).addScaledVector(tF, player.kart.driver.position.z).addScaledVector(UP, hy);
    faceCam.lookAt(look);
    const sm = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;   // 陰影貼圖沿用主畫面那張，不重算
    r.setRenderTarget(faceRT); r.render(scene, faceCam);
    r.shadowMap.autoUpdate = sm;
  }
  // 貼到畫面：只畫在小框那個區域
  const rect = faceEl.getBoundingClientRect();
  const x = rect.left + 4, y = window.innerHeight - rect.bottom + 4, w = rect.width - 8, h = rect.height - 8;
  r.setRenderTarget(null);
  r.setViewport(x, y, w, h); r.setScissor(x, y, w, h); r.setScissorTest(true);
  const ac = r.autoClear; r.autoClear = false;
  r.render(blitScene, blitCam);
  r.autoClear = ac; r.setScissorTest(false);
  r.getSize(size); r.setViewport(0, 0, size.x, size.y);
}
