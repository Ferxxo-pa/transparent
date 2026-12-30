#!/usr/bin/env node
// Real escrow, chain, and settle handlers against Postgres.
// Only Solana RPC transport and Privy identity are simulated.

import http from 'node:http';
import { WebSocketServer } from 'ws';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { publicKey } from '@metaplex-foundation/umi';
import { base58 } from '@metaplex-foundation/umi/serializers';
import bs58 from 'bs58';
import { decodeCoreTransfer } from '../src/lib/coreEscrow.ts';

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/transparent';
let REST_PORT = Number(process.env.ROUND12_REST_PORT ?? 0);
let RPC_PORT = Number(process.env.ROUND12_RPC_PORT ?? 0);
let CHAIN_PORT = 0;
let ESCROW_PORT = 0;
let SETTLE_PORT = 0;
const SERVICE = 'round12-service-role';
const pool = new pg.Pool({ connectionString: DB_URL });

const payer = Keypair.generate();
const collection = Keypair.generate().publicKey.toBase58();
const assets = new Map();
const txs = new Map();
let blockHeight = 1000;
let blockhashNonce = 1;
let dropNextBroadcast = false;
let rpcOutage = false;
let confirmDelayMs = 0;
const signaturesByMint = new Map();

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

function parseFilters(url) {
  const filters = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (['select', 'order', 'limit'].includes(key)) continue;
    const eq = /^eq\.(.*)$/.exec(value);
    if (eq) filters.push({ key, op: 'eq', value: eq[1] });
    const neq = /^neq\.(.*)$/.exec(value);
    if (neq) filters.push({ key, op: 'neq', value: neq[1] });
    const inn = /^in\.\((.*)\)$/.exec(value);
    if (inn) filters.push({ key, op: 'in', value: inn[1].split(',') });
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

function whereSql(filters, values) {
  const clauses = [];
  for (const filter of filters) {
    values.push(filter.op === 'in' ? filter.value : filter.value);
    if (filter.op === 'in') clauses.push(`${filter.key} = any($${values.length})`);
    else if (filter.op === 'neq') clauses.push(`${filter.key} is distinct from $${values.length}`);
    else clauses.push(`${filter.key} = $${values.length}`);
  }
  return clauses.length ? ` where ${clauses.join(' and ')}` : '';
}

async function rest(req, res, url) {
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
  if (rpc && req.method === 'POST') {
    const body = await readBody(req);
    const names = Object.keys(body);
    const sql = `select * from public.${rpc[1]}(${names.map((name, i) => `${name} => $${i + 1}`).join(', ')})`;
    const result = await withServer((client) => client.query(sql, names.map((name) => body[name])));
    const row = result.rows[0] ?? null;
    if (row && Object.keys(row).length === 1) return json(res, 200, Object.values(row)[0] ?? null);
    return json(res, 200, row);
  }
  const table = url.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1];
  if (!table) return json(res, 404, { message: 'not found' });
  const filters = parseFilters(url);
  if (req.method === 'GET') {
    const values = [];
    const rows = (await withServer((client) => client.query(`select * from public.${table}${whereSql(filters, values)}`, values))).rows;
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
    const rows = (await withServer((client) => client.query(`update public.${table} set ${sets.join(', ')}${whereSql(filters, values)} returning *`, values))).rows;
    return json(res, 200, rows);
  }
  if (req.method === 'POST') {
    const body = await readBody(req);
    const row = Array.isArray(body) ? body[0] : body;
    const keys = Object.keys(row);
    const values = keys.map((key) => row[key]);
    const conflict = table === 'privy_wallets'
      ? 'on conflict (user_id, wallet) do nothing'
      : table === 'scheduler_runs'
        ? 'on conflict (job) do update set last_success_at = excluded.last_success_at, last_error = excluded.last_error'
        : '';
    const sql = `insert into public.${table} (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})
      ${conflict}
      returning *`;
    const rows = (await withServer((client) => client.query(sql, values))).rows;
    return json(res, 201, rows);
  }
  return json(res, 405, { message: 'method not allowed' });
}

