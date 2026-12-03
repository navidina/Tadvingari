/*
 * Levenshtein alignment with edit-operation counts (substitutions, deletions, insertions) —
 * the basis of WER (over words) and CER (over characters).
 */

export type AlignOp = 'hit' | 'sub' | 'del' | 'ins';

export interface EditCounts {
  hits: number;
  substitutions: number;
  deletions: number;
  insertions: number;
  /** Length of the reference sequence (= hits + substitutions + deletions). */
  refLength: number;
  /** Length of the hypothesis sequence (= hits + substitutions + insertions). */
  hypLength: number;
}

export interface AlignedPair<T> {
  op: AlignOp;
  ref: T | null;
  hyp: T | null;
  refIndex: number | null;
  hypIndex: number | null;
}

export function errorCount(c: EditCounts): number {
  return c.substitutions + c.deletions + c.insertions;
}

/** Error rate = (S + D + I) / N. An empty reference scores 0 for an empty hypothesis and 1 otherwise. */
export function errorRate(c: EditCounts): number {
  if (c.refLength === 0) return c.insertions > 0 ? 1 : 0;
  return errorCount(c) / c.refLength;
}

/**
 * Edit counts only, O(min) memory (two rolling rows). Among equal-cost paths the choice does not
 * change the total error count; ties prefer hit/sub, then deletion, then insertion.
 */
export function editCounts<T>(ref: readonly T[], hyp: readonly T[], eq: (a: T, b: T) => boolean = Object.is): EditCounts {
  const n = ref.length;
  const m = hyp.length;
  // cost, subs, dels, ins per column of the previous / current row
  let prevCost = new Uint32Array(m + 1);
  let prevS = new Uint32Array(m + 1);
  let prevD = new Uint32Array(m + 1);
  let prevI = new Uint32Array(m + 1);
  let curCost = new Uint32Array(m + 1);
  let curS = new Uint32Array(m + 1);
  let curD = new Uint32Array(m + 1);
  let curI = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j++) {
    prevCost[j] = j;
    prevI[j] = j;
  }
  for (let i = 1; i <= n; i++) {
    curCost[0] = i;
    curS[0] = 0;
    curD[0] = i;
    curI[0] = 0;
    const r = ref[i - 1]!;
    for (let j = 1; j <= m; j++) {
      const same = eq(r, hyp[j - 1]!);
      const diag = prevCost[j - 1]! + (same ? 0 : 1);
      const up = prevCost[j]! + 1; // deletion of ref[i-1]
      const left = curCost[j - 1]! + 1; // insertion of hyp[j-1]
      if (diag <= up && diag <= left) {
        curCost[j] = diag;
        curS[j] = prevS[j - 1]! + (same ? 0 : 1);
        curD[j] = prevD[j - 1]!;
        curI[j] = prevI[j - 1]!;
      } else if (up <= left) {
        curCost[j] = up;
        curS[j] = prevS[j]!;
        curD[j] = prevD[j]! + 1;
        curI[j] = prevI[j]!;
      } else {
        curCost[j] = left;
        curS[j] = curS[j - 1]!;
        curD[j] = curD[j - 1]!;
        curI[j] = curI[j - 1]! + 1;
      }
    }
    [prevCost, curCost] = [curCost, prevCost];
    [prevS, curS] = [curS, prevS];
    [prevD, curD] = [curD, prevD];
    [prevI, curI] = [curI, prevI];
  }
  const substitutions = prevS[m]!;
  const deletions = prevD[m]!;
  const insertions = prevI[m]!;
  return { hits: n - substitutions - deletions, substitutions, deletions, insertions, refLength: n, hypLength: m };
}

/** Full alignment (with backtrace) — O(n·m) memory; use for word sequences. */
export function align<T>(ref: readonly T[], hyp: readonly T[], eq: (a: T, b: T) => boolean = Object.is): AlignedPair<T>[] {
  const n = ref.length;
  const m = hyp.length;
  const w = m + 1;
  const cost = new Uint32Array((n + 1) * w);
  // 0 = diag, 1 = up (deletion), 2 = left (insertion)
  const back = new Uint8Array((n + 1) * w);
  for (let j = 1; j <= m; j++) {
    cost[j] = j;
    back[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    cost[i * w] = i;
    back[i * w] = 1;
    for (let j = 1; j <= m; j++) {
      const diag = cost[(i - 1) * w + j - 1]! + (eq(ref[i - 1]!, hyp[j - 1]!) ? 0 : 1);
      const up = cost[(i - 1) * w + j]! + 1;
      const left = cost[i * w + j - 1]! + 1;
      if (diag <= up && diag <= left) {
        cost[i * w + j] = diag;
        back[i * w + j] = 0;
      } else if (up <= left) {
        cost[i * w + j] = up;
        back[i * w + j] = 1;
      } else {
        cost[i * w + j] = left;
        back[i * w + j] = 2;
      }
    }
  }
  const out: AlignedPair<T>[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const b = back[i * w + j]!;
    if (i > 0 && j > 0 && b === 0) {
      const r = ref[i - 1]!;
      const h = hyp[j - 1]!;
      out.push({ op: eq(r, h) ? 'hit' : 'sub', ref: r, hyp: h, refIndex: i - 1, hypIndex: j - 1 });
      i--;
      j--;
    } else if (i > 0 && (b === 1 || j === 0)) {
      out.push({ op: 'del', ref: ref[i - 1]!, hyp: null, refIndex: i - 1, hypIndex: null });
      i--;
    } else {
      out.push({ op: 'ins', ref: null, hyp: hyp[j - 1]!, refIndex: null, hypIndex: j - 1 });
      j--;
    }
  }
  return out.reverse();
}

/** Counts from an alignment produced by `align`. */
export function countsFromAlignment<T>(pairs: readonly AlignedPair<T>[]): EditCounts {
  const c: EditCounts = { hits: 0, substitutions: 0, deletions: 0, insertions: 0, refLength: 0, hypLength: 0 };
  for (const p of pairs) {
    if (p.op === 'hit') c.hits++;
    else if (p.op === 'sub') c.substitutions++;
    else if (p.op === 'del') c.deletions++;
    else c.insertions++;
  }
  c.refLength = c.hits + c.substitutions + c.deletions;
  c.hypLength = c.hits + c.substitutions + c.insertions;
  return c;
}

export function addCounts(a: EditCounts, b: EditCounts): EditCounts {
  return {
    hits: a.hits + b.hits,
    substitutions: a.substitutions + b.substitutions,
    deletions: a.deletions + b.deletions,
    insertions: a.insertions + b.insertions,
    refLength: a.refLength + b.refLength,
    hypLength: a.hypLength + b.hypLength,
  };
}

export const ZERO_COUNTS: EditCounts = Object.freeze({ hits: 0, substitutions: 0, deletions: 0, insertions: 0, refLength: 0, hypLength: 0 });
