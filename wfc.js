// Wave function collapse over a square grid of city-block types.
// Each cell starts with the set of types its district allows; the solver repeatedly collapses the
// lowest-entropy cell and propagates the adjacency rules to its neighbours.

export const BLOCK = { TOWER: 0, HIGHRISE: 1, MIDRISE: 2, ROWHOUSE: 3, WAREHOUSE: 4, PLAZA: 5, GREEN: 6 };
const { TOWER, HIGHRISE, MIDRISE, ROWHOUSE, WAREHOUSE, PLAZA, GREEN } = BLOCK;

// Which types may touch (symmetric). MIDRISE touches everything except TOWER.
const PAIRS = [
  [TOWER, TOWER], [TOWER, HIGHRISE], [TOWER, PLAZA],
  [HIGHRISE, HIGHRISE], [HIGHRISE, MIDRISE], [HIGHRISE, PLAZA],
  [MIDRISE, MIDRISE], [MIDRISE, ROWHOUSE], [MIDRISE, WAREHOUSE], [MIDRISE, PLAZA], [MIDRISE, GREEN],
  [ROWHOUSE, ROWHOUSE], [ROWHOUSE, GREEN], [ROWHOUSE, PLAZA], [ROWHOUSE, WAREHOUSE],
  [WAREHOUSE, WAREHOUSE],
  [PLAZA, GREEN], [GREEN, GREEN],
];
const N = 7;
const ALLOWED = new Uint8Array(N);
for (const [a, b] of PAIRS) { ALLOWED[a] |= 1 << b; ALLOWED[b] |= 1 << a; }

// SUPPORT[mask] = union of everything any type in mask may sit beside.
const SUPPORT = new Uint8Array(1 << N), COUNT = new Uint8Array(1 << N);
for (let m = 1; m < 1 << N; m++) for (let t = 0; t < N; t++) if (m & (1 << t)) { SUPPORT[m] |= ALLOWED[t]; COUNT[m]++; }

/**
 * @param size     grid width and height
 * @param domain   (i, j) => [weights per type]; zero forbids the type
 * @param random   () => number in [0, 1)
 */
export function collapse(size, domain, random) {
  const total = size * size;
  const wave = new Uint8Array(total), weights = new Array(total);
  const buckets = Array.from({ length: N + 1 }, () => []);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const k = j * size + i, w = domain(i, j);
    weights[k] = w;
    for (let t = 0; t < N; t++) if (w[t] > 0) wave[k] |= 1 << t;
    buckets[COUNT[wave[k]]].push(k);
  }
  let contradictions = 0;
  const stack = [];
  const propagate = () => {
    while (stack.length) {
      const k = stack.pop(), i = k % size, j = (k / size) | 0, support = SUPPORT[wave[k]];
      for (const n of [i > 0 ? k - 1 : -1, i < size - 1 ? k + 1 : -1, j > 0 ? k - size : -1, j < size - 1 ? k + size : -1]) {
        if (n < 0) continue;
        let next = wave[n] & support;
        if (next === wave[n]) continue;
        // District borders can demand the impossible; a mid-rise block is the universal buffer.
        if (!next) { if (wave[n] === 1 << MIDRISE) continue; next = 1 << MIDRISE; contradictions++; }
        wave[n] = next;
        buckets[COUNT[next]].push(n);
        stack.push(n);
      }
    }
  };
  for (let k = 0; k < total; k++) stack.push(k);
  propagate();
  // Buckets give the lowest-entropy undecided cell; stale entries are skipped.
  for (;;) {
    let k = -1;
    for (let c = 2; c <= N && k < 0; c++) {
      const b = buckets[c];
      while (b.length) {
        const at = (random() * b.length) | 0, cand = b[at];
        b[at] = b[b.length - 1]; b.pop();
        if (COUNT[wave[cand]] === c) { k = cand; break; }
      }
    }
    if (k < 0) break;
    const w = weights[k];
    let sum = 0;
    for (let t = 0; t < N; t++) if (wave[k] & (1 << t)) sum += w[t] || 0.01;
    let r = random() * sum, pick = 0;
    for (let t = 0; t < N; t++) if (wave[k] & (1 << t)) { pick = t; r -= w[t] || 0.01; if (r <= 0) break; }
    wave[k] = 1 << pick;
    stack.push(k);
    propagate();
  }
  const out = new Uint8Array(total);
  for (let k = 0; k < total; k++) out[k] = 31 - Math.clz32(wave[k]);
  return { cells: out, contradictions, allowed: ALLOWED };
}
