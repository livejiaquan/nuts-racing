import { test, expect } from '@playwright/test';

function configureBrowser() {
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    localStorage.setItem('nuts-racing-facecam', 'off');
    localStorage.setItem('nuts-racing-tutorial-v1', '1');
  }
  // Keep the full scene and real renderer, at a resolution SwiftShader can run twice.
  const originalContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, options) {
    return originalContext.call(this, type, type.startsWith('webgl') ? { ...options, antialias: false } : options);
  };
  const raf = window.requestAnimationFrame.bind(window);
  let configured = false;
  window.requestAnimationFrame = callback => raf(now => {
    if (!configured && window.__game?.fx) {
      window.__game.setQuality('low'); window.__game.applyPixelRatio(0.3);
      window.__game.dyn.auto = false; configured = true;
    }
    callback(now);
  });
}
async function setup(context, errors) {
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await context.addInitScript(configureBrowser);
  context.on('page', page => {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  });
}
async function loaded(page) {
  await expect(page.locator('#loading')).toBeHidden({ timeout: 60000 });
  await page.waitForFunction(() => !!window.__mp);
}

test('friends create/join, race, see moving karts, reconnect, finish and rematch', async ({ browser }) => {
  const errors = [];
  const a = await browser.newContext(), b = await browser.newContext();
  await setup(a, errors); await setup(b, errors);
  const host = await a.newPage(), friend = await b.newPage();
  try {
    await host.goto('/?mpTest=1&seed=123'); await loaded(host);
    await host.getByRole('button', { name: '多人連線', exact: true }).click();
    await host.locator('#mp-name').fill('松鼠哥哥');
    await host.locator('#mp-character').selectOption('owl'); await host.locator('#mp-kart').selectOption('sport');
    await host.getByRole('button', { name: '建立房間', exact: true }).click();
    await expect(host.locator('#mp-room-code')).toHaveText(/^[A-HJ-NP-Z2-9]{4}$/);
    const share = await host.locator('#mp-share').inputValue();
    await friend.goto(share); await loaded(friend);
    await expect(friend.locator('#mp-panel')).toBeVisible();
    await friend.locator('#mp-name').fill('水豚妹妹');
    await friend.locator('#mp-character').selectOption('capybara'); await friend.locator('#mp-kart').selectOption('bus');
    await friend.getByRole('button', { name: '加入房間', exact: true }).click();
    await expect(host.locator('#mp-players li')).toHaveCount(2);
    await expect(friend.locator('#mp-players')).toContainText('★ 房主 松鼠哥哥');
    await expect(host.locator('#mp-players')).toContainText('水豚 / 小巴');
    await host.locator('#mp-ready').click(); await friend.locator('#mp-ready').click();
    await expect(host.locator('#mp-ready-count')).toHaveText('準備 2 / 2 人');
    await Promise.all([host, friend].map(page => page.evaluate(() => {
      window.__seenCountdown = [];
      new MutationObserver(() => {
        const text = document.getElementById('countdown').textContent;
        if (/^[123]$/.test(text)) window.__seenCountdown.push(text);
      }).observe(document.getElementById('countdown'), { childList: true, subtree: true });
    })));
    await host.locator('#mp-start').click();
    await Promise.all([host, friend].map(page => expect.poll(() => page.evaluate(() => window.__game.state)).toBe('race')));
    expect(await friend.evaluate(() => window.__mp.startAt)).toBe(await host.evaluate(() => window.__mp.startAt));
    // Software WebGL can skip displayed seconds; both real DOMs must show the aligned countdown.
    for (const page of [host, friend]) expect(await page.evaluate(() => window.__seenCountdown)).toContain('3');
    await expect(host.locator('#hud-rank')).toContainText('/2');
    await expect(friend.locator('#hud-rank')).toContainText('/2');
    expect(await host.evaluate(() => window.__game.rivals.length)).toBe(0);
    await expect.poll(() => host.evaluate(() => window.__mp.remotes.filter(r => r.visible && r.attached && r.samples > 0).length)).toBe(1);
    await expect.poll(() => friend.evaluate(() => window.__mp.remotes.filter(r => r.visible && r.attached && r.samples > 0).length)).toBe(1);
    expect((await host.evaluate(() => window.__mp.remotes[0])).selection).toMatchObject({ character: 'capybara', kart: 'bus' });
    const initial = await friend.evaluate(() => window.__mp.remotes[0].position);
    await host.keyboard.down('ArrowUp');
    await expect.poll(async () => {
      const p = await friend.evaluate(() => window.__mp.remotes[0].position);
      return Math.hypot(p[0] - initial[0], p[2] - initial[2]);
    }).toBeGreaterThan(2);
    await host.keyboard.up('ArrowUp');
    // Teleports snap instead of sweeping across the map; attack items become a local boost.
    await host.evaluate(() => { window.__game.teleportForward(26); for (const id of ['lightning', 'missile', 'banana']) window.__game.usePowerup(window.__game.POWERUPS.find(p => p.id === id)); });
    const identity = await friend.evaluate(() => window.__mp.id);
    await friend.evaluate(() => window.__mp.socket.close());
    await expect.poll(() => friend.evaluate(() => window.__mp.socket.readyState)).toBe(1);
    expect(await friend.evaluate(() => window.__mp.id)).toBe(identity);
    await expect.poll(() => host.evaluate(() => window.__mp.room.players.length)).toBe(2);
    await host.evaluate(() => window.__mp.finish()); await friend.evaluate(() => window.__mp.finish());
    await expect(host.locator('#mp-results')).toBeVisible(); await expect(friend.locator('#mp-results')).toBeVisible();
    await expect(host.locator('#mp-results-body tr')).toHaveCount(2);
    await host.locator('#mp-again').click();
    await expect(host.locator('#mp-ready')).toBeVisible(); await expect(friend.locator('#mp-ready')).toBeVisible();
    await expect(host.locator('#mp-ready-count')).toHaveText('準備 0 / 2 人');
    // Explicit leave migrates host, preserves the other player, and restores single-player AI.
    await host.locator('#mp-leave').click();
    await expect.poll(() => friend.evaluate(() => window.__mp.room.host === window.__mp.id)).toBe(true);
    expect(await host.evaluate(() => window.__game.rivals.length)).toBe(7);
    await host.getByRole('button', { name: '單人遊戲', exact: true }).click();
    await host.locator('#player-name').fill('單人測試'); await host.locator('#btn-go').click();
    await expect.poll(() => host.evaluate(() => window.__game.state)).toBe('countdown');
    await host.locator('#btn-pause').click(); expect(await host.evaluate(() => window.__game.paused)).toBe(true);
    await host.locator('#pause-title').click();
    await host.locator('#btn-garage').click(); await expect(host.locator('#garage')).toBeVisible();
    await host.locator('#btn-garage-done').click();
    expect(errors).toEqual([]);
  } finally { await a.close(); await b.close(); }
});