function serializeAsset(owner) {
  const name = Buffer.from('Power-up');
  const uri = Buffer.from('https://transparent-five.vercel.app/');
  const out = Buffer.alloc(1 + 32 + 1 + 4 + name.length + 4 + uri.length + 1);
  let offset = 0;
  out[offset++] = 1;
  Buffer.from(bs58.decode(owner)).copy(out, offset);
  offset += 32;
  out[offset++] = 0;
  out.writeUInt32LE(name.length, offset);
  offset += 4;
  name.copy(out, offset);
  offset += name.length;
  out.writeUInt32LE(uri.length, offset);
  offset += 4;
  uri.copy(out, offset);
  offset += uri.length;
  out[offset] = 0;
  return out;
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function accountInfo(mint) {
  const owner = assets.get(mint);
  if (!owner) return { context: { slot: blockHeight }, value: null };
  const data = Buffer.from(serializeAsset(owner)).toString('base64');
  return {
    context: { slot: blockHeight },
    value: {
      data: [data, 'base64'],
      executable: false,
      lamports: 1_000_000,
      owner: 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d',
      rentEpoch: 0,
      space: Buffer.from(serializeAsset(owner)).length,
    },
  };
}

function txRpc(signature) {
  const stored = txs.get(signature);
  if (!stored) return null;
  const tx = VersionedTransaction.deserialize(stored.bytes);
  const keys = tx.message.staticAccountKeys.map((key) => key.toBase58());
  return {
    slot: stored.slot,
    blockTime: stored.blockTime,
    meta: {
      err: null,
      fee: 5000,
      preBalances: keys.map(() => 1_000_000),
      postBalances: keys.map(() => 1_000_000),
      logMessages: [],
      innerInstructions: [],
      preTokenBalances: [],
      postTokenBalances: [],
    },
    transaction: {
      signatures: tx.signatures.map((sig) => base58.deserialize(sig)[0] ? undefined : undefined) && tx.signatures.map((sig) => {
        const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
        let num = 0n;
        for (const byte of sig) num = (num << 8n) + BigInt(byte);
        let out = '';
        while (num > 0n) {
          out = alphabet[Number(num % 58n)] + out;
          num /= 58n;
        }
        for (const byte of sig) {
          if (byte === 0) out = `1${out}`;
          else break;
        }
        return bs58.encode(sig);
      }),
      message: {
        accountKeys: keys,
        header: {
          numRequiredSignatures: tx.message.header.numRequiredSignatures,
          numReadonlySignedAccounts: tx.message.header.numReadonlySignedAccounts,
          numReadonlyUnsignedAccounts: tx.message.header.numReadonlyUnsignedAccounts,
        },
        instructions: tx.message.compiledInstructions.map((ix) => ({
          programIdIndex: ix.programIdIndex,
          accounts: [...ix.accountKeyIndexes],
          data: (() => {
            const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
            let num = 0n;
            for (const byte of ix.data) num = (num << 8n) + BigInt(byte);
            let out = '';
            while (num > 0n) {
              out = alphabet[Number(num % 58n)] + out;
              num /= 58n;
            }
            for (const byte of ix.data) {
              if (byte === 0) out = `1${out}`;
              else break;
            }
            return bs58.encode(ix.data);
          })(),
        })),
        recentBlockhash: tx.message.recentBlockhash,
      },
    },
  };
}

async function handleRpc(req, res) {
  const body = await readBody(req);
  const { id, method, params } = body;
  if (method === 'getLatestBlockhash' || method === 'getRecentBlockhash') {
    const raw = Buffer.alloc(32, 1);
    raw.writeUInt32LE(blockhashNonce++, 0);
    return json(res, 200, rpcResult(id, {
      context: { slot: blockHeight },
      value: { blockhash: bs58.encode(raw), lastValidBlockHeight: blockHeight + 150, feeCalculator: { lamportsPerSignature: 5000 } },
    }));
  }
  if (method === 'getBlockHeight' || method === 'getSlot') return json(res, 200, rpcResult(id, blockHeight));
  if (method === 'getAccountInfo') return json(res, 200, rpcResult(id, accountInfo(params[0])));
  if (method === 'getMultipleAccounts') {
    return json(res, 200, rpcResult(id, { context: { slot: blockHeight }, value: (params[0] ?? []).map((mint) => accountInfo(mint).value) }));
  }
  if (method === 'getSignatureStatuses') {
    if (rpcOutage) return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32000, message: 'rpc unavailable' } });
    const statuses = (params[0] ?? []).map((signature) => {
      const stored = txs.get(signature);
      if (!stored) return null;
      if (stored.confirmAt && Date.now() < stored.confirmAt) {
        return { slot: blockHeight, confirmations: 0, err: null, confirmationStatus: 'processed' };
      }
      return { slot: blockHeight, confirmations: 1, err: null, confirmationStatus: 'confirmed' };
    });
    return json(res, 200, rpcResult(id, { context: { slot: blockHeight }, value: statuses }));
  }
  if (method === 'getTransaction') return json(res, 200, rpcResult(id, txRpc(params[0])));
  if (method === 'getSignaturesForAddress') {
    const mint = params[0];
    const rows = (signaturesByMint.get(mint) ?? []).map((signature) => ({ signature, err: null, blockTime: txs.get(signature)?.blockTime ?? Math.floor(Date.now() / 1000) }));
    return json(res, 200, rpcResult(id, rows));
  }
  if (method === 'sendTransaction') {
    if (dropNextBroadcast) {
      dropNextBroadcast = false;
      return json(res, 200, { jsonrpc: '2.0', id, error: { code: -32000, message: 'broadcast interrupted' } });
    }
    const bytes = Buffer.from(params[0], 'base64');
    const decoded = decodeCoreTransfer(bytes.toString('base64'));
    const tx = VersionedTransaction.deserialize(bytes);
      const signature = bs58.encode(tx.signatures[0]);
    assets.set(decoded.asset, decoded.newOwner);
    txs.set(signature, { bytes, slot: ++blockHeight, blockTime: Math.floor(Date.now() / 1000), confirmAt: confirmDelayMs ? Date.now() + confirmDelayMs : 0 });
    signaturesByMint.set(decoded.asset, [signature, ...(signaturesByMint.get(decoded.asset) ?? [])]);
    return json(res, 200, rpcResult(id, signature));
  }
  if (method === 'getFeeForMessage') return json(res, 200, rpcResult(id, { context: { slot: blockHeight }, value: 5000 }));
  if (method === 'getHealth') return json(res, 200, rpcResult(id, 'ok'));
  if (method === 'simulateTransaction') {
    return json(res, 200, rpcResult(id, { context: { slot: blockHeight }, value: { err: null, logs: [], accounts: null, unitsConsumed: 0 } }));
  }
  if (method === 'getRecentPrioritizationFees') return json(res, 200, rpcResult(id, []));
  return json(res, 200, rpcResult(id, null));
}

const restServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${REST_PORT}`);
    if (url.pathname === '/functions/v1/powerup-chain' && req.method === 'POST') {
      const body = await readBody(req);
      const chain = await fetch(`http://127.0.0.1:${CHAIN_PORT}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` },
        body: JSON.stringify(body),
      });
      return json(res, chain.status, await chain.json().catch(() => ({})));
    }
    if (url.pathname === '/functions/v1/powerup-escrow' && req.method === 'POST') {
      const body = await readBody(req);
      const escrow = await fetch(`http://127.0.0.1:${ESCROW_PORT}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: req.headers.authorization ?? `Bearer ${SERVICE}` },
        body: JSON.stringify(body),
      });
      return json(res, escrow.status, await escrow.json().catch(() => ({})));
    }
    if (url.pathname.startsWith('/rest/v1/')) return await rest(req, res, url);
    return json(res, 404, { message: 'not found' });
  } catch (err) {
    return json(res, 500, { message: err instanceof Error ? err.message : 'mock failed' });
  }
});

const rpcServer = http.createServer((req, res) => {
  handleRpc(req, res).catch((err) => json(res, 500, { error: err instanceof Error ? err.message : 'rpc failed' }));
});
let wsServer;
function attachWs(port) {
  // web3.js shifts an explicit RPC port by +1 for the websocket endpoint.
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({ port, host: '127.0.0.1' });
    server.once('listening', () => {
      wsServer = server;
      resolve(server);
    });
    server.once('error', reject);
  }).then((server) => {
  server.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.method === 'signatureSubscribe') {
        socket.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: 1 }));
        socket.send(JSON.stringify({
          jsonrpc: '2.0',
          method: 'signatureNotification',
          params: { subscription: 1, result: { context: { slot: blockHeight }, value: { err: null } } },
        }));
        return;
      }
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: 1 }));
    });
  });
  });
}

async function bindRpc() {
  for (let attempt = 0; attempt < 20; attempt++) {
    RPC_PORT = await listen(rpcServer, 0);
    try {
      await attachWs(RPC_PORT + 1);
      return;
    } catch (err) {
      if (err?.code !== 'EADDRINUSE') throw err;
      await new Promise((resolve) => rpcServer.close(resolve));
    }
  }
  throw new Error('could not bind the RPC websocket port');
}

function startFn(file, port) {
  return spawn('deno', ['run', '--allow-net', '--allow-env', '--allow-read', '--node-modules-dir=none', file], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(port),
      SUPABASE_URL: `http://127.0.0.1:${REST_PORT}`,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      SOLANA_NETWORK: 'devnet',
      SOLANA_RPC: `http://127.0.0.1:${RPC_PORT}`,
      POWERUP_CHAIN_ENABLED: 'true',
      POWERUP_COLLECTION: collection,
      SOLANA_DEVNET_PAYER_SECRET: JSON.stringify([...payer.secretKey]),
      SOLANA_SPONSOR_PUBKEY: payer.publicKey.toBase58(),
      FOUNDER_CUSTODY: payer.publicKey.toBase58(),
      POWERUP_LOCAL_FIXTURE: 'true',
      ALLOWED_ORIGINS: 'http://127.0.0.1',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  return typeof address === 'object' && address ? address.port : port;
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server, 0);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitPort(port) {
  const started = Date.now();
  while (Date.now() - started < 20000) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { method: 'OPTIONS' });
      if (res.status) return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`handler on ${port} did not start`);
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function escrow(wallet, payload) {
  const res = await fetch(`http://127.0.0.1:${ESCROW_PORT}/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer anon',
      'x-privy-token': `e2e:${wallet}`,
    },
    body: JSON.stringify({ wallet, ...payload }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function chain(payload) {
  const res = await fetch(`http://127.0.0.1:${CHAIN_PORT}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function settle(gameId) {
  await pool.query(`update public.powerup_draws set lease_until = now() - interval '1 second' where game_id = $1`, [gameId]);
  const res = await fetch(`http://127.0.0.1:${SETTLE_PORT}/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ gameId }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function signPrepared(prepared, player) {
  const tx = VersionedTransaction.deserialize(Buffer.from(prepared, 'base64'));
  tx.sign([player]);
  return Buffer.from(tx.serialize()).toString('base64');
}

const gameId = 'd1211111-1111-1111-1111-111111111112';
const matchIds = [
  'e1211111-1111-1111-1111-111111111112',
  'e1311111-1111-1111-1111-111111111112',
  'e1411111-1111-1111-1111-111111111112',
  'e1511111-1111-1111-1111-111111111112',
  'e1611111-1111-1111-1111-111111111112',
];
const alice = Keypair.generate();
const bob = Keypair.generate();
const carol = Keypair.generate();
const mint = Keypair.generate().publicKey.toBase58();
const wallets = {
  [alice.publicKey.toBase58()]: alice,
  [bob.publicKey.toBase58()]: bob,
  [carol.publicKey.toBase58()]: carol,
};

async function seed() {
  await pool.query(`delete from public.powerup_history where card_id = 'r12-life'`);
  await pool.query(`delete from public.powerup_draws where card_id = 'r12-life'`);
  await pool.query(`delete from public.powerup_plays where card_id = 'r12-life'`);
  await pool.query(`delete from public.powerup_receipts where card_id = 'r12-life'`);
  await pool.query(`delete from public.powerup_claims where card_id = 'r12-life'`);
  await pool.query(`delete from public.players where game_id = $1`, [gameId]);
  await pool.query(`delete from public.games where id = $1 or room_code = '932-932'`, [gameId]);
  await pool.query(`
    insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, games_played, tables_played, uses)
    values ('r12-life', '9122', 'reverse', 'unclaimed', 'founder', false, 'minted', $1, '04ABCABCABCABD', 0, 0, 0)
    on conflict (id) do update set owner_wallet = 'unclaimed', mint_address = excluded.mint_address, games_played = 0, tables_played = 0, uses = 0, first_finder = null
  `, [mint]);
  assets.set(mint, payer.publicKey.toBase58());
}

async function claimTo(wallet) {
  await pool.query(`select public.begin_powerup_claim('04ABCABCABCABD', $1)`, [wallet]);
  const moved = await chain({ action: 'claim', cardId: 'r12-life', recipient: wallet });
  assert(moved.status === 200 && moved.body.signature, `claim failed: ${JSON.stringify(moved.body)}`);
  await pool.query(`select public.finish_powerup_claim((select id from public.powerup_claims where card_id = 'r12-life' order by created_at desc limit 1), $1)`, [moved.body.signature]);
  return moved.body.signature;
}

async function openMatch(matchId, owner) {
  await withServer((client) => client.query(`
    insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, powerup_state, pot_raise)
    values ($1, '932-932', 'r12', $2, 'playing', $3, 0, 'answering', $2,
      $4, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}')
    on conflict (id) do update set status = 'playing', match_id = excluded.match_id, current_round = 0, game_phase = 'answering',
      current_hot_seat_player = excluded.current_hot_seat_player, powerup_state = excluded.powerup_state
  `, [gameId, owner, matchId, JSON.stringify({
    roster: [alice.publicKey.toBase58(), bob.publicKey.toBase58(), carol.publicKey.toBase58()],
    hands: { [owner]: [{ id: 'r12-life', kind: 'reverse' }] },
    plays: [],
  })]));
  await pool.query(`delete from public.players where game_id = $1`, [gameId]);
  await pool.query(`
    insert into public.players (game_id, wallet_address, display_name) values
      ($1, $2, 'alice'), ($1, $3, 'bob'), ($1, $4, 'carol')
  `, [gameId, alice.publicKey.toBase58(), bob.publicKey.toBase58(), carol.publicKey.toBase58()]);
}

async function playCard(owner, receipt, interrupt = false) {
  const player = wallets[owner];
  const prepared = await escrow(owner, { action: 'prepare', receiptId: receipt, gameId, cardId: 'r12-life', round: 0 });
  assert(prepared.status === 200 && prepared.body.transaction, `prepare failed: ${JSON.stringify(prepared.body)}`);
  const signed = signPrepared(prepared.body.transaction, player);
  const playerSig = base58.deserialize(VersionedTransaction.deserialize(Buffer.from(signed, 'base64')).signatures.find((sig) => sig.some((b) => b !== 0)) ?? new Uint8Array())[0];
  const recorded = await escrow(owner, { action: 'record', receiptId: receipt, gameId, cardId: 'r12-life', round: 0, txSig: playerSig, transaction: signed });
  assert(recorded.status === 200, `record failed: ${JSON.stringify(recorded.body)}`);
  if (interrupt) dropNextBroadcast = true;
  const broadcast = await escrow(owner, { action: 'broadcast', receiptId: receipt, gameId, cardId: 'r12-life', round: 0, txSig: playerSig, signedTransaction: signed });
  if (interrupt) {
    assert(broadcast.status !== 200, 'interrupted broadcast should fail');
    const retry = await escrow(owner, { action: 'broadcast', receiptId: receipt, gameId, cardId: 'r12-life', round: 0, signedTransaction: signed });
    assert(retry.status === 200 && retry.body.signature, `sponsorship recovery failed: ${JSON.stringify(retry.body)}`);
    assert(retry.body.signature !== playerSig, 'persisted signature is still the player signature');
    const accepted = await escrow(owner, { action: 'accept', receiptId: receipt, gameId, cardId: 'r12-life', round: 0, txSig: retry.body.signature });
    assert(accepted.status === 200 && accepted.body.result, `accept after recovery failed: ${JSON.stringify(accepted.body)}`);
    return retry.body.signature;
  }
  assert(broadcast.status === 200 && broadcast.body.signature, `broadcast failed: ${JSON.stringify(broadcast.body)}`);
  assert(broadcast.body.signature !== playerSig, 'broadcast persisted the player signature');
  const accepted = await escrow(owner, { action: 'accept', receiptId: receipt, gameId, cardId: 'r12-life', round: 0, txSig: broadcast.body.signature });
  assert(accepted.status === 200 && accepted.body.result, `accept failed: ${JSON.stringify(accepted.body)}`);
  return broadcast.body.signature;
}

const children = [];
try {
  REST_PORT = await listen(restServer, REST_PORT);
  await bindRpc();
  CHAIN_PORT = await freePort();
  ESCROW_PORT = await freePort();
  SETTLE_PORT = await freePort();
  children.push(startFn('supabase/functions/powerup-chain/index.ts', CHAIN_PORT));
  children.push(startFn('supabase/functions/powerup-escrow/index.ts', ESCROW_PORT));
  children.push(startFn('supabase/functions/powerup-settle/index.ts', SETTLE_PORT));
  await waitPort(CHAIN_PORT);
  await waitPort(ESCROW_PORT);
  await waitPort(SETTLE_PORT);

  await seed();
  await claimTo(alice.publicKey.toBase58());
  const aliceWallet = alice.publicKey.toBase58();
  const bobWallet = bob.publicKey.toBase58();

  await openMatch(matchIds[0], aliceWallet);
  const prepared = await escrow(aliceWallet, { action: 'prepare', receiptId: 'r12-abandon', gameId, cardId: 'r12-life', round: 0 });
  assert(prepared.status === 200 && prepared.body.transaction, `prepare failed: ${JSON.stringify(prepared.body)}`);
  const signed = signPrepared(prepared.body.transaction, alice);
  const playerSig = bs58.encode(VersionedTransaction.deserialize(Buffer.from(signed, 'base64')).signatures[1] ?? VersionedTransaction.deserialize(Buffer.from(signed, 'base64')).signatures[0]);
  const recorded = await escrow(aliceWallet, { action: 'record', receiptId: 'r12-abandon', gameId, cardId: 'r12-life', round: 0, txSig: playerSig, transaction: signed });
  assert(recorded.status === 200, `record failed: ${JSON.stringify(recorded.body)}`);
  const pending = await escrow(aliceWallet, { action: 'pending', gameId, wallet: aliceWallet });
  assert(pending.body.receipt?.signed_tx, 'pending receipt did not keep the signed transaction');
  const resumed = await escrow(aliceWallet, { action: 'broadcast', receiptId: 'r12-abandon', gameId, cardId: 'r12-life', round: 0, signedTransaction: pending.body.receipt.signed_tx });
  assert(resumed.status === 200 && resumed.body.signature, `resume broadcast failed: ${JSON.stringify(resumed.body)}`);
  assert(assets.get(mint) === payer.publicKey.toBase58(), 'abandoned deposit did not land in escrow');

  await withServer((client) => client.query(`update public.games set status = 'gameover', host_seen_at = now() - interval '3 minutes' where id = $1`, [gameId]));
  rpcOutage = true;
  const blockedSettle = await settle(gameId);
  rpcOutage = false;
  assert(blockedSettle.status !== 200, `settle succeeded while recovery RPC was down: ${JSON.stringify(blockedSettle.body)}`);
  const stillEscrow = (await pool.query(`select deposit_state, reconciled from public.powerup_receipts where id = 'r12-abandon'`)).rows[0];
  assert(stillEscrow && !stillEscrow.reconciled, 'RPC outage closed the abandoned receipt');

  const recovered = await fetch(`http://127.0.0.1:${ESCROW_PORT}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` },
    body: JSON.stringify({ action: 'recover' }),
  });
  const recoveredBody = await recovered.json().catch(() => ({}));
  assert(recovered.status === 200, `recover failed: ${JSON.stringify(recoveredBody)}`);
  const closed = (await pool.query(`select deposit_state, reconciled, player_wallet, return_sig from public.powerup_receipts where id = 'r12-abandon'`)).rows[0];
  assert(closed?.deposit_state === 'returned' && closed.reconciled, `abandoned receipt was not returned: ${JSON.stringify(closed)}`);
  assert(assets.get(mint) === aliceWallet, 'abandoned deposit did not return to the stored depositor');

  const settled = await settle(gameId);
  assert(settled.status === 200, `settle after recovery failed: ${JSON.stringify(settled.body)}`);

  await pool.query(`update public.powerup_cards set owner_wallet = $1 where id = 'r12-life'`, [aliceWallet]);
  assets.set(mint, aliceWallet);
  await openMatch(matchIds[1], aliceWallet);
  const prepared2 = await escrow(aliceWallet, { action: 'prepare', receiptId: 'r12-refund', gameId, cardId: 'r12-life', round: 0 });
  const signed2 = signPrepared(prepared2.body.transaction, alice);
  await escrow(aliceWallet, { action: 'record', receiptId: 'r12-refund', gameId, cardId: 'r12-life', round: 0, txSig: 'player-2', transaction: signed2 });
  const broadcast2 = await escrow(aliceWallet, { action: 'broadcast', receiptId: 'r12-refund', gameId, cardId: 'r12-life', round: 0, signedTransaction: signed2 });
  assert(broadcast2.status === 200, `second broadcast failed: ${JSON.stringify(broadcast2.body)}`);
  await pool.query(`update public.powerup_receipts set deposit_state = 'return_pending' where id = 'r12-refund'`);
  const stolen = await escrow(bobWallet, { action: 'accept', receiptId: 'r12-refund', gameId, cardId: 'r12-life', round: 0 });
  assert(stolen.status === 409, 'another wallet closed a return');
  const returned = await escrow(aliceWallet, { action: 'accept', receiptId: 'r12-refund', gameId, cardId: 'r12-life', round: 0 });
  assert(returned.status === 200 && returned.body.reconciled, `stored depositor return failed: ${JSON.stringify(returned.body)}`);
  assert(assets.get(mint) === aliceWallet, 'return used a wallet other than the stored depositor');

  const claimRow = (await pool.query(`select id, tx_sig, tx_last_valid_height from public.powerup_claims where card_id = 'r12-life' order by created_at desc limit 1`)).rows[0];
  const keptSig = claimRow?.tx_sig;
  await pool.query(`update public.powerup_claims set status = 'pending', confirmed_at = null, tx_last_valid_height = 1 where id = $1`, [claimRow.id]);
  blockHeight = 50;
  rpcOutage = true;
  const claimRetry = await chain({ action: 'claim', cardId: 'r12-life', recipient: aliceWallet });
  rpcOutage = false;
  const afterOutage = (await pool.query(`select tx_sig from public.powerup_claims where id = $1`, [claimRow.id])).rows[0];
  assert(claimRetry.status !== 200, 'claim retry succeeded during RPC outage');
  assert(afterOutage?.tx_sig === keptSig, 'RPC outage cleared the claim signature');

  await pool.query(`update public.powerup_cards set owner_wallet = $1 where id = 'r12-life'`, [aliceWallet]);
  assets.set(mint, payer.publicKey.toBase58());
  await openMatch(matchIds[2], aliceWallet);
  const prepared3 = await escrow(aliceWallet, { action: 'prepare', receiptId: 'r12-bind', gameId, cardId: 'r12-life', round: 0 });
  const signed3 = signPrepared(prepared3.body.transaction, alice);
  await escrow(aliceWallet, { action: 'record', receiptId: 'r12-bind', gameId, cardId: 'r12-life', round: 0, txSig: 'player-3', transaction: signed3 });
  const unrelatedTx = VersionedTransaction.deserialize(Buffer.from(signed3, 'base64'));
  unrelatedTx.message.recentBlockhash = bs58.encode(Buffer.alloc(32, 9));
  unrelatedTx.sign([payer, alice]);
  const unrelatedBytes = Buffer.from(unrelatedTx.serialize());
  const unrelated = bs58.encode(unrelatedTx.signatures[0]);
  assets.set(mint, payer.publicKey.toBase58());
  txs.set(unrelated, { bytes: unrelatedBytes, slot: ++blockHeight, blockTime: Math.floor(Date.now() / 1000) });
  signaturesByMint.set(mint, [unrelated, ...(signaturesByMint.get(mint) ?? [])]);
  await pool.query(`update public.powerup_receipts set deposit_state = 'broadcast' where id = 'r12-bind'`);
  const swept = await escrow(aliceWallet, { action: 'pending', gameId, wallet: aliceWallet });
  const bound = (await pool.query(`select pending_sig from public.powerup_receipts where id = 'r12-bind'`)).rows[0];
  assert(!bound?.pending_sig, `historical recovery accepted an unrelated transfer: ${bound?.pending_sig}`);
  assert(swept.status === 200, `pending sweep failed: ${JSON.stringify(swept.body)}`);

  await pool.query(`update public.powerup_receipts set reconciled = true, deposit_state = 'expired' where id = 'r12-bind'`);
  const otherGame = 'd1311111-1111-1111-1111-111111111113';
  const scoped = await escrow(aliceWallet, { action: 'pending', gameId: otherGame, wallet: aliceWallet });
  assert(!scoped.body.receipt, `pending returned a receipt from another game: ${JSON.stringify(scoped.body)}`);

  await pool.query(`update public.powerup_cards set owner_wallet = $1 where id = 'r12-life'`, [aliceWallet]);
  assets.set(mint, aliceWallet);
  await openMatch(matchIds[3], aliceWallet);
  const prepared4 = await escrow(aliceWallet, { action: 'prepare', receiptId: 'r13-order', gameId, cardId: 'r12-life', round: 0 });
  const signed4 = signPrepared(prepared4.body.transaction, alice);
  await escrow(aliceWallet, { action: 'record', receiptId: 'r13-order', gameId, cardId: 'r12-life', round: 0, txSig: 'player-4', transaction: signed4 });
  const broadcast4 = await escrow(aliceWallet, { action: 'broadcast', receiptId: 'r13-order', gameId, cardId: 'r12-life', round: 0, signedTransaction: signed4 });
  assert(broadcast4.status === 200, `order broadcast failed: ${JSON.stringify(broadcast4.body)}`);
  await withServer((client) => client.query(`update public.games set host_seen_at = now() - interval '3 minutes' where id = $1`, [gameId]));
  const recoveredFirst = await fetch(`http://127.0.0.1:${ESCROW_PORT}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` },
    body: JSON.stringify({ action: 'recover' }),
  });
  assert(recoveredFirst.status === 200, `recover-first ordering failed: ${recoveredFirst.status}`);
  const settleFirst = await settle(gameId);
  const afterSettleFirst = (await pool.query(`select owner_wallet from public.powerup_cards where id = 'r12-life'`)).rows[0];
  const drawsFirst = (await pool.query(`select count(*)::int as n from public.powerup_draws where card_id = 'r12-life' and match_id = $1 and transfer_status = 'transferred'`, [matchIds[3]])).rows[0].n;
  const openFirst = (await pool.query(`select count(*)::int as n from public.powerup_receipts where card_id = 'r12-life' and reconciled = false and deposit_state in ('broadcast','confirmed','return_pending')`)).rows[0].n;
  assert(settleFirst.status === 200, `settle-first ordering failed: ${JSON.stringify(settleFirst.body)}`);
  assert(drawsFirst === 1, 'settle-first ordering did not confirm one draw');
  assert(openFirst === 0, 'settle-first ordering left an open receipt');
  assert(afterSettleFirst.owner_wallet !== payer.publicKey.toBase58(), 'settle-first ordering left the card in escrow');
  const historyFirst = (await pool.query(`select count(*)::int as n from public.powerup_history where card_id = 'r12-life' and match_id = $1 and event = 'transfer'`, [matchIds[3]])).rows[0].n;
  assert(historyFirst === 1, 'settle-first ordering did not write one history row');

  const nextOwner = String(afterSettleFirst.owner_wallet);
  await pool.query(`update public.powerup_cards set owner_wallet = $1 where id = 'r12-life'`, [nextOwner]);
  assets.set(mint, nextOwner);
  await openMatch(matchIds[4], nextOwner);
  const prepared5 = await escrow(nextOwner, { action: 'prepare', receiptId: 'r13-settle-first', gameId, cardId: 'r12-life', round: 0 });
  const signed5 = signPrepared(prepared5.body.transaction, wallets[nextOwner]);
  await escrow(nextOwner, { action: 'record', receiptId: 'r13-settle-first', gameId, cardId: 'r12-life', round: 0, txSig: 'player-5', transaction: signed5 });
  const broadcast5 = await escrow(nextOwner, { action: 'broadcast', receiptId: 'r13-settle-first', gameId, cardId: 'r12-life', round: 0, signedTransaction: signed5 });
  assert(broadcast5.status === 200, `settle-first broadcast failed: ${JSON.stringify(broadcast5.body)}`);
  await withServer((client) => client.query(`update public.games set host_seen_at = now() - interval '3 minutes' where id = $1`, [gameId]));
  const settledOnly = await settle(gameId);
  const drawsSecond = (await pool.query(`select count(*)::int as n from public.powerup_draws where card_id = 'r12-life' and match_id = $1 and transfer_status = 'transferred'`, [matchIds[4]])).rows[0].n;
  const openSecond = (await pool.query(`select count(*)::int as n from public.powerup_receipts where id = 'r13-settle-first' and deposit_state in ('broadcast','confirmed','return_pending')`)).rows[0].n;
  const historySecond = (await pool.query(`select count(*)::int as n from public.powerup_history where card_id = 'r12-life' and match_id = $1 and event = 'transfer'`, [matchIds[4]])).rows[0].n;
  const ownerSecond = (await pool.query(`select owner_wallet from public.powerup_cards where id = 'r12-life'`)).rows[0].owner_wallet;
  assert(settledOnly.status === 200, `settle-only ordering failed: ${JSON.stringify(settledOnly.body)}`);
  assert(drawsSecond === 1 && historySecond === 1 && openSecond === 0, 'settle-only ordering left an open obligation');
  assert(ownerSecond !== payer.publicKey.toBase58() && assets.get(mint) === ownerSecond, 'settle-only ordering left the card in escrow');

  console.log('round12 lifecycle passed');
} catch (err) {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exitCode = 1;
} finally {
  for (const child of children) {
    try { child.kill(); } catch { /* already stopped */ }
  }
  restServer.close();
  rpcServer.close();
  wsServer?.close();
  await pool.end();
}
