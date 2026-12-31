#!/usr/bin/env node
// Runs the real Deno settlement handler against Postgres and a simulated ledger.
import http from 'node:http';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { createNoopSigner, publicKey, signerIdentity } from '@metaplex-foundation/umi';
import { mplCore, transfer } from '@metaplex-foundation/mpl-core';
import { decodeCoreTransfer } from '../src/lib/coreEscrow.ts';
import { spawn } from 'node:child_process';
import pg from 'pg';

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/transparent';
let PORT = Number(process.env.ROUND9_MOCK_PORT ?? 0);
let SETTLE_PORT = Number(process.env.ROUND9_SETTLE_PORT ?? 0);
const SERVICE = 'round9-service-role';
const pool = new pg.Pool({ connectionString: DB_URL });

const ledger = new Map();
let confirmations = true;
let moveLedger = true;

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function parseEq(url) {
  const filters = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit') continue;
    const match = /^eq\.(.*)$/.exec(value);
    if (match) filters[key] = match[1];
    const inMatch = /^in\.\((.*)\)$/.exec(value);
    if (inMatch) filters[key] = inMatch[1].split(',');
  }
  return filters;
}

async function withServer(fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select public.mark_game_server()');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

async function rest(req, res, url) {
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
  if (rpc && req.method === 'POST') {
    const body = await readBody(req);
    const names = Object.keys(body);
    const sql = `select * from public.${rpc[1]}(${names.map((name, i) => `${name} => $${i + 1}`).join(', ')})`;
    const result = await withServer((client) => client.query(sql, names.map((name) => body[name])));
    const value = result.rows[0] ?? null;
    return json(res, 200, value);
  }
  const table = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1];
  if (!table) return json(res, 404, { message: 'not found' });
  const filters = parseEq(url);
  if (req.method === 'GET') {
    const clauses = [];
    const values = [];
    for (const [key, value] of Object.entries(filters)) {
      values.push(value);
      clauses.push(Array.isArray(value) ? `${key} = any($${values.length})` : `${key} = $${values.length}`);
    }
    const where = clauses.length ? ` where ${clauses.join(' and ')}` : '';
    const rows = (await withServer((client) => client.query(`select * from public.${table}${where}`, values))).rows;
    const single = String(req.headers.accept ?? '').includes('vnd.pgrst.object');
    if (single) {
      if (!rows[0]) return json(res, 406, { code: 'PGRST116', message: 'not found' });
      return json(res, 200, rows[0]);
    }
    return json(res, 200, rows);
  }
  if (req.method === 'PATCH') {
    const body = await readBody(req);
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(body)) {
      values.push(value);
      sets.push(`${key} = $${values.length}`);
    }
    const clauses = [];
    for (const [key, value] of Object.entries(filters)) {
      values.push(value);
      clauses.push(`${key} = $${values.length}`);
    }
    const where = clauses.length ? ` where ${clauses.join(' and ')}` : '';
    const rows = (await withServer((client) => client.query(`update public.${table} set ${sets.join(', ')}${where} returning *`, values))).rows;
    return json(res, 200, rows);
  }
  if (req.method === 'POST') {
    const body = await readBody(req);
    const row = Array.isArray(body) ? body[0] : body;
    const keys = Object.keys(row);
    const values = keys.map((key) => row[key]);
    const sql = `insert into public.${table} (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})
      on conflict (job) do update set last_success_at = excluded.last_success_at, last_error = excluded.last_error
      returning *`;
    const rows = (await withServer((client) => client.query(sql, values))).rows;
    return json(res, 201, rows);
  }
  return json(res, 405, { message: 'method not allowed' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
    if (url.pathname === '/functions/v1/powerup-escrow' && req.method === 'POST') {
      return json(res, 200, { ok: true, recovered: 0 });
    }
    if (url.pathname === '/functions/v1/powerup-chain' && req.method === 'POST') {
      const body = await readBody(req);
      if (!confirmations) return json(res, 409, { error: 'transfer not confirmed' });
      const card = (await pool.query('select mint_address, owner_wallet from public.powerup_cards where id = $1', [body.cardId])).rows[0];
      if (!card) return json(res, 409, { error: 'card missing' });
      if (!moveLedger) return json(res, 409, { error: 'destination already holds the asset but the transfer is not confirmed' });
      ledger.set(card.mint_address, body.recipient);
      const signature = `life-${body.cardId}-${body.recipient}`;
      await pool.query(
        `update public.powerup_draws set transfer_sig = $1, transfer_confirmed_at = now()
         where match_id = $2 and card_id = $3 and lease_owner = $4`,
        [signature, body.matchId, body.cardId, body.leaseOwner],
      );
      return json(res, 200, { ok: true, stubbed: false, signature });
    }
    if (url.pathname.startsWith('/rest/v1/')) return rest(req, res, url);
    return json(res, 404, { message: 'not found' });
  } catch (err) {
    return json(res, 500, { message: err instanceof Error ? err.message : 'mock failed' });
  }
});