test('single-player finish, garage selection and micro:bit settings remain usable', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.addInitScript(configureBrowser);
  await page.goto('/?mpTest=1&seed=123'); await loaded(page);
  await page.locator('#btn-garage').click();
  await page.evaluate(() => { window.__game.selectCharacter(window.__game.CHARACTERS.find(c => c.id === 'robot')); });
  expect(await page.evaluate(() => window.__game.sel.character)).toBe('robot');
  await page.locator('#btn-garage-done').click();
  await page.locator('#btn-settings').click(); await page.locator('#mb-sec-head').click();
  await expect(page.locator('#mb-body')).toBeVisible();
  await expect(page.locator('#mb-connect')).toBeVisible();
  await page.locator('#btn-settings-close').click();
  await page.locator('#btn-start').click(); await page.locator('#btn-go').click();
  await page.waitForFunction(() => window.__game.state === 'race');
  // Drive the real lap transition with physics, rather than calling a results-render helper.
  await page.evaluate(() => {
    const g = window.__game, p = g.player;
    p.prog = g.S.p.length * 2 - 1; p.lap = 2; p.lapMax = 2; p.lapStart = 0;
    p.prevIndex = 0; p.hint = 0; p.pos.copy(g.S.p[1]); p.speed = 0; p.vel.set(0, 0, 0); g.step(1);
  });
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#board-result')).toContainText('無名賽車手');
  expect(errors).toEqual([]);
});
