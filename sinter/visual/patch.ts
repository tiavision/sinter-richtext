// A document made into another by the smallest steps, so that a cursor in it, and what can be undone, stay where they
// are: for a text that somebody else changes while it is open (document.ts, update()).
import { Fragment, Slice, type Mark, type Node } from 'prosemirror-model';
import { TextSelection, type Selection, type Transaction } from 'prosemirror-state';
import { ReplaceStep, type Transform } from 'prosemirror-transform';
import { edits } from '../text.js';

/** An old block and the new one it becomes; one of them is null when it goes, comes, or (`stays`) is left as it is. */
export interface Step { old: number | null; now: number | null; stays?: boolean }

/** What each block is, to compare it by. */
export interface Keys { olds: readonly string[]; news: readonly string[] }

/** Above this many pairs of blocks, those that differ are replaced and not compared. */
const MANY = 100_000;

/** How much of two blocks' text is the same, 0 to 1, from both ends. */
function alike(a: Node, b: Node): number {
  const [s, t] = [a.textContent, b.textContent];
  const most = Math.max(s.length, t.length), least = Math.min(s.length, t.length);
  if (!most) return 1;
  let head = 0;
  while (head < least && s[head] === t[head]) head++;
  let foot = 0;
  while (foot < least - head && s[s.length - 1 - foot] === t[t.length - 1 - foot]) foot++;
  return (head + foot) / most;
}

/** Whether `a` can become `b` in place. */
const becomes = (a: Node, b: Node): boolean => a.type === b.type || (a.isTextblock && b.isTextblock && !a.type.spec.code && !b.type.spec.code && b.type.validContent(a.content));

/**
 * Which of the `news` each of the `olds` becomes, blocks of the same key being the same. Those that `stays` names have no
 * counterpart and are left alone.
 */
export function align(olds: readonly Node[], news: readonly Node[], keys: Keys, stays: (i: number) => boolean): Step[] {
  const said = olds.map((_, i) => i).filter((i) => !stays(i));
  const all = edits(said.map((i) => keys.olds[i]!), keys.news) ?? [{ a0: 0, a1: said.length, b0: 0, b1: news.length }];
  const steps: Step[] = [];
  let i = 0, k = 0;
  for (const e of all) {
    while (i < e.a0) steps.push({ old: said[i++]!, now: k++ });
    steps.push(...pairs(olds, news, keys, said.slice(e.a0, e.a1), e.b0, e.b1));
    [i, k] = [e.a1, e.b1];
  }
  while (i < said.length) steps.push({ old: said[i++]!, now: k++ });
  // what stays, after the block it followed
  olds.forEach((_, i) => {
    if (!stays(i)) return;
    let at = 0;
    steps.forEach((s, x) => { if (s.old !== null && s.old < i) at = x + 1; });
    steps.splice(at, 0, { old: i, now: null, stays: true });
  });
  return steps;
}

/** The blocks `some` of `olds`, and `news` from `from` to `to`, where the two differ: the most alike are the same block. */
function pairs(olds: readonly Node[], news: readonly Node[], keys: Keys, some: readonly number[], from: number, to: number): Step[] {
  const n = some.length, m = to - from, steps: Step[] = [];
  if (n * m > MANY) return [...some.map((old) => ({ old, now: null })), ...Array.from({ length: m }, (_, k) => ({ old: null, now: from + k }))];
  const like: number[][] = [], best: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    like[i] = [];
    for (let k = m - 1; k >= 0; k--) {
      const [a, b] = [olds[some[i]!]!, news[from + k]!];
      const l = like[i]![k] = keys.olds[some[i]!] === keys.news[from + k] ? 2 : becomes(a, b) ? 0.01 + alike(a, b) : 0;
      best[i]![k] = Math.max(best[i + 1]![k]!, best[i]![k + 1]!, l && l + best[i + 1]![k + 1]!);
    }
  }
  for (let i = 0, k = 0; i < n || k < m;) {
    if (i < n && k < m && like[i]![k] && best[i]![k] === like[i]![k]! + best[i + 1]![k + 1]!) steps.push({ old: some[i++]!, now: from + k++ });
    else if (i < n && (k >= m || best[i]![k] === best[i + 1]![k])) steps.push({ old: some[i++]!, now: null });
    else steps.push({ old: null, now: from + k++ });
  }
  return steps;
}

/** Makes the children `olds`, the last of which ends at `end`, the ones that `steps` says. */
export function patch(tr: Transform, end: number, olds: readonly Node[], news: readonly Node[], steps: readonly Step[], keys: Keys): void {
  // from the end, so that the positions before it hold
  let at = end;
  for (let x = steps.length - 1; x >= 0;) {
    const { old, now, stays } = steps[x]!;
    if (old !== null && (stays || now !== null)) {
      at -= olds[old]!.nodeSize;
      if (now !== null && keys.olds[old] !== keys.news[now]) turn(tr, at, olds[old]!, news[now]!);
      x--;
      continue;
    }
    // what goes and comes between two that stay, at once: a list is never without an item
    const come: Node[] = [];
    let from = at;
    for (; x >= 0; x--) {
      const s = steps[x]!;
      if (s.stays || (s.old !== null && s.now !== null)) break;
      if (s.old !== null) from -= olds[s.old]!.nodeSize;
      else come.unshift(news[s.now!]!);
    }
    tr.step(new ReplaceStep(from, at, slice(come)));
    at = from;
  }
}
const slice = (nodes: readonly Node[]) => new Slice(Fragment.from(nodes), 0, 0);

