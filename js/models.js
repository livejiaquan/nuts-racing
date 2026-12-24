// Kenney 模型（CC0）：載入 GLB、合併成單一幾何體、同包同方格合成 BatchedMesh 大量擺放
// 素材：assets/kenney/*（City Kit Commercial / Suburban / Roads、Car Kit），授權見同資料夾 License_*.txt
import * as THREE from 'three';
import { GLTFLoader } from '../lib/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from '../lib/addons/utils/BufferGeometryUtils.js';

const loader = new GLTFLoader();
export const MODELS = {};   // name → { geo, mat, size, min, max, pack }
const PACK_MAT = {};        // 包名 → 共用材質

// 把一個 GLB 的所有 mesh 合併成一個幾何體（Kenney 每包共用一張貼圖，材質可以共用）
function flatten(gltf) {
  const geos = [];
  let mat = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    // 只留 position / normal / uv，不同 mesh 的屬性才對得起來
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (g.index) geos.push(g.toNonIndexed()); else geos.push(g);
    if (!mat) mat = Array.isArray(o.material) ? o.material[0] : o.material;
  });
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  merged.computeBoundingBox();
  const bb = merged.boundingBox;
  const size = new THREE.Vector3().subVectors(bb.max, bb.min);
  // 材質：用原本的貼圖，改成 Lambert 省效能，並確保貼圖色彩空間正確
  const m = new THREE.MeshLambertMaterial({ map: mat && mat.map ? mat.map : null, color: mat && mat.color ? mat.color.clone() : new THREE.Color(0xffffff) });
  if (m.map) { m.map.colorSpace = THREE.SRGBColorSpace; m.map.anisotropy = 4; }
  return { geo: merged, mat: m, size, min: bb.min.clone(), max: bb.max.clone() };
}

// 用到的模型，照資料夾（＝貼圖包）分。順序不要動：蓋街屋、擺車是用亂數抽索引，順序變了同一個種子的街景就不同
export const COMM = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e', 'building-f', 'building-g', 'building-h', 'building-i', 'building-j', 'building-k', 'building-l', 'building-m', 'building-n'];
export const SKY = ['building-skyscraper-a', 'building-skyscraper-b', 'building-skyscraper-c', 'building-skyscraper-d', 'building-skyscraper-e'];
export const HOUSE = ['building-type-a', 'building-type-b', 'building-type-c', 'building-type-d', 'building-type-e', 'building-type-f', 'building-type-g', 'building-type-h', 'building-type-i', 'building-type-j', 'building-type-k', 'building-type-l'];
export const CARS = ['sedan', 'taxi', 'van', 'suv', 'hatchback-sports', 'delivery', 'police', 'truck'];
const PACKS = { commercial: [...COMM, ...SKY], suburban: [...HOUSE, 'tree-large', 'tree-small'], roads: ['light-curved', 'traffic-light'], cars: CARS };

export function loadModels(onProgress) {
  const list = Object.entries(PACKS).flatMap(([dir, names]) => names.map(n => [n, 'assets/kenney/' + dir + '/' + n + '.glb']));
  let done = 0;
  return Promise.all(list.map(([name, url]) => new Promise((resolve) => {
    loader.load(url, (gltf) => {
      MODELS[name] = flatten(gltf);
      // 同一包（assets/kenney/<包名>/）共用一張 colormap，之後同包同方格要合成一個 BatchedMesh，材質也共用
      const pack = (/kenney\/([^/]+)\//.exec(url) || [])[1] || url;
      if (MODELS[name]) { MODELS[name].pack = pack; if (PACK_MAT[pack]) MODELS[name].mat = PACK_MAT[pack]; else PACK_MAT[pack] = MODELS[name].mat; }
      done++; if (onProgress) onProgress(done / list.length);
      resolve();
    }, undefined, (err) => { console.warn('模型載不到', url, err); done++; if (onProgress) onProgress(done / list.length); resolve(); });
  })));
}

// 擺一批同款模型：items = [{x, y, z, rotY, scale}]
// 先登記，等 buildChunks() 再一起蓋：同一包（同一張貼圖）、同一個 200 公尺方格的模型合成一個 BatchedMesh（一個 draw call），
// 鏡頭外、太遠的整個方格不畫；BatchedMesh 自己還會逐棟做視錐剔除
export const CHUNKS = [];
const CHUNK = 200;
const FAR = 480;            // 方格中心離鏡頭超過這個距離（再加方格大小）就不畫
const PENDING = [];
export function instanceModel(name, items) {
  if (MODELS[name] && items.length) PENDING.push({ name, items });
}

export function buildChunks(scene) {
  const groups = {};   // 包名 + 方格 → { mat, list: [{name, it}] }
  for (const { name, items } of PENDING) {
    const m = MODELS[name];
    for (const it of items) {
      const key = m.pack + '|' + Math.floor(it.x / CHUNK) + ',' + Math.floor(it.z / CHUNK);
      const g = groups[key] = groups[key] || { mat: m.mat, list: [] };
      g.list.push({ name, it });
    }
  }
  PENDING.length = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 1, 0);
  for (const key of Object.keys(groups)) {
    const { mat, list } = groups[key];
    // 這格用到的模型各加一次幾何，頂點數先加總
    const names = [...new Set(list.map(x => x.name))];
    let verts = 0;
    for (const n of names) verts += MODELS[n].geo.attributes.position.count;
    const bm = new THREE.BatchedMesh(list.length, verts, verts, mat);
    const geoId = {};
    for (const n of names) geoId[n] = bm.addGeometry(MODELS[n].geo);
    let cx = 0, cz = 0;
    for (const { name, it } of list) {
      const m = MODELS[name];
      const sc = it.scale || 1;
      q.setFromAxisAngle(axis, it.rotY || 0);
      p.set(it.x, (it.y || 0) - m.min.y * sc, it.z);
      s.set(sc, sc, sc);
      m4.compose(p, q, s);
      bm.setMatrixAt(bm.addInstance(geoId[name]), m4);
      cx += it.x; cz += it.z;
    }
    bm.castShadow = true;
    bm.receiveShadow = true;
    bm.frustumCulled = true;
    bm.sortObjects = false;   // 都是不透明的，不用每個 render pass 依深度排一次（逐棟視錐剔除照舊）
    bm.computeBoundingSphere();
    bm.userData.center = new THREE.Vector3(cx / list.length, 0, cz / list.length);
    bm.userData.far = FAR;   // 霧從 320 公尺開始、1050 公尺全白；480 公尺外的街屋已經淡到和天空差不多
    scene.add(bm);
    CHUNKS.push(bm);
  }
}

// 每幀呼叫：離鏡頭太遠的方格關掉（霧已經快看不到了）
// shadowPos 是影子相機跟著的點（玩家）：方格中心離它 120 公尺（加方格半對角線）以外就不投影，陰影相機半寬只有 90 公尺，投了也看不到
const _tmp = new THREE.Vector3();
const SHADOW_DIST = 120 + CHUNK * 0.71;
export function cullByDistance(camPos, shadowPos = camPos) {
  for (const im of CHUNKS) {
    _tmp.copy(im.userData.center); _tmp.y = camPos.y;
    im.visible = _tmp.distanceTo(camPos) < im.userData.far + CHUNK * 0.75;
    if (im.visible) { _tmp.y = shadowPos.y; im.castShadow = _tmp.distanceTo(shadowPos) < SHADOW_DIST; }
  }
}
