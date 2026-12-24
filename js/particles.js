// 粒子：固定數量的點循環使用（火焰、煙、塵土、火花）。死掉的點藏到地底下
import * as THREE from 'three';
import { radialTexture } from './world.js';

let _softDot = null;
function softDot() {
  return _softDot || (_softDot = radialTexture(64, 2, 30, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]));
}

export class Particles {
  constructor(scene, count, color, size, additive = false) {
    this.count = count; this.i = 0;
    this.pos = new Float32Array(count * 3);
    this.vel = []; this.life = new Float32Array(count); this.grav = new Float32Array(count);
    for (let i = 0; i < count; i++) { this.vel.push(new THREE.Vector3()); this.pos[i * 3 + 1] = -100; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.PointsMaterial({ color, size, map: softDot(), transparent: true, opacity: 0.9, depthWrite: false, sizeAttenuation: true, alphaTest: 0.05, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.visible = false;   // 還沒有粒子，先不畫
    this.live = false;
    scene.add(this.points);
  }
  emit(p, v, life, grav = 2) {
    const i = this.i; this.i = (this.i + 1) % this.count;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i].copy(v); this.life[i] = life; this.grav[i] = grav;
    this.live = true; this.points.visible = true;
  }
  update(dt) {
    if (!this.live) return;   // 全部都死了：不用算、不用上傳、也不佔 draw call
    let any = false;
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.pos[i * 3] += this.vel[i].x * dt; this.pos[i * 3 + 1] += this.vel[i].y * dt; this.pos[i * 3 + 2] += this.vel[i].z * dt;
      this.vel[i].y += this.grav[i] * dt;
      if (this.life[i] <= 0) this.pos[i * 3 + 1] = -100; else any = true;
    }
    this.points.geometry.attributes.position.needsUpdate = true;   // 最後一顆死掉的這一幀也要傳（把它藏到地底）
    if (!any) { this.live = false; this.points.visible = false; }
  }
}
