import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
export async function startServer() {
  if (process.env.TEST_BASE_URL) return { base: process.env.TEST_BASE_URL, stop() {} };
  const base = 'http://127.0.0.1:8790';
  const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8790'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let output = ''; child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
  const stop = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(base + '/api/rooms/IO01')).status === 400) return { base, stop }; } catch {}
    await delay(250);
  }
  stop(); throw new Error(`Wrangler did not start:\n${output}`);
}
