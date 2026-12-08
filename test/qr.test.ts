import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qrMatrix, qrPayload } from '../src/lib/qr.ts';

const INVITE = 'http://127.0.0.1:5173/join/123-456';

function digest(text: string, mask?: number): string {
  const matrix = qrMatrix(text, mask);
  const bits = matrix.map((row) => row.map((on) => (on ? '1' : '0')).join('')).join('');
  return createHash('sha256').update(bits).digest('hex');
}

test('an invite link encodes to the same qr a standard library draws', () => {
  // Mask 4 matches the python qrcode module byte-for-byte for this link.
  assert.equal(
    digest(INVITE, 4),
    '8ff6853b31d1fbb87d2e96dc19a9119920c02f13476726f09d56829dddb0d74d',
  );
  assert.deepEqual(qrPayload(INVITE).slice(0, 4), [66, 38, 135, 71]);
});

test('the default qr still has the three finder squares', () => {
  const matrix = qrMatrix(INVITE);
  const n = matrix.length;
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][n - 1], true);
  assert.equal(matrix[n - 1][0], true);
  assert.ok(n >= 21);
});