async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  return typeof address === 'object' && address ? address.port : port;
}

async function freePort() {
  const probe = http.createServer();
  const port = await listen(probe, 0);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

PORT = await listen(server, PORT);

async function seed() {
  await withServer((client) => client.query(`delete from public.powerup_history where card_id = 'life-card'`));
  await pool.query(`delete from public.powerup_draws where card_id = 'life-card'`);
  await pool.query(`delete from public.powerup_plays where card_id = 'life-card'`);
  await pool.query(`delete from public.powerup_receipts where card_id = 'life-card'`);
  await pool.query(`delete from public.powerup_claims where card_id = 'life-card'`);
  await pool.query(`
    insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, games_played, tables_played, uses)
    values ('life-card', '9009', 'reverse', 'unclaimed', 'founder', false, 'minted', 'mint-life', '04DDDDDDDDDDDD', 0, 0, 0)
    on conflict (id) do update set owner_wallet = 'unclaimed', mint_address = 'mint-life', games_played = 0, tables_played = 0, uses = 0, first_finder = null
  `);
  ledger.set('mint-life', 'custody');
  await pool.query(`select public.begin_powerup_claim('04DDDDDDDDDDDD', 'lifealice')`);
  ledger.set('mint-life', 'lifealice');
  await pool.query(`select public.finish_powerup_claim((select id from public.powerup_claims where card_id = 'life-card' order by created_at desc limit 1), 'claim-sig')`);
  await withServer((client) => client.query(`
    insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, powerup_state, pot_raise)
    values ('d9111111-1111-1111-1111-111111111111', '919-919', 'life', 'lifealice', 'playing', 'e9111111-1111-1111-1111-111111111111', 0, 'answering', 'lifealice',
      '{"roster":["lifealice","lifemaya","liferio"],"hands":{"lifealice":[{"id":"life-card"}],"lifemaya":[],"liferio":[]},"plays":[],"archive":{}}',
      '{"bounty":0,"raises":0,"escrow":{},"status":"open"}')
    on conflict (id) do update set status = 'playing', match_id = 'e9111111-1111-1111-1111-111111111111',
      current_round = 0, game_phase = 'answering', powerup_state = excluded.powerup_state
  `));
  await pool.query(`delete from public.players where game_id = 'd9111111-1111-1111-1111-111111111111'`);
  await pool.query(`
    insert into public.players (game_id, wallet_address, display_name) values
      ('d9111111-1111-1111-1111-111111111111', 'lifealice', 'lifealice'),
      ('d9111111-1111-1111-1111-111111111111', 'lifemaya', 'lifemaya'),
      ('d9111111-1111-1111-1111-111111111111', 'liferio', 'liferio')
  `);
  await pool.query(`select public.register_play_intent('life-play', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifealice', 0)`);
  await pool.query(`select public.record_play_signature('life-play', 'deposit-sig')`);
  ledger.set('mint-life', 'escrow');
  await pool.query(`select public.accept_play('life-play', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifealice', 0, 'reverse', 'deposit-sig')`);
  await withServer((client) => client.query(`update public.games set status = 'gameover' where id = 'd9111111-1111-1111-1111-111111111111'`));
}

function startSettle() {
  return spawn('deno', ['run', '--allow-net', '--allow-env', '--allow-read', '--node-modules-dir=none', 'supabase/functions/powerup-settle/index.ts'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(SETTLE_PORT),
      SUPABASE_URL: `http://127.0.0.1:${PORT}`,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      SOLANA_NETWORK: 'devnet',
      POWERUP_CHAIN_ENABLED: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForSettle(child) {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    try {
      const res = await fetch(`http://127.0.0.1:${SETTLE_PORT}/`, { method: 'OPTIONS' });
      if (res.status) return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  child.kill();
  throw new Error('settlement handler did not start');
}

async function expireLease() {
  await pool.query(`update public.powerup_draws set lease_until = now() - interval '1 second' where card_id = 'life-card'`);
}

async function settle() {
  await expireLease();
  const res = await fetch(`http://127.0.0.1:${SETTLE_PORT}/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ gameId: 'd9111111-1111-1111-1111-111111111111' }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

let child;
try {
  const umi = createUmi('https://api.devnet.solana.com').use(mplCore());
  const custody = createNoopSigner(publicKey('11111111111111111111111111111112'));
  umi.use(signerIdentity(custody));
  const built = transfer(umi, {
    asset: { publicKey: publicKey('11111111111111111111111111111113'), owner: publicKey(String(custody.publicKey)) },
    newOwner: publicKey('11111111111111111111111111111114'),
    authority: custody,
    payer: custody,
  }).setBlockhash('11111111111111111111111111111111');
  const decoded = decodeCoreTransfer(Buffer.from(umi.transactions.serialize(built.build(umi))).toString('base64'));
  assert(decoded.authority === String(custody.publicKey), 'real claim builder left authority implicit');
  await seed();
  confirmations = true;
  moveLedger = true;
  SETTLE_PORT = SETTLE_PORT || await freePort();
  child = startSettle();
  await waitForSettle(child);

  confirmations = false;
  moveLedger = true;
  let result = await settle();
  let owner = (await pool.query(`select owner_wallet from public.powerup_cards where id = 'life-card'`)).rows[0].owner_wallet;
  assert(owner === 'lifealice', 'confirmations off still moved ownership');
  assert(result.status === 409, 'confirmations off should stay pending');

  confirmations = true;
  moveLedger = false;
  result = await settle();
  owner = (await pool.query(`select owner_wallet from public.powerup_cards where id = 'life-card'`)).rows[0].owner_wallet;
  assert(owner === 'lifealice', 'ledger-not-moved still changed ownership');
  assert(result.status === 409, 'ledger-not-moved should stay pending');

  moveLedger = true;
  result = await settle();
  owner = (await pool.query(`select owner_wallet from public.powerup_cards where id = 'life-card'`)).rows[0].owner_wallet;
  const recipient = (await pool.query(`select recipient from public.powerup_draws where card_id = 'life-card'`)).rows[0]?.recipient;
  assert(result.status === 200, `settlement failed: ${JSON.stringify(result.body)}`);
  assert(owner === recipient, 'database owner is not the drawn recipient');
  assert(ledger.get('mint-life') === recipient, 'chain owner is not the drawn recipient');

  await withServer((client) => client.query(`
    update public.games
      set powerup_state = jsonb_set(powerup_state, '{hands}', '{"lifealice":[],"lifemaya":[],"liferio":[]}'::jsonb)
        || jsonb_build_object('archive', '{}'::jsonb, 'circulated', false, 'settlement', 'pending')
    where id = 'd9111111-1111-1111-1111-111111111111'
  `));
  result = await settle();
  const state = (await pool.query(`select powerup_state from public.games where id = 'd9111111-1111-1111-1111-111111111111'`)).rows[0].powerup_state;
  assert((state.hands?.[recipient] ?? []).some((card) => card.id === 'life-card'), 'retry lost the recipient hand');
  assert((state.archive?.lifealice ?? []).some((card) => card.id === 'life-card'), 'retry lost the sender archive');

  const inventory = (await pool.query(`select id, serial, kind, owner_wallet, mint_address, chain_status from public.powerup_cards where owner_wallet = $1 and game_key = false`, [recipient])).rows
    .filter((row) => row.mint_address && (row.chain_status === 'minted' || row.chain_status === 'transferred'));
  assert(inventory.some((row) => row.id === 'life-card'), 'next hand inventory did not load the circulated card');
  const nextHand = inventory.map((row) => ({ id: row.id, serial: row.serial, kind: row.kind, ownerWallet: row.owner_wallet }));

  await withServer((client) => client.query(`
    update public.games set match_id = 'e9211111-1111-1111-1111-111111111111', status = 'playing', current_round = 0, game_phase = 'answering',
      current_hot_seat_player = $1,
      powerup_state = $2
    where id = 'd9111111-1111-1111-1111-111111111111'
  `, [recipient, JSON.stringify({ roster: ['lifealice', 'lifemaya', 'liferio'], hands: { [recipient]: nextHand }, plays: [] })]));
  await pool.query(`select public.register_play_intent('life-replay', 'd9111111-1111-1111-1111-111111111111', 'life-card', $1, 0)`, [recipient]);
  await pool.query(`select public.record_play_signature('life-replay', 'replay-sig')`);
  ledger.set('mint-life', 'escrow');
  await pool.query(`select public.accept_play('life-replay', 'd9111111-1111-1111-1111-111111111111', 'life-card', $1, 0, 'reverse', 'replay-sig')`, [recipient]);
  const plays = (await pool.query(`select count(*)::int as n from public.powerup_plays where card_id = 'life-card' and player_wallet = $1`, [recipient])).rows[0].n;
  assert(plays === 1, 'new owner did not replay the card');
  assert(ledger.get('mint-life') === 'escrow', 'replay deposit owner');

  child.kill();
  console.log('round9 lifecycle passed');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  try { child?.kill(); } catch { /* already stopped */ }
  server.close();
  await pool.end();
}
