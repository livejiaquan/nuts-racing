#!/usr/bin/env node
// 核果賽車回歸測試與效能量測。不用裝任何套件：Node 22 以上（內建 fetch、WebSocket）加上電腦裡的 Chrome。
//
//   node tests/run.mjs                 跑回歸情境，和 tests/golden.json 比對
//   node tests/run.mjs --update        把這次的結果存成新的 golden（確定現在的版本是對的才用）
//   node tests/run.mjs --bench         量效能（預設 5 次取中位數）
//   node tests/run.mjs --root <資料夾>  測另一份程式（例如某個舊版的 git worktree）
//
// 做法：自己開一個本機伺服器，在 index.html 最前面插入 tests/harness/pre.js（固定亂數種子、接管主迴圈），
// 再用無頭 Chrome 開起來，把 scenario.js 或 bench.js 丟進頁面執行。正式版的檔案完全不用改。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };

const ROOT = path.resolve(opt('--root', path.join(HERE, '..')));
const SCRIPT = opt('--script', null);       // 跑自己寫的頁內腳本（要定義 window.__run），結果印成 JSON
const MODE = SCRIPT ? 'custom' : flag('--bench') ? 'bench' : 'golden';
const SEED = +opt('--seed', 12345);
const RUNS = +opt('--runs', MODE === 'bench' ? 5 : 1);
const GOLDEN = path.resolve(opt('--golden', path.join(HERE, 'golden.json')));
const OUT = opt('--out', null);
const SHOTS = opt('--shots', null);          // 給一個資料夾：沿途把每個畫面拍成 PNG
const SIZE = opt('--size', '1280x720').split('x').map(Number);
const CHROME = opt('--chrome', process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => fs.existsSync(p)));
if (!CHROME) { console.error('找不到 Chrome，用 --chrome <路徑> 指定'); process.exit(2); }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.glb': 'model/gltf-binary', '.hex': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const base = p.startsWith('/__harness/') ? path.join(HERE, 'harness') : ROOT;
    const rel = p.startsWith('/__harness/') ? p.slice('/__harness/'.length) : p.slice(1);
    const file = path.resolve(base, rel);
    if (path.relative(base, file).startsWith('..') || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    let body = fs.readFileSync(file);
    if (base === ROOT && rel === 'index.html') {
      const inject = `<script>window.__TEST=${JSON.stringify({ seed: SEED, mode: MODE === 'bench' ? 'bench' : 'golden' })}</script><script src="/__harness/pre.js"></script>`;
      body = Buffer.from(body.toString('utf8').replace(/<head>/i, (m) => m + inject));
    }
    if (base === ROOT && rel === 'lib/three.module.js') {
      // three.js 產生 UUID 用的亂數改走另一條（原因見 harness/pre.js），遊戲自己的亂數才不會被「建了幾個物件」影響
      let hits = 0;
      const src = body.toString('utf8').replace(/function generateUUID\(\) \{[\s\S]*?\n\}/, (m) => m.replace(/Math\.random\(\)/g, () => { hits++; return 'window.__uuidRnd()'; }));
      if (hits !== 4) throw new Error('three.module.js 的 generateUUID 長得和預期不一樣（換到 ' + hits + ' 處）');
      body = Buffer.from(src);
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// 最小的 Chrome DevTools Protocol 客戶端
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; ws.addEventListener('message', (e) => this.onMessage(JSON.parse(e.data))); }
  onMessage(m) {
    if (m.id && this.pending.has(m.id)) { const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
    else if (m.method) { this.events.push(m); if (this.onEvent) this.onEvent(m); }
  }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 20 * 60 * 1000 });
    if (r.exceptionDetails) throw new Error('頁面裡出錯：' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  }
}

