// Two texts compared, and two people's edits of one text put together: what an app needs that sets the value of an
// editor somebody else may be writing in. Pure functions, over the markdown as text.

/** A change of a text: `insert` in place of what is between `from` and `to` (positions in the text before it). */
export interface TextChange { from: number; to: number; insert: string }

/** An edit of a list: the items `a0` to `a1` of the old are the items `b0` to `b1` of the new. */
export interface Edit { a0: number; a1: number; b0: number; b1: number }

/** How many items may differ before two lists are taken as different altogether. */
const FAR = 600;

/** The fewest edits that make `b` of `a` (Myers), in order; null when they have too little in common. */
export function edits(a: readonly string[], b: readonly string[]): Edit[] | null {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let foot = 0;
  while (foot < a.length - head && foot < b.length - head && a[a.length - 1 - foot] === b[b.length - 1 - foot]) foot++;
  const n = a.length - head - foot, m = b.length - head - foot;
  if (!n && !m) return [];
  if (!n || !m) return [{ a0: head, a1: head + n, b0: head, b1: head + m }];
  const most = Math.min(n + m, FAR);
  // furthest[k]: how far into `a` the paths on the diagonal k get, for each number of edits
  const trace: Int32Array[] = [];
  let furthest = new Int32Array(2 * most + 3), found = -1;
  const mid = most + 1;
  for (let d = 0; d <= most && found < 0; d++) {
    const next = furthest.slice();
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && furthest[mid + k - 1]! < furthest[mid + k + 1]!) ? furthest[mid + k + 1]! : furthest[mid + k - 1]! + 1;
      while (x < n && x - k < m && a[head + x] === b[head + x - k]) x++;
      next[mid + k] = x;
      if (x >= n && x - k >= m) { found = d; break; }
    }
    trace.push(furthest);
    furthest = next;
  }
  if (found < 0) return null;
  const out: Edit[] = [];
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const from = trace[d]!, k = x - y;
    const down = k === -d || (k !== d && from[mid + k - 1]! < from[mid + k + 1]!);
    const px = down ? from[mid + k + 1]! : from[mid + k - 1]!;
    const py = px - (down ? k + 1 : k - 1);
    const sx = down ? px : px + 1, sy = down ? py + 1 : py;
    const last = out[0];
    if (last && last.a0 === head + sx && last.b0 === head + sy) { last.a0 = head + px; last.b0 = head + py; }
    else out.unshift({ a0: head + px, a1: head + sx, b0: head + py, b1: head + sy });
    x = px;
    y = py;
  }
  return whole(out);
}

/** Without the few items that two replaced passages happen to have in common, such as the "e" of two different words. */
function whole(all: Edit[]): Edit[] {
  const size = (e: Edit) => Math.max(e.a1 - e.a0, e.b1 - e.b0);
  const out: Edit[] = [];
  for (const e of all) {
    let now = e;
    for (let last = out.at(-1); last; last = out.at(-1)) {
      const between = now.a0 - last.a1;
      const replaces = (last.a1 > last.a0 || now.a1 > now.a0) && (last.b1 > last.b0 || now.b1 > now.b0);
      if (!replaces || between > size(last) || between > size(now)) break;
      out.pop();
      now = { a0: last.a0, a1: now.a1, b0: last.b0, b1: now.b1 };
    }
    out.push(now);
  }
  return out;
}

const lengths = (items: readonly string[]): number[] => {
  const at = [0];
  for (const i of items) at.push(at.at(-1)! + i.length);
  return at;
};

/** What makes `b` of `a`, in order and as small as it can be: the lines that differ, and in them the letters. */
export function textChanges(a: string, b: string): TextChange[] {
  if (a === b) return [];
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const [la, lb] = [lines(a), lines(b)];
  const [pa, pb] = [lengths(la), lengths(lb)];
  const out: TextChange[] = [];
  for (const l of edits(la, lb) ?? [{ a0: 0, a1: la.length, b0: 0, b1: lb.length }]) {
    const from = pa[l.a0]!, old = a.slice(from, pa[l.a1]), now = b.slice(pb[l.b0], pb[l.b1]);
    // by code point, so that no change cuts one in two
    const [ca, cb] = [Array.from(old), Array.from(now)];
    const [qa, qb] = [lengths(ca), lengths(cb)];
    for (const c of edits(ca, cb) ?? [{ a0: 0, a1: ca.length, b0: 0, b1: cb.length }]) {
      out.push({ from: from + qa[c.a0]!, to: from + qa[c.a1]!, insert: now.slice(qb[c.b0], qb[c.b1]) });
    }
  }
  return out;
}

/** Where the position `at` is after `changes`: after what was put in there, or with `before` in front of it. */
export function movePosition(changes: readonly TextChange[], at: number, before = false): number {
  let by = 0;
  for (const c of changes) {
    if (c.from > at || (before && c.from === at)) break;
    if (c.to > at) return c.from + by + c.insert.length;
    by += c.insert.length - (c.to - c.from);
  }
  return at + by;
}

/**
 * `mine` and `theirs`, two edits of `base`, as one text. Nothing that either wrote is lost. `conflict` says that both
 * changed the same words: the text then has the two, theirs first, and a person should look at it.
 */
export function mergeText(base: string, mine: string, theirs: string): { text: string; conflict: boolean } {
  if (mine === theirs || theirs === base) return { text: mine, conflict: false };
  if (mine === base) return { text: theirs, conflict: false };
  const m = textChanges(base, mine), t = textChanges(base, theirs);
  let text = '', at = 0, conflict = false;
  while (m.length || t.length) {
    const first = !m.length || (t.length && t[0]!.from <= m[0]!.from) ? t : m;
    const { from } = first[0]!;
    let end = first[0]!.to;
    const mineHere: TextChange[] = [], theirsHere: TextChange[] = [];
    // every change that touches this one, and those that touch these; two that only meet do not
    const touches = (c: TextChange | undefined) => !!c && (c.from < end || (c.from === from && c.to === from && end === from) || (c.from === from && mineHere.length + theirsHere.length === 0));
    for (let more = true; more;) {
      more = false;
      for (const [all, here] of [[t, theirsHere], [m, mineHere]] as const) {
        while (touches(all[0])) {
          const c = all.shift()!;
          here.push(c);
          end = Math.max(end, c.to);
          more = true;
        }
      }
    }
    text += base.slice(at, from);
    const put = (all: TextChange[]) => {
      let s = '', p = from;
      for (const c of all) { s += base.slice(p, c.from) + c.insert; p = c.to; }
      return s + base.slice(p, end);
    };
    if (!mineHere.length) text += put(theirsHere);
    else if (!theirsHere.length) text += put(mineHere);
    else {
      const [a, b] = [put(theirsHere), put(mineHere)];
      text += a === b ? a : a + b;
      // two words put in at the same place are both wanted
      if (a !== b && end > from) conflict = true;
    }
    at = end;
  }
  return { text: text + base.slice(at), conflict };
}
