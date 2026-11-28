// A faster drop-in for makefun-diff 1.0.0: run(input) returns, for every input,
// exactly the patch make.fun's own makefun-diff 1.0.0 returns (see the kit's
// baselines/makefun-diff/vendor/makefun-diff/index.js for the rule it states).
// Same algorithm, same decisions (Myers greedy, deletion-preferred tie-break,
// no edge-diagonal pruning, snake-following, CONTEXT=3 hunking) — only the
// implementation is faster: lines are interned to integers once, the search
// keeps its furthest-reach table in typed arrays, and the hot loop allocates
// nothing (the baseline allocates a path object per step plus a linked-list
// component per snake, which is what makes it slow).
//
// Lines. A text is cut after every "\n" (the only separator; a "\r" is part of
// its line), and a last line with no "\n" is a line too. The empty text has no
// lines; "\n" has one, an empty line. Two lines are equal when they are the
// same code units, their "\n" (or its absence) included — interning by the
// exact string keeps that, and equal lines share one integer id.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** Run kinds, as small integers in the hot path. */
const K_KEEP = 0;
const K_DEL = 1;
const K_INS = 2;

/** No path on a diagonal (a furthest x is never -2: -1 means no line consumed). */
const NO_PATH = -2;

/**
 * A text's lines, each with its "\n" (the last one without, when the text does
 * not end in one), interned through `intern` (shared by both texts, so equal
 * lines get equal ids). Appends the line strings to `lines` and their integer
 * ids to `ids`. Slices are used instead of split + template so no line string
 * is rebuilt: V8 keeps a slice as a view of the text.
 */
function tokenize(text, lines, ids, intern) {
  let start = 0;
  for (;;) {
    const idx = text.indexOf('\n', start);
    if (idx === -1) break;
    const line = text.slice(start, idx + 1);
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = intern.size;
      intern.set(line, id);
    }
    ids.push(id);
    start = idx + 1;
  }
  if (start < text.length) {
    const line = text.slice(start);
    lines.push(line);
    let id = intern.get(line);
    if (id === undefined) {
      id = intern.size;
      intern.set(line, id);
    }
    ids.push(id);
  }
}

/**
 * The runs of the edit script of a (the middle slice, n lines) into b
 * (m lines): [{ kind, count }], in order — the baseline's editRuns, same rule.
 * The furthest-reach table is ONE flat Int32Array: row d occupies
 * [d*(d+1)/2, d*(d+1)/2 + d] (only the d+1 diagonals of that d exist, at
 * j = (k+d)/2), grown by doubling. No object is allocated in the search and
 * no choice is stored: the backtrack recomputes each step's choice from the
 * same two predecessor values the forward pass used, so it must agree.
 */
function editRuns(a, b, n, m) {
  // d = 0: the initial snake from (-1, -1) on diagonal 0.
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  // Start at 2^23 entries: the practice cases reach D ≈ 3,800, whose table
  // needs (D+1)^2/2 ≈ 7.2M entries, so this skips every growth copy.
  let cap = 1 << 23;
  let V = new Int32Array(cap);
  V[0] = x;
  if (x + 1 >= n && y + 1 >= m) {
    return x >= 0 ? [{ kind: K_KEEP, count: x + 1 }] : [];
  }
  let D = -1;
  let kF = 0;
  outer: for (let d = 1; d <= n + m; d++) {
    const base = (d * (d + 1)) >> 1;
    const prevBase = ((d - 1) * d) >> 1;
    if (base + d + 1 > cap) {
      let ncap = cap;
      while (base + d + 1 > ncap) ncap *= 2;
      const nV = new Int32Array(ncap);
      nV.set(V);
      V = nV;
      cap = ncap;
    }
    // Diagonal k + 1 at d - 1 is index j of the previous row; diagonal k - 1
    // is index j - 1, carried from the previous step's aX (it is the same
    // entry), so each step reads the previous row once instead of twice.
    let rX = NO_PATH; // no k - 1 when j is 0
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      const aX = j < d ? V[prevBase + j] : NO_PATH; // no k + 1 when j is d
      const canRemove = rX !== NO_PATH && rX + 1 < n;
      const canAdd = aX !== NO_PATH && aX - k < m;
      if (!canRemove && !canAdd) {
        V[base + j] = NO_PATH;
        rX = aX;
        continue;
      }
      // make.fun's tie-break: the candidate further into the old text, and
      // the deletion when both reach one point.
      const byDeletion = canRemove ? rX + 1 : NO_PATH;
      const byInsertion = canAdd ? aX : NO_PATH;
      let xx;
      if (byDeletion >= byInsertion) xx = byDeletion;
      else xx = byInsertion;
      let yy = xx - k;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      V[base + j] = xx;
      if (xx + 1 >= n && yy + 1 >= m) {
        D = d;
        kF = k;
        break outer;
      }
      rX = aX;
    }
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the winning path back: at each d, the snake after the edit, then
  // the edit itself (one deletion or one insertion), then the previous state.
  // The choice is recomputed from the same predecessor values as the forward
  // pass, so it is the same choice.
  const rev = [];
  let k = kF;
  let xEnd = V[((D * (D + 1)) >> 1) + ((kF + D) >> 1)]; // post-snake x; at the end this is n - 1
  for (let d = D; d >= 1; d--) {
    const prevBase = ((d - 1) * d) >> 1;
    const j = (k + d) >> 1;
    const rX = j > 0 ? V[prevBase + j - 1] : NO_PATH;
    const aX = j < d ? V[prevBase + j] : NO_PATH;
    const canRemove = rX !== NO_PATH && rX + 1 < n;
    const canAdd = aX !== NO_PATH && aX - k < m;
    const byDeletion = canRemove ? rX + 1 : NO_PATH;
    const byInsertion = canAdd ? aX : NO_PATH;
    const del = byDeletion >= byInsertion;
    const prevX = del ? rX : aX;
    const xPre = del ? prevX + 1 : prevX; // post-edit, pre-snake x
    const keep = xEnd - xPre;
    if (keep > 0) rev.push({ kind: K_KEEP, count: keep });
    rev.push({ kind: del ? K_DEL : K_INS, count: 1 });
    xEnd = prevX;
    k += del ? -1 : 1;
  }
  if (xEnd + 1 > 0) rev.push({ kind: K_KEEP, count: xEnd + 1 }); // initial snake
  // Reverse, merging runs of one kind the walk split (the baseline's
  // linked list merges them in addToPath).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs.length > 0 ? runs[runs.length - 1] : undefined;
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** The number of lines of a text (tokenize's count, without building lines). */
function countLines(text) {
  if (text === '') return 0;
  let n = 0;
  let at = -1;
  for (;;) {
    at = text.indexOf('\n', at + 1);
    if (at === -1) break;
    n++;
  }
  return text.endsWith('\n') ? n : n + 1;
}

/** make.fun's own patch of input.old into input.new (the header's rule). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Identical texts are the first line alone (hunks=0): string equality is a
  // memcmp in the engine, far cheaper than tokenizing both texts.
  if (input.old === input.new) {
    const n = countLines(input.old);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  const intern = new Map();
  const a = [];
  const b = [];
  const aIds = [];
  const bIds = [];
  tokenize(input.old, a, aIds, intern);
  tokenize(input.new, b, bIds, intern);
  const A = Int32Array.from(aIds);
  const B = Int32Array.from(bIds);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: K_KEEP, count: prefix });
  runs.push(...editRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: K_KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === K_KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === K_DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
