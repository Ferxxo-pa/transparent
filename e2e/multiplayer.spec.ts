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
  const create = page.getByRole('button', { name: /create room/i });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  await expect(page.getByText(/room code/i)).toBeVisible({ timeout: 10_000 });
  const body = await page.locator('body').innerText();
  const match = body.match(/\b\d{3}\s*-?\s*\d{3}\b/);
  if (!match) throw new Error(`room code not found in: ${body}`);
  return match[0].replace(/\s+/g, '').replace(/^(\d{3})(\d{3})$/, '$1-$2');
}

async function joinAndReady(page: Page) {
  await page.getByRole('button', { name: /join/i }).click();
  await expect.poll(async () => {
    const ready = page.getByRole('button', { name: /^ready up/i }).first();
    if (await ready.isVisible().catch(() => false) && await ready.isEnabled().catch(() => false)) {
      await ready.click().catch(() => undefined);
    }
    const retry = page.getByRole('button', { name: /^retry$/i }).first();
    if (await retry.isVisible().catch(() => false) && await retry.isEnabled().catch(() => false)) {
      await retry.click().catch(() => undefined);
    }
    return page.getByText(/you\s*●\s*READY|✓ ready/i).first().isVisible().catch(() => false);
  }, { timeout: 20_000 }).toBeTruthy();
}

async function hostReady(page: Page) {
  const ready = page.getByRole('button', { name: /ready up/i });
  await expect.poll(async () => {
    if (await ready.isVisible().catch(() => false) && await ready.isEnabled().catch(() => false)) {
      await ready.click().catch(() => undefined);
    }
    return page.getByText(/you\s*●\s*READY/i).first().isVisible().catch(() => false);
  }, { timeout: 20_000 }).toBeTruthy();
}

