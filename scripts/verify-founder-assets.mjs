#!/usr/bin/env node
// Confirms 75 unique founder power-up assets: 25 boxes x reverse, double, crack.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(2);
}
const supabase = createClient(url, key);
const { data, error } = await supabase.from('powerup_cards').select('id, asset_id, serial, kind, nfc_serial, mint_address').eq('edition', 'founder');
if (error) {
  console.error(error.message);
  process.exit(1);
}
const rows = data ?? [];
const kinds = { reverse: 0, double: 0, crack: 0 };
const assets = new Set();
const serials = new Set();
const nfc = new Set();
for (const row of rows) {
  if (row.kind in kinds) kinds[row.kind] += 1;
  assets.add(row.asset_id || row.id);
  serials.add(row.serial);
  if (row.nfc_serial) nfc.add(row.nfc_serial);
}
const report = {
  count: rows.length,
  uniqueAssets: assets.size,
  uniqueSerials: serials.size,
  uniquePhysical: nfc.size,
  kinds,
  ok: rows.length === 75 && assets.size === 75 && serials.size === 75 && nfc.size === 75 && kinds.reverse === 25 && kinds.double === 25 && kinds.crack === 25,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
