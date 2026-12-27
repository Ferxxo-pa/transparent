import { test, expect, type Browser, type Page } from '@playwright/test';

const BACKEND = 'http://127.0.0.1:54321';

async function resetBackend() {
  await fetch(`${BACKEND}/e2e/reset`, { method: 'POST' });
}

async function mintSun() {
  const res = await fetch(`${BACKEND}/e2e/mint-sun`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return res.json() as Promise<{ picc: string; cmac: string; counter: number }>;
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

async function openPlayer(browser: Browser, label: string, path: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = watchErrors(page);
  const join = path.includes('?') ? '&' : '?';
  await page.goto(`${path}${join}e2eUser=${encodeURIComponent(label)}`);
  const age = page.getByRole('button', { name: /18 or older/i });
  if (await age.isVisible().catch(() => false)) await age.click();
  return { context, page, errors };
}

async function createRoom(page: Page, modeLabel: string) {
  await page.getByRole('radio', { name: new RegExp(modeLabel, 'i') }).click();
  await page.getByRole('button', { name: '3', exact: true }).click();
  await page.getByRole('button', { name: /create room/i }).click();
  await expect(page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  const body = await page.locator('body').innerText();
  const match = body.match(/\b\d{3}\s*-?\s*\d{3}\b/);
  if (!match) throw new Error(`room code not found in: ${body}`);
  return match[0].replace(/\s+/g, '').replace(/^(\d{3})(\d{3})$/, '$1-$2');
}

async function joinAndReady(page: Page) {
  await page.getByRole('button', { name: /join/i }).click();
  const ready = page.getByRole('button', { name: /ready up/i });
  await expect(ready).toBeVisible({ timeout: 20_000 });
  await ready.click();
}

async function startGame(host: Page, players: Page[]) {
  const start = host.getByRole('button', { name: /send it/i });
  await expect(start).toBeEnabled({ timeout: 20_000 });
  await start.click();
  await expect(host).toHaveURL(/\/game/, { timeout: 20_000 });
  for (const player of players) {
    await expect(player).toHaveURL(/\/game/, { timeout: 20_000 });
  }
}

async function voteIfPossible(page: Page) {
  const btn = page.getByRole('button', { name: /^(transparent|real)$/i }).first();
  if (await btn.isVisible().catch(() => false) && await btn.isEnabled().catch(() => false)) {
    await btn.click();
  }
}

function cleanErrors(errors: string[]) {
  return errors.filter((e) => !/favicon|websocket|realtime|WebSocket|Function components cannot be given refs|coingecko|Failed to load resource/i.test(e));
}

async function closeAll(...sessions: { context: { close: () => Promise<void> } }[]) {
  for (const session of sessions) await session.context.close();
}

test.beforeEach(async () => {
  await resetBackend();
});

test('classic multiplayer free-play reaches game over', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'classic');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  for (let round = 0; round < 3; round++) {
    await expect(host.page.getByText(/in the hot seat/i)).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => {
      await voteIfPossible(p1.page);
      await voteIfPossible(p2.page);
      const voted = await host.page.getByRole('button', { name: /next round/i }).isEnabled().catch(() => false);
      const over = await host.page.getByText(/most transparent|ranked by honesty/i).first().isVisible().catch(() => false);
      return voted || over;
    }, { timeout: 15_000 }).toBeTruthy();
    const next = host.page.getByRole('button', { name: /next round/i });
    if (await next.isEnabled().catch(() => false)) await next.click();
    await host.page.waitForTimeout(800);
  }

  await expect(host.page.getByText(/most transparent|ranked by honesty/i).first()).toBeVisible({ timeout: 30_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('exposer multiplayer submits, votes, and finishes a round', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'exposer');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  for (const player of [p1.page, p2.page]) {
    const box = player.locator('textarea');
    if (await box.isVisible().catch(() => false)) {
      await box.fill(`wildest lie ${Math.random()}`);
      await player.getByRole('button', { name: /^submit$/i }).click();
    }
  }

  await expect.poll(async () => {
    const a = await p1.page.locator('button').filter({ hasText: /wildest lie/i }).count();
    const b = await p2.page.locator('button').filter({ hasText: /wildest lie/i }).count();
    return a + b;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  for (const player of [p1.page, p2.page]) {
    const option = player.locator('button').filter({ hasText: /wildest lie/i }).first();
    if (await option.isVisible().catch(() => false) && await option.isEnabled().catch(() => false)) {
      await option.click();
    }
  }

  await expect.poll(async () => {
    const a = await p1.page.getByRole('button', { name: /done answering/i }).isVisible().catch(() => false);
    const b = await p2.page.getByRole('button', { name: /done answering/i }).isVisible().catch(() => false);
    return a || b;
  }, { timeout: 15_000 }).toBeTruthy();
  if (await p1.page.getByRole('button', { name: /done answering/i }).isVisible().catch(() => false)) {
    await p1.page.getByRole('button', { name: /done answering/i }).click();
  } else {
    await p2.page.getByRole('button', { name: /done answering/i }).click();
  }
  await voteIfPossible(p1.page);
  await voteIfPossible(p2.page);
  await expect(host.page.locator('body')).toContainText(/wildest lie|hot seat|round/i);
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('storyteller multiplayer hides choice until reveal', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'storyteller');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  await expect.poll(async () => {
    const a = await p1.page.getByRole('button', { name: /truth/i }).isVisible().catch(() => false);
    const b = await p2.page.getByRole('button', { name: /truth/i }).isVisible().catch(() => false);
    return a || b;
  }, { timeout: 15_000 }).toBeTruthy();
  const chooser = (await p1.page.getByRole('button', { name: /truth/i }).isVisible()) ? p1.page : p2.page;
  const other = chooser === p1.page ? p2.page : p1.page;
  await chooser.getByRole('button', { name: /truth/i }).click();
  await expect(other.getByText(/you chose/i)).toHaveCount(0);
  await chooser.getByRole('button', { name: /done telling/i }).click();
  await other.getByRole('button', { name: /real/i }).click();
  const reveal = host.page.getByRole('button', { name: /reveal/i });
  await expect(reveal).toBeVisible({ timeout: 15_000 });
  await reveal.click();
  await expect(host.page.getByText(/it was the truth|they faked it/i)).toBeVisible({ timeout: 20_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('free-for-all starts with a shared round mode', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'free for all');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);
  await expect(host.page.getByText(/^(classic|exposer|storyteller)$/i)).toBeVisible({ timeout: 15_000 });
  const mode = (await host.page.getByText(/^(classic|exposer|storyteller)$/i).innerText()).toLowerCase();
  await expect(p1.page.getByText(new RegExp(`^${mode}$`, 'i'))).toBeVisible({ timeout: 15_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('NTAG424 tap claim strips the query and rejects replay', async ({ browser }) => {
  const tap = await mintSun();
  const claimer = await openPlayer(browser, 'carder', `/c?picc=${tap.picc}&cmac=${tap.cmac}`);
  await expect(claimer.page).toHaveURL(/\/c$/);
  await claimer.page.getByRole('button', { name: /claim card/i }).click();
  await expect(claimer.page.getByText(/added 100 credits|join a room|player card/i).first()).toBeVisible({ timeout: 15_000 });

  const replay = await openPlayer(browser, 'thief', `/c?picc=${tap.picc}&cmac=${tap.cmac}`);
  await replay.page.getByRole('button', { name: /claim card/i }).click();
  await expect(replay.page.getByText(/fresh link|could not|already|verified/i).first()).toBeVisible({ timeout: 15_000 });
  expect(cleanErrors(claimer.errors)).toEqual([]);
  await closeAll(claimer, replay);
});