async function launchChrome() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nuts-racing-test-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${SIZE[0]},${SIZE[1]}`, '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
  if (!fs.existsSync(portFile)) { proc.kill(); throw new Error('Chrome 沒有開起來'); }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const close = () => { try { proc.kill(); } catch (e) {} setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 500); };
  return { port, close };
}

async function runOnce(serverPort) {
  const chrome = await launchChrome();
  try {
    const targets = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
    const cdp = new CDP(ws);
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable'); await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });   // 外部字型不算在測試裡，離線也能跑
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await cdp.send('Runtime.addBinding', { name: '__shotBinding' });
      cdp.onEvent = async (m) => {
        if (m.method !== 'Runtime.bindingCalled' || m.params.name !== '__shotBinding') return;
        const label = m.params.payload;
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOTS, label.replace(/[^\w\u4e00-\u9fff-]/g, '_') + '.png'), Buffer.from(shot.data, 'base64'));
        await cdp.send('Runtime.evaluate', { expression: `window.__shotWait[${JSON.stringify(label)}]()` });
      };
    }
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverPort}/index.html` });
    const script = fs.readFileSync(SCRIPT || path.join(HERE, 'harness', MODE === 'bench' ? 'bench.js' : 'scenario.js'), 'utf8');
    await cdp.evaluate('new Promise(r => { if (document.readyState === "complete") r(); else addEventListener("load", r); })');
    await cdp.evaluate(script + '\n;0');
    const result = await cdp.evaluate(MODE === 'custom' ? 'window.__run()' : MODE === 'bench' ? 'window.__runBench()' : 'window.__runGolden()');
    const consoleErrors = cdp.events.filter((e) => (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') || e.method === 'Runtime.exceptionThrown')
      .map((e) => e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text) : e.params.args.map((a) => a.value || a.description).join(' '));
    ws.close();
    return { result, consoleErrors };
  } finally { chrome.close(); }
}

// 逐欄位比對；thumbs（GPU 畫面縮圖）用容差
function diff(a, b, where, out) {
  if (out.length > 40) return;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') { if (!Object.is(a, b) && !(a === null && b === null)) out.push(`${where}: golden=${JSON.stringify(a)} 現在=${JSON.stringify(b)}`); return; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(`${where}: 型別不同`); return; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) diff(a[k], b[k], where + (Array.isArray(a) ? `[${k}]` : '.' + k), out);
}
function compareGolden(golden, now) {
  const diffs = [];
  const { thumbs: gt, ...gRest } = golden, { thumbs: nt, ...nRest } = now;
  diff(gRest, nRest, '', diffs);
  const thumbReport = [];
  for (let i = 0; i < Math.max(gt.length, nt.length); i++) {
    const a = gt[i], b = nt[i];
    if (!a || !b || a.label !== b.label || a.grid.length !== b.grid.length) { diffs.push(`thumbs[${i}]: 張數或標籤不同`); continue; }
    let sum = 0, max = 0;
    for (let k = 0; k < a.grid.length; k++) { const d = Math.abs(a.grid[k] - b.grid[k]); sum += d; if (d > max) max = d; }
    const mean = sum / a.grid.length;
    thumbReport.push({ label: a.label, meanAbsDiff: +mean.toFixed(3), maxDiff: max });
    if (mean > 2 || max > 24) diffs.push(`thumbs[${a.label}]: 畫面差太多（平均差 ${mean.toFixed(2)}，最大差 ${max}，容許 2／24，色階 0～255）`);
  }
  return { diffs, thumbReport };
}

