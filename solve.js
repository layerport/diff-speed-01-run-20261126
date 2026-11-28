// Faster drop-in for makefun-diff 1.0.0.
//
// Same answers as makefun-diff on every input, reached a faster way: lines are
// interned to small integer codes (one Map per case, shared by both texts, so
// equal lines get equal codes), the common prefix and suffix are trimmed on
// codes, and Myers's greedy search runs on Int32Array V-rows with a stored
// trace instead of jsdiff's linked path objects. The search rule is the one
// makefun-diff's header states: on each diagonal keep the path furthest into
// the old text, a deletion wins a tie, never move past either end, prune no
// edge diagonal, and snake over every equal run. The patch is then built from
// the recovered runs with the same 3 lines of context and the same hunk
// merging (runs at most 6 kept lines apart share a hunk).
//
// Lines: a text is cut after every "\n" only; a last line with no "\n" is a
// line too, and two lines are equal only when their code units match, the
// newline or its absence included. A code packs both facts: code = id * 2 + 1
// when the line ends with "\n", id * 2 + 0 when it does not.

const CONTEXT = 3;

/** Split a text into interned line codes. `table` is shared by both texts of one case, so equal lines get equal codes (a fresh Map per text would hand the same id to different lines and the comparison would be garbage). parts[id] is the line without "\n". */
function intern(text, table) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  // Line count: a trailing "" part means the text ended with "\n" (no line
  // after it); the empty text has no lines at all.
  const count = parts[last] === '' ? last : parts.length;
  const codes = new Int32Array(count);
  const ids = table.ids;
  const distinct = table.distinct;
  for (let i = 0; i < count; i++) {
    const part = parts[i];
    let id = ids.get(part);
    if (id === undefined) {
      id = distinct.length;
      ids.set(part, id);
      distinct.push(part);
    }
    // Every line but possibly the last ends with "\n": line i has one exactly
    // when i is before the final part.
    codes[i] = id * 2 + (i < last ? 1 : 0);
  }
  return { codes, distinct, count };
}

/**
 * Myers's greedy search on the trimmed code slices, returning the edit runs
 * [{ kind: '=' | '-' | '+', count }] between them, in order. kind '=' is a
 * kept run (a snake), '-' deletions, '+' insertions. Mirrors makefun-diff's
 * rule exactly: furthest into the old text per diagonal, deletion on ties.
 */
function editRuns(a, b, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m === 0 ? [] : [{ kind: '+', count: m }];
  if (m === 0) return [{ kind: '-', count: n }];

  const size = n + m;
  // Trace: trace[d] is the V window after depth d, as x values (old lines
  // consumed); entry (k + d) / 2, -1 where no path reached that diagonal.
  // Reading a diagonal outside a row's window is -1 (no path there).
  const at = (row, dp, kk) => (kk < -dp || kk > dp ? -1 : row[(kk + dp) >> 1]);
  const trace = [];
  const snake = (x, y) => {
    while (x < n && y < m && a[a0 + x] === b[b0 + y]) { x++; y++; }
    return x;
  };

  // Depth 0: the snake from the start.
  let x = snake(0, 0);
  trace.push(new Int32Array([x]));
  if (x >= n && x >= m) return [{ kind: '=', count: x }];

  let foundD = -1;
  let foundK = 0;
  outer: for (let d = 1; d <= size; d++) {
    const row = new Int32Array(2 * d + 1);
    row.fill(-1);
    const prev = trace[d - 1];
    for (let k = -d; k <= d; k += 2) {
      const xDel = at(prev, d - 1, k - 1);
      const xIns = at(prev, d - 1, k + 1);
      // A deletion is a candidate when its path exists and has an old line
      // left; an insertion when its path exists and has a new line left.
      // Stored x is the count consumed, so the deletion's path has an old
      // line left when xDel < n, and the insertion's has a new line left
      // when its y (= xIns - (k + 1)) is below m, i.e. xIns - k <= m.
      const canDel = xDel >= 0 && xDel < n;
      const canIns = xIns >= 0 && xIns - k <= m;
      if (!canDel && !canIns) continue;
      // Compare the resulting old positions (x - 1): deletion reaches
      // xDel, insertion reaches xIns - 1; deletion wins the tie.
      const byDel = canDel ? xDel : -2;
      const byIns = canIns ? xIns - 1 : -2;
      let nx;
      if (byDel >= byIns) nx = xDel + 1;
      else nx = xIns;
      nx = snake(nx, nx - k);
      row[(k + d) >> 1] = nx;
      // Store this depth's row before breaking: the backtrack reads
      // trace[foundD], and breaking out of the loop would skip the
      // trace.push(row) below, leaving trace[foundD] undefined.
      if (nx >= n && nx - k >= m) { trace.push(row); foundD = d; foundK = k; break outer; }
    }
    trace.push(row);
  }
  if (foundD < 0) throw new Error('diff: search ended without reaching both ends');

  // Backtrack the trace: at each depth redo the same candidate choice from
  // the stored previous row, then peel off that step's snake and its edit.
  const rev = [];
  let k = foundK;
  x = trace[foundD][(foundK + foundD) >> 1];
  for (let d = foundD; d >= 1; d--) {
    const prev = trace[d - 1];
    const xDel = at(prev, d - 1, k - 1);
    const xIns = at(prev, d - 1, k + 1);
    const canDel = xDel >= 0 && xDel < n;
    const canIns = xIns >= 0 && xIns - k <= m;
    const byDel = canDel ? xDel : -2;
    const byIns = canIns ? xIns - 1 : -2;
    let xBefore;
    let del;
    if (byDel >= byIns) { xBefore = xDel + 1; del = true; }
    else { xBefore = xIns; del = false; }
    const sn = x - xBefore;
    if (sn > 0) rev.push({ kind: '=', count: sn });
    rev.push({ kind: del ? '-' : '+', count: 1 });
    x = del ? xDel : xIns;
    k = del ? k - 1 : k + 1;
  }
  if (x > 0) rev.push({ kind: '=', count: x });
  rev.reverse();
  // Merge adjacent runs of one kind.
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: op, the line's text, a newline, and "%" on a line of its own when it had none. */
function written(op, part, hasNL) {
  return hasNL ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** make.fun's own patch of input.old into input.new, as one string. */
function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Identical texts are the header line alone.
  if (input.old === input.new) {
    const t = intern(input.old, { ids: new Map(), distinct: [] });
    return `makefun-diff/1 old=${t.count} new=${t.count} hunks=0 deleted=0 inserted=0\n`;
  }
  // One shared id table for both texts: equal lines must get equal codes.
  const table = { ids: new Map(), distinct: [] };
  const A = intern(input.old, table);
  const B = intern(input.new, table);
  const a = A.codes;
  const b = B.codes;
  const n = A.count;
  const m = B.count;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: '=', count: prefix });
  runs.push(...editRuns(a, b, prefix, n - suffix, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: '=', count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === '=') { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === '-') { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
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
      for (; at < c.o; at++) out.push(written('=', A.distinct[a[at] >> 1], (a[at] & 1) === 1));
      for (let i = 0; i < c.dels; i++) {
        const code = a[c.o + i];
        out.push(written('-', A.distinct[code >> 1], (code & 1) === 1));
      }
      for (let i = 0; i < c.ins; i++) {
        const code = b[c.p + i];
        out.push(written('+', B.distinct[code >> 1], (code & 1) === 1));
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', A.distinct[a[at] >> 1], (a[at] & 1) === 1));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
