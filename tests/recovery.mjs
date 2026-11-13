import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
export async function testRecovery() {
  const source = (await readFile(new URL('../worker/index.js', import.meta.url), 'utf8')).replace("import { DurableObject } from 'cloudflare:workers';", 'class DurableObject { constructor() {} }');
  const { RaceRoom } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const id1 = 'player-one-identity', id2 = 'player-two-identity';
  const socket = (id, progress) => ({ data: { id, name: id, selection: { character: 'owl', kart: 'sport', color: 2 }, ready: true, seat: id === id1 ? 0 : 1, state: { x: 0, y: 0, z: 0, at: Date.now(), progress }, window: Date.now(), count: 30 }, deserializeAttachment() { return structuredClone(this.data); }, serializeAttachment(data) { this.data = structuredClone(data); }, send() {}, close() {} });
  const a = socket(id1, 100), b = socket(id2, 200);
  const data = new Map([['room', { phase: 'racing', raceId: 'race', startAt: Date.now() - 10000, host: id1, racers: { [id1]: { id: id1, name: '先到', progress: 0, finishTime: 1 }, [id2]: { id: id2, name: '未到', progress: 0, finishTime: null } }, deadline: Date.now() - 1, expires: Date.now() + 86400000 }]]);
  const ctx = { getWebSockets: () => [a, b], blockConcurrencyWhile(fn) { this.ready = fn(); }, storage: { get: async key => structuredClone(data.get(key)), put: async (key, value) => data.set(key, structuredClone(value)), setAlarm: async () => {}, deleteAll: async () => data.clear() } };
  const room = new RaceRoom(ctx, {}); await ctx.ready;
  assert.equal(room.players.size, 2); assert.equal(room.meta.racers[id2].progress, 200); assert.equal(room.players.get(id1).count, 30);
  await room.alarm(); assert.equal(room.meta.phase, 'results'); assert.equal(room.meta.results[1].time, null);
  const woke = new RaceRoom(ctx, {}); await ctx.ready;
  assert.equal(woke.meta.results[0].name, '先到'); assert.equal(woke.meta.host, id1);
  console.log('PASS hibernation reconstruction: identities, latest progress, rate budget, host, results and expired DNF alarm');
}
