// Bulk IBAN checksum validator: one candidate per line in /input/<id>.in,
// one '<CC> VALID' / '<CC> INVALID' (or 'XX INVALID') line per input line
// in /output/<id>.out. Single byte pass over the input buffer, lookup-table
// classification, deferred mod-97 reduction, one buffered write.
import fs from 'node:fs';

// VAL[b]: numeric value of a byte after upper-casing (digit 0-9, letter
// 10-35), or -1 when the byte is not an ASCII letter or digit. Bytes of a
// multi-byte UTF-8 character are all >= 128, hence -1: such a character is
// never a leading ASCII letter and never matches the pattern, and the
// length test only matters for lines that match, which are pure ASCII.
const VAL = new Int8Array(256).fill(-1);
const UP = new Uint8Array(256);
for (let b = 0; b < 256; b++) UP[b] = b;
for (let d = 0; d < 10; d++) VAL[48 + d] = d;
for (let c = 0; c < 26; c++) {
  VAL[65 + c] = 10 + c;
  VAL[97 + c] = 10 + c;
  UP[97 + c] = 65 + c;
}

const name = fs.readdirSync('/input')[0];
const buf = fs.readFileSync('/input/' + name);
const n = buf.length;

let cap = n >> 1;
if (cap < 65536) cap = 65536;
let out = new Uint8Array(cap);
let op = 0;

// Emit "CC VALID\n" (9 bytes) or "CC INVALID\n" (11 bytes); caller has
// already ensured room for 11 bytes.
function emit(c0, c1, valid) {
  out[op] = c0;
  out[op + 1] = c1;
  out[op + 2] = 32;
  if (valid) {
    out[op + 3] = 86; // V
    out[op + 4] = 65; // A
    out[op + 5] = 76; // L
    out[op + 6] = 73; // I
    out[op + 7] = 68; // D
    out[op + 8] = 10;
    op += 9;
  } else {
    out[op + 3] = 73; // I
    out[op + 4] = 78; // N
    out[op + 5] = 86; // V
    out[op + 6] = 65; // A
    out[op + 7] = 76; // L
    out[op + 8] = 73; // I
    out[op + 9] = 68; // D
    out[op + 10] = 10;
    op += 11;
  }
}

let i = 0;
while (i < n) {
  if (op + 11 > cap) {
    const bigger = new Uint8Array(cap * 2);
    bigger.set(out.subarray(0, op));
    out = bigger;
    cap *= 2;
  }

  // First non-space byte of the line.
  let b = buf[i];
  while (b === 32) {
    i++;
    if (i >= n) break;
    b = buf[i];
  }
  if (i >= n) {
    // Trailing spaces with no line feed: one spaces-only line.
    emit(88, 88, false);
    break;
  }
  if (b === 10) {
    emit(88, 88, false);
    i++;
    continue;
  }
  const v0 = VAL[b];
  const c0 = UP[b];
  i++;

  // Second non-space byte.
  while (i < n && buf[i] === 32) i++;
  if (i >= n || buf[i] === 10) {
    emit(88, 88, false);
    i++;
    continue;
  }
  b = buf[i];
  const v1 = VAL[b];
  const c1 = UP[b];
  i++;
  if (v0 < 10 || v1 < 10) {
    // Fewer than two leading ASCII letters.
    emit(88, 88, false);
    const j = buf.indexOf(10, i);
    i = j < 0 ? n : j + 1;
    continue;
  }

  // Check digits: positions 2 and 3 must be digits.
  let h2 = -1;
  let h3 = -1;
  let bad = 0;
  for (let pos = 0; pos < 2; pos++) {
    while (i < n && buf[i] === 32) i++;
    if (i >= n || buf[i] === 10) {
      bad = 1;
      break;
    }
    const v = VAL[buf[i]];
    i++;
    if (v < 0 || v > 9) {
      bad = 1;
      break;
    }
    if (pos === 0) h2 = v;
    else h3 = v;
  }
  if (bad) {
    emit(c0, c1, false);
    const j = buf.indexOf(10, i);
    i = j < 0 ? n : j + 1;
    continue;
  }

  // Body (positions 4..): accumulate the mod-97 remainder of the body;
  // the first four characters are folded in at the end, which is exactly
  // the "move first 4 to the end" rearrangement. Reduction is deferred
  // until the accumulator is large, keeping it inside int32 range.
  // Hot path note: the >1e7 threshold keeps rem*100+v below 2^31, so the
  // modulo stays on the fast int32 path instead of falling back to doubles.
  let cnt = 4;
  let rem = 0;
  let done = false;
  while (i < n) {
    b = buf[i++];
    if (b <= 32) {
      if (b === 10) {
        done = true;
        break;
      }
      continue; // space (the only other whitespace in the tests)
    }
    const v = VAL[b];
    if (v < 0) {
      bad = 1;
      break;
    }
    rem = v > 9 ? rem * 100 + v : rem * 10 + v;
    if (rem > 10000000) rem %= 97;
    if (++cnt > 34) {
      bad = 1;
      break;
    }
  }
  if (bad) {
    emit(c0, c1, false);
    if (!done) {
      const j = buf.indexOf(10, i);
      i = j < 0 ? n : j + 1;
    }
    continue;
  }

  let valid = false;
  if (cnt >= 15) {
    rem %= 97;
    rem = (rem * 100 + v0) % 97;
    rem = (rem * 100 + v1) % 97;
    rem = (rem * 10 + h2) % 97;
    rem = (rem * 10 + h3) % 97;
    valid = rem === 1;
  }
  emit(c0, c1, valid);
}

const outPath = '/output/' + name.slice(0, -3) + '.out';
try {
  fs.writeFileSync(outPath, out.subarray(0, op));
} catch {
  fs.mkdirSync('/output', { recursive: true });
  fs.writeFileSync(outPath, out.subarray(0, op));
}