async function clickIfVisible(page: Page, name: RegExp) {
  const btn = page.getByRole('button', { name }).first();
  if (await btn.isVisible().catch(() => false) && await btn.isEnabled().catch(() => false)) {
    try {
      await btn.click({ timeout: 8000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function finishAnswerAndGrill(pages: Page[]) {
  await expect.poll(async () => {
    for (const page of pages) {
      if (await page.getByRole('button', { name: /done answering|^done$/i }).first().isVisible().catch(() => false)) return true;
      if (await page.getByRole('button', { name: /vote now|end grilling|ready to vote/i }).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 40_000 }).toBeTruthy();
  await pages[0]!.waitForTimeout(450);
  await expect.poll(async () => {
    for (const page of pages) {
      if (await page.getByRole('button', { name: /vote now|end grilling|ready to vote/i }).first().isVisible().catch(() => false)) return true;
    }
    for (const page of pages) {
      if (await clickIfVisible(page, /done answering|^done$/i)) break;
    }
    return false;
  }, { timeout: 15_000 }).toBeTruthy();
  await pages[0]!.waitForTimeout(450);
  for (const page of pages) {
    if (await clickIfVisible(page, /vote now|end grilling|ready to vote/i)) break;
  }
}

async function readyLobby(host: Page, players: Page[]) {
  await expect(host).toHaveURL(/\/waiting/, { timeout: 20_000 });
  for (const page of players) {
    await expect(page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  }
  try {
    await expect.poll(async () => {
      for (const page of [host, ...players]) {
        const ready = page.getByRole('button', { name: /^ready up/i }).first();
        if (await ready.isVisible().catch(() => false) && await ready.isEnabled().catch(() => false)) {
          await ready.click().catch(() => undefined);
        }
        const retry = page.getByRole('button', { name: /^retry$/i }).first();
        if (await retry.isVisible().catch(() => false) && await retry.isEnabled().catch(() => false)) {
          await retry.click().catch(() => undefined);
        }
      }
      const go = host.getByRole('button', { name: /let's go/i });
      return (await go.isVisible().catch(() => false)) && (await go.isEnabled().catch(() => false));
    }, { timeout: 30_000 }).toBeTruthy();
  } catch (err) {
    const detail = await host.locator('body').innerText().catch(() => host.url());
    throw new Error(`lobby never reached Let's go: ${detail}\n${err instanceof Error ? err.message : err}`);
  }
}

async function startGame(host: Page, players: Page[]) {
  await expect(host).toHaveURL(/\/waiting/, { timeout: 20_000 });
  const games = await fetch(`${BACKEND}/rest/v1/games?select=id`).then((r) => r.json()) as Array<{ id: string }>;
  const seated = await fetch(`${BACKEND}/rest/v1/players?select=wallet_address,game_id`).then((r) => r.json()) as Array<{ wallet_address: string; game_id: string }>;
  const gameId = games[games.length - 1]?.id;
  for (const player of seated.filter((row) => row.game_id === gameId)) {
    const owned = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,owner_wallet,kind`).then((r) => r.json()) as Array<{ id: string; owner_wallet?: string; kind?: string }>;
    if (owned.some((row) => row.owner_wallet === player.wallet_address)) continue;
    for (const kind of ['reverse', 'double', 'crack']) {
      const custody = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,nfc_serial,owner_wallet,kind`).then((r) => r.json()) as Array<{ id: string; nfc_serial?: string; owner_wallet?: string; kind?: string }>;
      const card = custody.find((row) => row.kind === kind && row.owner_wallet === 'unclaimed' && row.nfc_serial);
      if (!card?.nfc_serial) continue;
      const sun = await mintSun();
      const reserved = await fetch(`${BACKEND}/functions/v1/card-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-anon-key' },
        body: JSON.stringify({ action: 'reserve', picc: sun.picc, cmac: sun.cmac, savedAt: Date.now() }),
      });
      const reservedBody = await reserved.json().catch(() => ({})) as { reservation?: string };
      const claimed = await fetch(`${BACKEND}/functions/v1/card-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-anon-key', 'x-privy-token': `e2e:${player.wallet_address}` },
        body: JSON.stringify({ wallet: player.wallet_address, nfc: card.nfc_serial, savedAt: Date.now(), reservation: reservedBody.reservation }),
      });
      if (!claimed.ok) throw new Error(`card-room claim failed for ${card.nfc_serial}`);
    }
  }
  await readyLobby(host, players);
  const start = host.getByRole('button', { name: /let's go/i });
  await expect(start).toBeEnabled({ timeout: 20_000 });
  await start.click();
  try {
    await expect(host).toHaveURL(/\/game/, { timeout: 20_000 });
  } catch {
    if (await start.isEnabled().catch(() => false)) await start.click();
    try {
      await expect(host).toHaveURL(/\/game/, { timeout: 20_000 });
    } catch {
      const alert = host.getByRole('alert');
      const detail = (await alert.isVisible().catch(() => false)) ? await alert.innerText() : host.url();
      throw new Error(`start game stayed off /game: ${detail}`);
    }
  }
  for (const player of players) {
    await expect(player).toHaveURL(/\/game/, { timeout: 20_000 });
  }
}

async function voteIfPossible(page: Page) {
  const btn = page.getByRole('button', { name: /^(transparent|truth)$/i }).first();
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
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  for (let round = 0; round < 3; round++) {
    await expect(host.page.getByText(/hot seat/i).first()).toBeVisible({ timeout: 15_000 });
    await finishAnswerAndGrill([host.page, p1.page, p2.page]);
    await expect(host.page.getByRole('button', { name: /^lock$|transparent/i }).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => {
      await voteIfPossible(host.page);
      await voteIfPossible(p1.page);
      await voteIfPossible(p2.page);
      const lock = host.page.getByRole('button', { name: /^next$|^lock$/i });
      const voted = await lock.isEnabled().catch(() => false);
      const text = await host.page.locator('body').innerText();
      return voted || /wins\.|done answering|done|vote now/i.test(text);
    }, { timeout: 30_000 }).toBeTruthy();
    const next = host.page.getByRole('button', { name: /^next$|^lock$/i });
    if (await next.isEnabled().catch(() => false)) await next.click({ timeout: 5000 }).catch(() => undefined);
    await host.page.waitForTimeout(800);
  }

  await expect(host.page.getByText(/wins\.|it's a tie\./i).first()).toBeVisible({ timeout: 30_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('exposer multiplayer submits, votes, and finishes a round', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'exposer');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  await expect(host.page.locator('textarea')).toHaveCount(0);
  for (const player of [host.page, p1.page, p2.page]) {
    const box = player.locator('textarea');
    if (await box.isVisible().catch(() => false)) {
      await box.fill(`wildest lie ${Math.random()}`);
      await player.getByRole('button', { name: /^send$/i }).click({ timeout: 4000 }).catch(() => undefined);
    }
  }

  await expect.poll(async () => {
    const a = await p1.page.locator('button').filter({ hasText: /wildest lie/i }).count();
    const b = await p2.page.locator('button').filter({ hasText: /wildest lie/i }).count();
    return a + b;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  for (const player of [host.page, p1.page, p2.page]) {
    const option = player.locator('button').filter({ hasText: /wildest lie/i }).first();
    if (await option.isVisible().catch(() => false) && await option.isEnabled().catch(() => false)) {
      await option.click();
    }
  }

  await expect.poll(async () => {
    for (const page of [host.page, p1.page, p2.page]) {
      if (await page.getByRole('button', { name: /done answering|^done$/i }).first().isVisible().catch(() => false)) return true;
      if (await page.getByRole('button', { name: /vote now|end grilling|ready to vote/i }).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 40_000 }).toBeTruthy();
  await finishAnswerAndGrill([host.page, p1.page, p2.page]);
  await voteIfPossible(host.page);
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
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  await expect.poll(async () => {
    const pages = [host.page, p1.page, p2.page];
    for (const page of pages) {
      if (await page.getByRole('button', { name: /^truth$/i }).isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 30_000 }).toBeTruthy();
  const pages = [host.page, p1.page, p2.page];
  let chooser = p1.page;
  for (const page of pages) {
    if (await page.getByRole('button', { name: /^truth$/i }).isVisible().catch(() => false)) chooser = page;
  }
  const others = pages.filter((page) => page !== chooser);
  await expect(chooser.getByRole('button', { name: /ready now/i })).toHaveCount(0);
  await chooser.getByRole('button', { name: /^truth$/i }).click();
  for (const other of others) await expect(other.getByText(/you chose/i)).toHaveCount(0);
  await chooser.getByRole('button', { name: /done answering|^done$/i }).click();
  await finishAnswerAndGrill(pages);
  for (const other of others) {
    const real = other.getByRole('button', { name: /^truth$/i });
    await expect(real).toBeVisible({ timeout: 15_000 });
    await real.click();
  }
  const reveal = host.page.getByRole('button', { name: /reveal|^lock$/i });
  await expect(reveal).toBeVisible({ timeout: 15_000 });
  await reveal.click();
  await expect(host.page.getByText(/truth!|bluff!/i)).toBeVisible({ timeout: 20_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('free-for-all starts with a shared round mode', async ({ browser }) => {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'free for all');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'alex', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'jordan', `/join/${digits}`);
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);
  await expect(host.page.getByText(/^(classic|exposer|storyteller|liar)$/i).first()).toBeVisible({ timeout: 15_000 });
  const mode = (await host.page.getByText(/^(classic|exposer|storyteller|liar)$/i).first().innerText()).toLowerCase();
  await expect(p1.page.getByText(new RegExp(`^${mode}$`, 'i')).first()).toBeVisible({ timeout: 15_000 });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('mobile layout keeps primary actions on screen and gates highlight', async ({ browser }) => {
  const create = await openPlayer(browser, 'host', '/create');
  await create.page.setViewportSize({ width: 390, height: 844 });
  await expect(create.page.getByRole('button', { name: /create room/i })).toBeVisible();
  await create.page.waitForTimeout(500);
  const createBox = await create.page.getByRole('button', { name: /create room/i }).boundingBox();
  expect(createBox && createBox.y + createBox.height).toBeLessThanOrEqual(844 - 12);
  expect(await create.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

  const code = await createRoom(create.page, 'classic');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'maya', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'devon', `/join/${digits}`);
  await hostReady(create.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(create.page, [p1.page, p2.page]);
  await create.page.setViewportSize({ width: 390, height: 844 });
  await expect(create.page.getByText(/room code/i)).toHaveCount(0);
  await create.page.waitForTimeout(400);
  const shellBox = await create.page.locator('.phase-shell').boundingBox();
  expect(shellBox?.height ?? 0).toBeGreaterThanOrEqual(840);
  const dockBox = await create.page.locator('.phase-dock').boundingBox();
  const dockBottom = dockBox ? dockBox.y + dockBox.height : 0;
  const viewportHeight = await create.page.evaluate(() => window.innerHeight);
  expect(dockBottom).toBeGreaterThanOrEqual(viewportHeight - 44);
  expect(dockBottom).toBeLessThanOrEqual(viewportHeight);
  await expect(create.page.locator('.hot-seat-row')).not.toContainText(/unknown/i, { timeout: 20_000 });
  await expect.poll(async () => {
    for (const page of [create.page, p1.page, p2.page]) {
      if (await clickIfVisible(page, /done answering|^done$/i)) return true;
    }
    return false;
  }, { timeout: 20_000 }).toBeTruthy();
  const end = create.page.getByRole('button', { name: /vote now/i });
  await expect(end).toBeVisible({ timeout: 10_000 });
  const endBox = await end.boundingBox();
  expect(endBox && endBox.y + endBox.height).toBeLessThanOrEqual(844 - 12);
  await closeAll(create, p1, p2);

  const host = await openPlayer(browser, 'host', '/create');
  const exposerCode = await createRoom(host.page, 'exposer');
  const exposerDigits = exposerCode.replace('-', '');
  const a = await openPlayer(browser, 'maya', `/join/${exposerDigits}`);
  const b = await openPlayer(browser, 'kai', `/join/${exposerDigits}`);
  await hostReady(host.page);
  await joinAndReady(a.page);
  await joinAndReady(b.page);
  await startGame(host.page, [a.page, b.page]);
  await expect(a.page.getByRole('button', { name: /boost|highlight/i })).toHaveCount(0);
  for (const player of [host.page, a.page, b.page]) {
    const box = player.locator('textarea');
    if (await box.isVisible().catch(() => false)) {
      await box.fill(`only this question ${Math.random()}`);
      await player.getByRole('button', { name: /^send$/i }).click();
    }
  }
  const voter = a.page;
  await expect(voter.getByRole('button', { name: /boost|highlight/i })).toHaveCount(0);
  const choice = voter.locator('button').filter({ hasText: /only this question/i }).first();
  await expect(choice).toBeVisible({ timeout: 15_000 });
  await choice.click();
  await expect(voter.getByRole('button', { name: /boost · \+1 vote · 10 tokens/i })).toBeVisible({ timeout: 10_000 });
  await closeAll(host, a, b);
});

test('liar mode hides the liar until reveal and scores the round', async ({ browser }) => {
  await resetBackend();
  const host = await openPlayer(browser, 'host', '/create');
  await host.page.setViewportSize({ width: 390, height: 844 });
  await expect(host.page.getByRole('radio', { name: /liar/i })).toBeVisible();
  await expect(host.page.getByRole('radio', { name: /classic/i })).toBeVisible();
  await expect(host.page.getByRole('radio', { name: /exposer/i })).toBeVisible();
  await expect(host.page.getByRole('radio', { name: /storyteller/i })).toBeVisible();
  await expect(host.page.getByRole('radio', { name: /free for all/i })).toBeVisible();
  await host.page.waitForTimeout(500);
  const createBox = await host.page.getByRole('button', { name: /create room/i }).boundingBox();
  expect(createBox && createBox.y + createBox.height).toBeLessThanOrEqual(844 - 12);
  expect(await host.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

  const code = await createRoom(host.page, 'liar');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'maya', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'devon', `/join/${digits}`);
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);

  const pages = [host.page, p1.page, p2.page];
  for (const page of pages) {
    await expect(page.getByRole('button', { name: /hold to reveal/i }).getByText(/^hold to reveal$/i)).toBeVisible({ timeout: 20_000 });
  }
  await expect.poll(async () => {
    let liars = 0;
    let truth = 0;
    for (const page of pages) {
      const glass = page.getByRole('button', { name: /hold to reveal/i });
      if (!(await glass.isVisible().catch(() => false))) continue;
      if (await glass.getByText(/^loading$/i).isVisible().catch(() => false)) return false;
      await glass.focus();
      await page.keyboard.down(' ');
      if (await page.getByText(/you lie\./i).isVisible().catch(() => false)) liars += 1;
      if (await page.getByText(/^truth\.$/i).isVisible().catch(() => false)) truth += 1;
      await page.keyboard.up(' ');
    }
    return liars === 1 && truth === 2;
  }, { timeout: 30_000 }).toBeTruthy();

  await host.page.screenshot({ path: '/opt/cursor/artifacts/liar-discuss-390.png' });
  const shellBox = await host.page.locator('.phase-shell').boundingBox();
  expect(shellBox?.height ?? 0).toBeGreaterThanOrEqual(840);
  const dockBox = await host.page.locator('.phase-dock').boundingBox();
  const dockBottom = dockBox ? dockBox.y + dockBox.height : 0;
  const viewportHeight = await host.page.evaluate(() => window.innerHeight);
  expect(dockBottom).toBeGreaterThanOrEqual(viewportHeight - 44);
  expect(dockBottom).toBeLessThanOrEqual(viewportHeight);

  await host.page.getByRole('button', { name: /vote now/i }).click();
  await expect(p1.page.getByText(/who lied/i)).toBeVisible({ timeout: 10_000 });
  await p1.page.screenshot({ path: '/opt/cursor/artifacts/liar-vote-390.png' });

  await expect.poll(async () => {
    if (await host.page.locator('.reveal-stage').isVisible().catch(() => false)) return true;
    for (const page of pages) {
      const choice = page.locator('.phase-body button.question-card').first();
      if (await choice.isVisible().catch(() => false) && await choice.isEnabled().catch(() => false)) {
        await choice.click().catch(() => undefined);
      }
    }
    return host.page.locator('.reveal-stage').isVisible().catch(() => false);
  }, { timeout: 20_000 }).toBeTruthy();
  const votes = await fetch(`${BACKEND}/rest/v1/liar_votes?select=voter_wallet,target_wallet`).then((r) => r.json()) as Array<{ voter_wallet?: string }>;
  expect(votes).toHaveLength(3);
  await expect(host.page.locator('.reveal-stage')).toBeVisible({ timeout: 10_000 });
  await host.page.waitForTimeout(200);
  const revealBox = await host.page.locator('.reveal-stage').boundingBox();
  await expect(host.page.getByText(/the liar was|caught\./i)).toBeVisible({ timeout: 10_000 });
  const revealBoxAfter = await host.page.locator('.reveal-stage').boundingBox();
  expect(Math.abs((revealBox?.height ?? 0) - (revealBoxAfter?.height ?? 0))).toBeLessThan(8);
  await expect(host.page.getByText(/caught them/i)).toBeVisible({ timeout: 10_000 });
  await expect(host.page.getByText(/caught!/i)).toHaveCount(0);
  await expect(host.page.locator('.standings-card')).not.toContainText('...');
  await host.page.screenshot({ path: '/opt/cursor/artifacts/liar-reveal-390.png' });
  expect(cleanErrors([...host.errors, ...p1.errors, ...p2.errors])).toEqual([]);
  await closeAll(host, p1, p2);
});

test('logo, under glass, crack the glass, and classic vote labels', async ({ browser }) => {
  const guestHome = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guestHome.goto('/');
  const guestAge = guestHome.getByRole('button', { name: /18 or older/i });
  if (await guestAge.isVisible().catch(() => false)) await guestAge.click();
  await expect(guestHome.getByRole('heading', { name: /tap your card to play/i })).toBeVisible();
  await guestHome.waitForTimeout(700);
  const heroBox = await guestHome.locator('.home-hero').boundingBox();
  expect(heroBox && Math.abs((heroBox.y + heroBox.height / 2) - 390)).toBeLessThanOrEqual(80);
  await guestHome.screenshot({ path: '/opt/cursor/artifacts/home-centered-login-390.png' });
  await guestHome.close();

  const home = await openPlayer(browser, 'host', '/');
  await home.page.setViewportSize({ width: 390, height: 844 });
  await expect(home.page.getByRole('heading', { name: /tap your card to play/i })).toBeVisible();
  await expect(home.page.getByRole('button', { name: /create game/i })).toHaveCount(0);
  await home.page.waitForTimeout(700);
  expect(await home.page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBeTruthy();

  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'classic');
  const digits = code.replace('-', '');
  const p1 = await openPlayer(browser, 'maya', `/join/${digits}`);
  const p2 = await openPlayer(browser, 'devon', `/join/${digits}`);
  await hostReady(host.page);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await startGame(host.page, [p1.page, p2.page]);
  await expect(host.page).toHaveURL(/\/game/);
  await expect.poll(async () => {
    for (const page of [host.page, p1.page, p2.page]) {
      if (await page.getByRole('button', { name: /done answering|^done$/i }).isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 20_000 }).toBeTruthy();
  for (const page of [host.page, p1.page, p2.page]) {
    if (await page.getByRole('button', { name: /done answering|^done$/i }).isVisible().catch(() => false)) {
      await page.getByRole('button', { name: /done answering|^done$/i }).click();
      break;
    }
  }
  await expect(host.page.getByRole('button', { name: /crack the glass/i })).toBeVisible({ timeout: 10_000 });
  await host.page.getByRole('button', { name: /crack the glass/i }).click();
  await expect(host.page.getByText(/go deeper\./i)).toBeVisible({ timeout: 5_000 });
  await expect(host.page.locator('.prompt-follow')).toBeVisible();
  await expect(host.page.getByText(/hot seat/i)).toHaveCount(1);
  await host.page.waitForTimeout(700);
  const classicCard = await host.page.locator('.spotlight-card').boundingBox();
  const classicDock = await host.page.getByRole('button', { name: /vote now/i }).boundingBox();
  const classicMeta = await host.page.locator('.top-bar-meta').boundingBox();
  expect(classicCard && classicDock && Math.abs(classicCard.x - classicDock.x)).toBeLessThanOrEqual(1);
  expect(classicCard && classicDock && Math.abs((classicCard.x + classicCard.width) - (classicDock.x + classicDock.width))).toBeLessThanOrEqual(1);
  expect(classicCard && Math.abs(classicCard.x - 24)).toBeLessThanOrEqual(1);
  expect(classicMeta && Math.abs((classicMeta.x + classicMeta.width / 2) - 195)).toBeLessThanOrEqual(4);
  await host.page.screenshot({ path: '/opt/cursor/artifacts/classic-godeeper-aligned-390.png' });
  await host.page.getByRole('button', { name: /vote now/i }).click();
  await expect(p1.page.getByText(/voted/i)).toHaveCount(1);
  await closeAll(host, p1, p2);

  const liarHost = await openPlayer(browser, 'host', '/create');
  const liarCode = await createRoom(liarHost.page, 'liar');
  const liarDigits = liarCode.replace('-', '');
  const a = await openPlayer(browser, 'maya', `/join/${liarDigits}`);
  const b = await openPlayer(browser, 'devon', `/join/${liarDigits}`);
  await hostReady(liarHost.page);
  await joinAndReady(a.page);
  await joinAndReady(b.page);
  await startGame(liarHost.page, [a.page, b.page]);
  const glassA = a.page.getByRole('button', { name: /hold to reveal/i });
  const glassB = b.page.getByRole('button', { name: /hold to reveal/i });
  await expect(glassA).toBeVisible({ timeout: 10_000 });
  await expect(glassA).toContainText(/hold to reveal/i, { timeout: 10_000 });
  await expect(a.page.locator('.spotlight-chip')).toHaveCount(0);
  const styleA = await a.page.locator('.spotlight-card').evaluate((el) => getComputedStyle(el).boxShadow + getComputedStyle(el).backgroundColor + getComputedStyle(el).borderColor);
  const styleB = await b.page.locator('.spotlight-card').evaluate((el) => getComputedStyle(el).boxShadow + getComputedStyle(el).backgroundColor + getComputedStyle(el).borderColor);
  expect(styleA).toBe(styleB);
  await glassA.focus();
  await a.page.keyboard.down(' ');
  await expect(a.page.getByText(/you lie\.|truth\./i)).toBeVisible();
  await expect(a.page.locator('.role-reveal')).toHaveCSS('outline-style', 'none');
  await liarHost.page.waitForTimeout(700);
  const voteBox = await liarHost.page.getByRole('button', { name: /vote now/i }).boundingBox();
  expect(voteBox && voteBox.y + voteBox.height).toBeLessThanOrEqual(844);
  const liarCard = await a.page.locator('.spotlight-card').boundingBox();
  const liarDock = await a.page.getByRole('button', { name: /crack the glass/i }).boundingBox();
  expect(liarCard && liarDock && Math.abs(liarCard.x - liarDock.x)).toBeLessThanOrEqual(1);
  expect(liarCard && Math.abs(liarCard.x - 24)).toBeLessThanOrEqual(1);
  await a.page.screenshot({ path: '/opt/cursor/artifacts/liar-hold-aligned-390.png' });
  await a.page.keyboard.up(' ');
  await liarHost.page.getByRole('button', { name: /vote now/i }).click();
  await expect.poll(async () => {
    if (await liarHost.page.locator('.reveal-stage').isVisible().catch(() => false)) return true;
    for (const page of [liarHost.page, a.page, b.page]) {
      const option = page.locator('.phase-body button.question-card').first();
      if (await option.isVisible().catch(() => false) && await option.isEnabled().catch(() => false)) {
        await option.click().catch(() => undefined);
      }
    }
    return liarHost.page.locator('.reveal-stage').isVisible().catch(() => false);
  }, { timeout: 20_000 }).toBeTruthy();
  await expect(liarHost.page.locator('.reveal-stage')).toBeVisible({ timeout: 10_000 });
  await expect(liarHost.page.getByText(/the liar was|caught\./i)).toBeVisible({ timeout: 10_000 });
  await expect(liarHost.page.getByText(/caught them/i)).toBeVisible({ timeout: 10_000 });
  await expect(liarHost.page.locator('.standings-card')).not.toContainText('...');
  await liarHost.page.screenshot({ path: '/opt/cursor/artifacts/liar-reveal-aligned-390.png' });
  await closeAll(liarHost, a, b, home);
});

test('NTAG424 tap claim strips the query and rejects replay', async ({ browser }) => {
  const tap = await mintSun();
  const claimer = await openPlayer(browser, 'carder', `/c?picc=${tap.picc}&cmac=${tap.cmac}`);
  await expect(claimer.page).toHaveURL(/\/c$/);
  await claimer.page.getByRole('button', { name: /play|claim card/i }).click();
  await expect(claimer.page.getByText(/100 credits|join room|player card/i).first()).toBeVisible({ timeout: 15_000 });

  const replay = await openPlayer(browser, 'thief', `/c?picc=${tap.picc}&cmac=${tap.cmac}`);
  await replay.page.getByRole('button', { name: /play|claim card/i }).click();
  await expect(replay.page.getByText(/fresh link|could not|already|verified/i).first()).toBeVisible({ timeout: 15_000 });
  expect(cleanErrors(claimer.errors)).toEqual([]);
  await closeAll(claimer, replay);
});

test('card tap opens a room and two more taps sit down', async ({ browser }) => {
  await resetBackend();
  const hostTap = await mintSun();
  const host = await openPlayer(browser, 'host', `/c?picc=${hostTap.picc}&cmac=${hostTap.cmac}`);
  await host.page.getByRole('button', { name: /^play$/i }).click();
  await expect(host.page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  await expect(host.page.getByText(/room code/i)).toBeVisible({ timeout: 15_000 });
  const body = await host.page.locator('body').innerText();
  const match = body.match(/\b\d{3}\s*-?\s*\d{3}\b/);
  if (!match) throw new Error(`room code not found in: ${body}`);

  const mayaTap = await mintSun();
  const maya = await openPlayer(browser, 'maya', `/c?picc=${mayaTap.picc}&cmac=${mayaTap.cmac}`);
  await maya.page.getByRole('button', { name: /^play$/i }).click();
  await expect(maya.page).toHaveURL(/\/waiting/, { timeout: 20_000 });

  const devonTap = await mintSun();
  const devon = await openPlayer(browser, 'devon', `/c?picc=${devonTap.picc}&cmac=${devonTap.cmac}`);
  await devon.page.getByRole('button', { name: /^play$/i }).click();
  await expect(devon.page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  await expect(host.page.getByText(/maya/i)).toBeVisible({ timeout: 10_000 });
  await expect(host.page.getByText(/devon/i)).toBeVisible({ timeout: 10_000 });
  await expect(host.page.getByText(/100/)).toHaveCount(0);
  expect(cleanErrors([...host.errors, ...maya.errors, ...devon.errors])).toEqual([]);
  await closeAll(host, maya, devon);
});

async function seatClassic(browser: Browser) {
  const host = await openPlayer(browser, 'host', '/create');
  const code = await createRoom(host.page, 'classic');
  const p1 = await openPlayer(browser, 'maya', `/join/${code.replace('-', '')}`);
  const p2 = await openPlayer(browser, 'devon', `/join/${code.replace('-', '')}`);
  await joinAndReady(p1.page);
  await joinAndReady(p2.page);
  await hostReady(host.page);
  await startGame(host.page, [p1.page, p2.page]);
  return { host, p1, p2, code };
}

async function playCard(page: Page, kind: RegExp, serial?: string) {
  await page.getByRole('button', { name: /cards/i }).click();
  await page.getByRole('button', { name: serial ? new RegExp(`#${serial}`) : kind }).click();
  await page.getByRole('button', { name: /play & pass/i }).click();
  await expect.poll(async () => {
    const state = await fetch(`${BACKEND}/e2e/state`).then((r) => r.json()) as { games: Array<{ status?: string; powerup_state?: { plays?: unknown[] } }> };
    return state.games.some((game) => game.status === 'playing' && (game.powerup_state?.plays ?? []).length > 0);
  }, { timeout: 20_000 }).toBeTruthy();
}

async function finishClassic(pages: Page[], host: Page) {
  for (let round = 0; round < 3; round++) {
    await finishAnswerAndGrill(pages);
    await expect.poll(async () => {
      for (const page of pages) await voteIfPossible(page);
      const lock = host.getByRole('button', { name: /^next$|^lock$/i });
      return lock.isEnabled().catch(() => false);
    }, { timeout: 20_000 }).toBeTruthy();
    const next = host.getByRole('button', { name: /^next$|^lock$/i });
    if (await next.isEnabled().catch(() => false)) await next.click({ timeout: 5000 }).catch(() => undefined);
    await host.waitForTimeout(700);
  }
}

test('simultaneous offers both land on the pot', async ({ browser }) => {
  const { host, p1, p2 } = await seatClassic(browser);
  const guests = [];
  for (const session of [host, p1, p2]) {
    if (await session.page.getByRole('button', { name: /offer 20/i }).isVisible().catch(() => false)) guests.push(session.page);
  }
  expect(guests.length).toBeGreaterThanOrEqual(2);
  await Promise.all(guests.slice(0, 2).map((page) => page.getByRole('button', { name: /offer 20/i }).click()));
  await expect.poll(async () => {
    const games = await fetch(`${BACKEND}/rest/v1/games?select=pot_raise`).then((r) => r.json()) as Array<{ pot_raise?: { bounty?: number } }>;
    return games[0]?.pot_raise?.bounty ?? 0;
  }, { timeout: 10_000 }).toBe(40);
  await closeAll(host, p1, p2);
});

test('several card transfers settle with real history', async ({ browser }) => {
  test.setTimeout(180_000);
  const { host, p1, p2 } = await seatClassic(browser);
  const pages = [host.page, p1.page, p2.page];
  let guest = p1.page;
  for (const page of pages) {
    if (await page.getByRole('button', { name: /cards/i }).isVisible().catch(() => false) && !(await page.getByRole('button', { name: /done answering|I answered/i }).isVisible().catch(() => false))) guest = page;
  }
  await playCard(guest, /Reverse/i);
  await finishAnswerAndGrill(pages);
  await expect.poll(async () => {
    for (const page of pages) await voteIfPossible(page);
    return host.page.getByRole('button', { name: /^next$|^lock$/i }).isEnabled().catch(() => false);
  }, { timeout: 20_000 }).toBeTruthy();
  await host.page.getByRole('button', { name: /^next$|^lock$/i }).click();
  await host.page.waitForTimeout(800);
  let second = p2.page;
  for (const page of pages) {
    if (await page.getByRole('button', { name: /cards/i }).isVisible().catch(() => false) && !(await page.getByRole('button', { name: /done answering|I answered/i }).isVisible().catch(() => false))) second = page;
  }
  await playCard(second, /Reverse|Double|Crack/i);
  for (let round = 0; round < 2; round++) {
    await finishAnswerAndGrill(pages);
    await expect.poll(async () => {
      for (const page of pages) await voteIfPossible(page);
      return host.page.getByRole('button', { name: /^next$|^lock$/i }).isEnabled().catch(() => false);
    }, { timeout: 20_000 }).toBeTruthy();
    const next = host.page.getByRole('button', { name: /^next$|^lock$/i });
    if (await next.isEnabled().catch(() => false)) await next.click({ timeout: 5000 }).catch(() => undefined);
    await host.page.waitForTimeout(700);
  }
  await expect(host.page.getByText(/cards passed/i)).toBeVisible({ timeout: 20_000 });
  const cards = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=games_played,tables_played,uses`).then((r) => r.json()) as Array<{ games_played?: number; tables_played?: number }>;
  expect(cards.some((c) => Number(c.games_played) >= 1 && Number(c.tables_played) >= 1)).toBeTruthy();
  await closeAll(host, p1, p2);
});

test('scheduled recovery finishes an abandoned match after every browser closes', async ({ browser }) => {
  const { host, p1, p2 } = await seatClassic(browser);
  const pages = [host.page, p1.page, p2.page];
  let guest = p1.page;
  await expect.poll(async () => {
    for (const page of pages) {
      if (await page.getByRole('button', { name: /cards/i }).isVisible().catch(() => false)) {
        guest = page;
        return true;
      }
    }
    return false;
  }, { timeout: 15_000 }).toBeTruthy();
  await playCard(guest, /Reverse/i);
  const games = await fetch(`${BACKEND}/rest/v1/games?select=id`).then((r) => r.json()) as Array<{ id: string }>;
  await fetch(`${BACKEND}/e2e/abandon-host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: games[games.length - 1]?.id }) });
  await host.context.close();
  await p1.context.close();
  await p2.context.close();
  await expect.poll(async () => {
    const rows = await fetch(`${BACKEND}/rest/v1/games?select=status,powerup_state`).then((r) => r.json()) as Array<{ status: string; powerup_state?: { circulated?: boolean } }>;
    return rows[0]?.status === 'gameover' && Boolean(rows[0]?.powerup_state?.circulated);
  }, { timeout: 20_000 }).toBeTruthy();
  const settled = await fetch(`${BACKEND}/rest/v1/games?select=id,match_id,powerup_state`).then((r) => r.json()) as Array<{ id: string; match_id?: string; powerup_state?: { plays?: Array<{ cardId: string; playerWallet: string }>; draws?: Array<{ cardId: string; from: string; to: string }> } }>;
  const match = settled[0];
  const play = match?.powerup_state?.plays?.[0];
  const draw = match?.powerup_state?.draws?.find((row) => row.cardId === play?.cardId);
  const history = await fetch(`${BACKEND}/rest/v1/powerup_history?select=card_id,match_id,from_wallet,to_wallet,event`).then((r) => r.json()) as Array<{ card_id?: string; match_id?: string; from_wallet?: string; to_wallet?: string; event?: string }>;
  const rows = history.filter((row) => row.card_id === play?.cardId && row.match_id === match?.match_id && row.event === 'transfer');
  expect(rows).toHaveLength(1);
  expect(rows[0]?.from_wallet).toBe(play?.playerWallet);
  expect(rows[0]?.to_wallet).toBe(draw?.to);
});

test('rematch keeps the room, players, and circulated owners', async ({ browser }) => {
  test.setTimeout(180_000);
  await resetBackend();
  const { host, p1, p2, code } = await seatClassic(browser);
  const pages = [host.page, p1.page, p2.page];
  let guest = p1.page;
  for (const page of pages) {
    if (!(await page.getByRole('button', { name: /done answering|I answered/i }).isVisible().catch(() => false))) guest = page;
  }
  await playCard(guest, /Reverse/i);
  await finishClassic(pages, host.page);
  await expect(host.page.getByRole('button', { name: /play again/i }).first()).toBeVisible({ timeout: 30_000 });
  const before = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,owner_wallet,games_played`).then((r) => r.json()) as Array<{ id: string; owner_wallet: string; games_played: number }>;
  const moved = before.find((c) => Number(c.games_played) >= 1);
  expect(moved).toBeTruthy();
  await host.page.getByRole('button', { name: /play again/i }).first().click();
  await expect(host.page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  await expect(p1.page).toHaveURL(/\/waiting/, { timeout: 20_000 });
  await expect(host.page.getByText(code.replace('-', ' '))).toBeVisible();
  await expect(host.page.getByText(/0\/3 ready|ready/i).first()).toBeVisible();
  await expect(host.page.locator('text=squad')).toBeVisible();
  await readyLobby(host.page, [p1.page, p2.page]);
  await startGame(host.page, [p1.page, p2.page]);
  const after = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,owner_wallet`).then((r) => r.json()) as Array<{ id: string; owner_wallet: string }>;
  expect(after.find((c) => c.id === moved!.id)?.owner_wallet).toBe(moved!.owner_wallet);
  await closeAll(host, p1, p2);
});

test('one reverse asset moves through three games and three owners', async ({ browser }) => {
  test.setTimeout(240_000);
  await resetBackend();
  const { host, p1, p2 } = await seatClassic(browser);
  const pages = [host.page, p1.page, p2.page];
  const owners: string[] = [];
  let cardId = '';
  const sessions = [host, p1, p2];
  for (let game = 0; game < 3; game++) {
    const before = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,serial,owner_wallet,kind,games_played`).then((r) => r.json()) as Array<{ id: string; serial: string; owner_wallet: string; kind: string; games_played: number }>;
    const reverse = cardId ? before.find((c) => c.id === cardId) : before.find((c) => c.kind === 'reverse' && c.owner_wallet && c.owner_wallet !== 'unclaimed');
    if (!reverse) throw new Error('reverse asset missing');
    cardId = cardId || reverse.id;
    const serial = String((reverse as { serial?: string }).serial ?? '');
    let ownerPage: Page | null = null;
    await expect.poll(async () => {
      for (const page of pages) {
        if (await page.getByRole('button', { name: /cards/i }).isVisible().catch(() => false)) return true;
      }
      return false;
    }, { timeout: 15_000 }).toBeTruthy();
    for (const page of pages) {
      const cards = page.getByRole('button', { name: /cards/i });
      if (!(await cards.isVisible().catch(() => false))) continue;
      await cards.click();
      const tracked = page.getByRole('button', { name: new RegExp(`#${serial}`) });
      const hasTracked = await tracked.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false);
      if (hasTracked) ownerPage = page;
      else await page.locator('.card-sheet-scrim').click({ force: true }).catch(() => undefined);
    }
    if (!ownerPage) {
      await host.page.waitForTimeout(1000);
      for (const page of pages) {
        const cards = page.getByRole('button', { name: /cards/i });
        if (!(await cards.isVisible().catch(() => false))) continue;
        await cards.click();
        const tracked = page.getByRole('button', { name: new RegExp(`#${serial}`) });
        if (await tracked.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false)) ownerPage = page;
        else await page.locator('.card-sheet-scrim').click({ force: true }).catch(() => undefined);
      }
    }
    if (!ownerPage) throw new Error(`reverse #${serial} is not in a playable hand`);
    const played = before.find((c) => c.serial === serial && c.kind === 'reverse' && c.owner_wallet !== 'unclaimed');
    if (played) cardId = played.id;
    void sessions;
    await ownerPage.getByRole('button', { name: new RegExp(`#${serial}`) }).click();
    await ownerPage.getByRole('button', { name: /play & pass/i }).click();
    await expect.poll(async () => {
      const state = await fetch(`${BACKEND}/e2e/state`).then((r) => r.json()) as { games: Array<{ status?: string; powerup_state?: { plays?: Array<{ cardId?: string }> } }> };
      return state.games.some((game) => game.status === 'playing' && (game.powerup_state?.plays ?? []).some((play) => play.cardId === cardId));
    }, { timeout: 20_000 }).toBeTruthy();
    if (game === 1) {
      const games = await fetch(`${BACKEND}/rest/v1/games?select=id`).then((r) => r.json()) as Array<{ id: string }>;
      await fetch(`${BACKEND}/e2e/abandon-host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: games[0]?.id }) });
      await fetch(`${BACKEND}/functions/v1/powerup-settle`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-anon-key' }, body: '{}' });
    } else {
      await finishClassic(pages, host.page);
    }
    await expect.poll(async () => {
      const after = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,owner_wallet,games_played`).then((r) => r.json()) as Array<{ id: string; owner_wallet: string; games_played: number }>;
      const moved = after.find((c) => c.id === cardId);
      return Boolean(moved?.owner_wallet && moved.owner_wallet !== reverse.owner_wallet && moved.games_played === game + 1);
    }, { timeout: 20_000 }).toBeTruthy();
    const after = await fetch(`${BACKEND}/rest/v1/powerup_cards?select=id,owner_wallet,games_played,tables_played`).then((r) => r.json()) as Array<{ id: string; owner_wallet: string; games_played: number; tables_played: number }>;
    const moved = after.find((c) => c.id === cardId);
    expect(moved?.owner_wallet).toBeTruthy();
    expect(moved?.owner_wallet).not.toBe(reverse.owner_wallet);
    owners.push(moved!.owner_wallet);
    expect(moved!.games_played).toBe(game + 1);
    if (game < 2) {
      await expect(host.page.getByRole('button', { name: /play again/i }).first()).toBeVisible({ timeout: 20_000 });
      await host.page.getByRole('button', { name: /play again/i }).first().click();
      await readyLobby(host.page, [p1.page, p2.page]);
      await startGame(host.page, [p1.page, p2.page]);
    }
  }
  const draws = await fetch(`${BACKEND}/rest/v1/powerup_draws?select=card_id,recipient,transfer_status`).then((r) => r.json()) as Array<{ card_id?: string; recipient?: string; transfer_status?: string }>;
  const cardDraws = draws.filter((row) => row.card_id === cardId && row.transfer_status === 'transferred');
  expect(cardDraws).toHaveLength(3);
  expect(cardDraws.map((row) => row.recipient)).toEqual(owners);
  const history = await fetch(`${BACKEND}/rest/v1/powerup_history?select=from_wallet,to_wallet,card_id,event`).then((r) => r.json()) as Array<{ from_wallet?: string; to_wallet?: string; card_id?: string; event?: string }>;
  expect(history.filter((row) => row.card_id === cardId && row.event === 'transfer')).toHaveLength(3);
  await closeAll(host, p1, p2);
});