/** Makes the block `a` at `pos` the block `b`, but for its `origin`. */
function turn(tr: Transform, pos: number, a: Node, b: Node): void {
  const start = pos + 1;
  if (a.isTextblock) inline(tr, start, a, b);
  else if (!a.isLeaf) {
    const olds = a.children, news = b.children;
    const key = (n: Node) => JSON.stringify(n);
    const keys = { olds: olds.map(key), news: news.map(key) };
    const blank = (n: Node) => n.type.name === 'paragraph' && !n.content.size;
    // an empty line that was just made: markdown has none
    const stays = (i: number) => i > 0 && blank(olds[i]!) && !news.some(blank);
    patch(tr, start + a.content.size, olds, news, align(olds, news, keys, stays), keys);
  }
  if (a.type !== b.type) tr.setNodeMarkup(pos, b.type, { ...b.attrs, origin: a.attrs.origin as unknown });
  else for (const [name, value] of Object.entries(b.attrs)) if (name !== 'origin' && a.attrs[name] !== value) tr.setNodeAttribute(pos, name, value);
}

/**
 * Keeps the cursor in front of what `tr` put in right where it is, and a selection around its own words. Behind it, two who
 * write at one place would each go on after the other's last letter, and their words would be mixed.
 */
export function stay(tr: Transaction, was: Selection): void {
  if (!(was instanceof TextSelection)) return;
  // (inside what was replaced: behind that, as ever)
  const to = (at: number, side: number) => tr.mapping.maps.reduce((p, m) => m.map(p, m.mapResult(p).deleted ? 1 : side), at);
  const { anchor, head } = was;
  const [a, h] = [to(anchor, anchor < head ? 1 : -1), to(head, head < anchor ? 1 : -1)];
  if ([a, h].every((p) => tr.doc.resolve(p).parent.inlineContent)) tr.setSelection(TextSelection.create(tr.doc, a, h));
}

/** The letters of a line of text, and what else is in it; each with where it ends and its marks. */
interface Letters { key: string[]; at: number[]; marks: Array<readonly Mark[]> }
function letters(n: Node): Letters {
  const out: Letters = { key: [], at: [0], marks: [] };
  n.forEach((c) => {
    for (const l of c.isText ? Array.from(c.text!) : [`\0${c.type.name}${JSON.stringify(c.attrs)}`]) {
      out.key.push(l);
      out.at.push(out.at.at(-1)! + (c.isText ? l.length : c.nodeSize));
      out.marks.push(c.marks);
    }
  });
  return out;
}

/** Makes the text of `a`, which starts at `start`, that of `b`: the letters that differ, and the marks of the others. */
function inline(tr: Transform, start: number, a: Node, b: Node): void {
  const x = letters(a), y = letters(b);
  let all = edits(x.key, y.key);
  // a space or a line break just typed at the end: markdown has none there
  if (!a.type.spec.code && all?.at(-1)?.a1 === x.key.length) {
    let end = x.key.length;
    while (end > 0 && (/^\s$/.test(x.key[end - 1]!) || x.key[end - 1]!.startsWith('\0hard_break'))) end--;
    if (all.at(-1)!.a1 > Math.max(end, all.at(-1)!.a0)) all = edits(x.key.slice(0, end), y.key);
  }
  if (!all) all = [{ a0: 0, a1: x.key.length, b0: 0, b1: y.key.length }];
  let [i, k] = [x.key.length, y.key.length];
  const last = all.at(-1);
  // past the last edit the two are the same, but for a space that is kept
  if (last && i - last.a1 !== k - last.b1) i = last.a1 + k - last.b1;
  if (!last) i = Math.min(i, k);
  for (let e = all.length; e >= 0; e--) {
    const edit = all[e - 1];
    const [i0, k0] = edit ? [edit.a1, edit.b1] : [0, 0];
    // the same letters: only their marks may differ
    for (let to = i; to > i0;) {
      const [had, has] = [x.marks[to - 1]!, y.marks[k - (i - to) - 1]!];
      let from = to - 1;
      while (from > i0 && x.marks[from - 1] === had && y.marks[k - (i - from) - 1] === has) from--;
      const [p, q] = [start + x.at[from]!, start + x.at[to]!];
      for (const m of had) if (!m.isInSet(has)) tr.removeMark(p, q, m);
      for (const m of has) if (!m.isInSet(had)) tr.addMark(p, q, m);
      to = from;
    }
    if (!edit) break;
    tr.step(new ReplaceStep(start + x.at[edit.a0]!, start + x.at[edit.a1]!, new Slice(b.content.cut(y.at[edit.b0]!, y.at[edit.b1]!), 0, 0)));
    [i, k] = [edit.a0, edit.b0];
  }
}