const server = await startServer();
const port = server.address().port;
let exit = 0;
try {
  if (MODE === 'custom') {
    const { result, consoleErrors } = await runOnce(port);
    console.log(JSON.stringify({ result, consoleErrors }));
    if (consoleErrors.length || (result && result.ok === false)) { console.error('FAIL'); exit = 1; } else console.log('PASS');
  } else if (MODE === 'golden') {
    const t0 = Date.now();
    const { result, consoleErrors } = await runOnce(port);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (OUT) fs.writeFileSync(OUT, JSON.stringify(result));
    const problems = [];
    if (consoleErrors.length) problems.push('console 有錯誤：\n  ' + consoleErrors.slice(0, 10).join('\n  '));
    if (result.notes.errors.length) problems.push('頁面有未處理的錯誤：\n  ' + result.notes.errors.join('\n  '));
    if (!result.notes.race1Finished) problems.push('第一場沒有跑完（自動駕駛 ' + result.notes.race1Frames + ' 幀還沒到終點）');
    if (!result.notes.timeFrozenWhilePaused) problems.push('暫停時比賽時間還在走');
    const summary = `root=${ROOT}\n幀數：第一場 ${result.notes.race1Frames} 幀；亂數呼叫 ${result.notes.rndTotal} 次；快照 ${result.snaps.length} 個、畫面狀態 ${result.doms.length} 個、縮圖 ${result.thumbs.length} 張；${secs} 秒`;
    if (SHOTS) { console.log(summary + '\n截圖存在 ' + SHOTS + '（截圖模式會多跑幾幀，不比對 golden）'); if (problems.length) { console.error(problems.join('\n')); exit = 1; } }
    else if (flag('--update')) {
      if (problems.length) { console.error(summary + '\n不能存成 golden：\n' + problems.join('\n')); exit = 1; }
      else { fs.writeFileSync(GOLDEN, JSON.stringify(result)); console.log(summary + '\n已存成 golden：' + GOLDEN); }
    } else {
      if (!fs.existsSync(GOLDEN)) { console.error('還沒有 golden，先在確定正確的版本上跑 --update'); exit = 2; }
      else {
        const { diffs, thumbReport } = compareGolden(JSON.parse(fs.readFileSync(GOLDEN, 'utf8')), result);
        if (diffs.length) problems.push(`和 golden 有 ${diffs.length}${diffs.length > 40 ? '+' : ''} 處不同：\n  ` + diffs.slice(0, 40).join('\n  '));
        const worst = thumbReport.reduce((m, t) => Math.max(m, t.meanAbsDiff), 0);
        console.log(summary + `\n縮圖最大平均差 ${worst}（色階 0～255）`);
        if (problems.length) { console.error('FAIL\n' + problems.join('\n')); exit = 1; } else console.log('PASS：狀態快照、畫面狀態、亂數次數和 golden 完全一致');
      }
    }
  } else {
    const runs = [];
    for (let i = 0; i < RUNS; i++) { const { result, consoleErrors } = await runOnce(port); result.consoleErrors = consoleErrors.length; runs.push(result); process.stderr.write(`第 ${i + 1}/${RUNS} 次：開機 ${result.bootMs} ms，比賽每幀中位數 ${result.frameRace.median} ms\n`); }
    const med = (f) => { const s = runs.map(f).sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
    const rng = (f) => { const s = runs.map(f).sort((a, b) => a - b); return [s[0], s[s.length - 1]]; };
    const metric = (f) => ({ median: med(f), range: rng(f) });
    const summary = {
      root: ROOT, runs: RUNS, gpu: runs[0].gpu, canvas: runs[0].canvas,
      bootMs: metric((r) => r.bootMs), bootFromNavMs: metric((r) => r.bootFromNavMs),
      frameTitleMedianMs: metric((r) => r.frameTitle.median), frameTitleMeanMs: metric((r) => r.frameTitle.mean),
      frameRaceMedianMs: metric((r) => r.frameRace.median), frameRaceMeanMs: metric((r) => r.frameRace.mean), frameRaceP95Ms: metric((r) => r.frameRace.p95),
      physicsUsPerStep: metric((r) => r.physicsUsPerStep),
      heapTitleMB: metric((r) => +(r.heapTitle / 1048576).toFixed(2)), heapRaceMB: metric((r) => +(r.heapRace / 1048576).toFixed(2)),
      memTitle: runs[0].memTitle, memRace: runs[0].memRace, measureTitle: runs[0].measureTitle, measureRace: runs[0].measureRace,
      stateAfter: runs[0].stateAfter, sameStateEveryRun: runs.every((r) => JSON.stringify(r.stateAfter) === JSON.stringify(runs[0].stateAfter)),
      errors: runs.reduce((n, r) => n + r.errors.length + r.consoleErrors, 0)
    };
    console.log(JSON.stringify(summary, null, 2));
    if (OUT) fs.writeFileSync(OUT, JSON.stringify({ summary, runs }, null, 2));
  }
} catch (err) { console.error('測試本身出錯：' + (err && err.stack || err)); exit = 2; }
server.close();
process.exit(exit);
