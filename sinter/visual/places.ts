// Where a place in the editor's document is in its markdown, and back: for the cursors of others who write in the text.
// A letter on the screen is looked for in the markdown of its block, after the one before it; what is between them is
// what markdown adds (a mark, the address of a link, a list's marker).
import type { Node } from 'prosemirror-model';
import { cellsOf } from './cells.js';

/** Letters in a row: from `pos` in the document, and from `at` in the markdown. An empty line has the length 0. */
interface Run { pos: number; at: number; length: number }

/** The runs of a block, whose content starts at 0, in its markdown. */
const known = new WeakMap<Node, { text: string; runs: Run[] }>();

/** What starts a line: the marks of quotes, then a list's marker, a box and a heading's signs, where the line has them. */
const START = /[ \t>]*/y;
const MARKER = /[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/my;
const BOX = /\[[ xX]\][ \t]+/y;
const HEADING = /#{1,6}[ \t]+/y;
const FENCE = /(`{3,}|~{3,})[^\n]*(?:\n|$)/y;
/** What ends a link. */
const ADDRESS = /[*_~`]*\](?:\((?:[^()\\\n]|\\.|\([^()]*\))*\)|\[[^\]]*\])?/y;
const IMAGE = /!\[(?:[^\]\\]|\\.)*\](?:\((?:[^()\\]|\\.|\([^()]*\))*\)|\[[^\]]*\])?/g;

function runsOf(block: Node, text: string): Run[] {
  const kept = known.get(block);
  if (kept?.text === text) return kept.runs;
  const runs: Run[] = [];
  let s = 0, first = true;
  const skip = (what: RegExp) => {
    what.lastIndex = s;
    const m = what.exec(text);
    if (m) s = m.index + m[0].length;
    return !!m;
  };
  const add = (pos: number, at: number, length: number) => {
    const last = runs.at(-1);
    if (last && length && last.length && last.pos + last.length === pos && last.at + last.length === at) last.length += length;
    else runs.push({ pos, at, length });
  };
  const letters = (value: string, pos: number) => {
    for (let i = 0; i < value.length; i++) {
      const at = text.indexOf(value[i]!, s);
      // written another way (an entity): it is where the text is so far
      if (at < 0 || at - s > 2000) continue;
      add(pos + i, at, 1);
      s = at + 1;
    }
  };
  const line = (n: Node, start: number, item: Node | null, firstOfItem: boolean) => {
    if (n.type.name === 'markdown') {
      add(start, 0, n.content.size);
      return;
    }
    // every line of text begins one in the markdown
    if (!first) {
      const end = text.indexOf('\n', s);
      s = end < 0 ? text.length : end + 1;
      while (/^[ \t>]*\n/.test(text.slice(s, s + 200))) s = text.indexOf('\n', s) + 1;
    }
    first = false;
    if (firstOfItem) {
      while (skip(MARKER));
      if (item!.attrs.checked !== null) skip(BOX);
    } else skip(START);
    if (n.type.name === 'heading') skip(HEADING);
    if (n.type.spec.code) skip(FENCE);
    content(n, start);
  };
  const content = (n: Node, start: number, cellEnd?: number) => {
    if (!n.content.size) add(start, s, 0);
    n.forEach((c, offset, i) => {
      if (c.isText) letters(c.text!, start + offset);
      else if (c.type.name === 'hard_break' && cellEnd !== undefined) {
        const at = text.slice(s, cellEnd).search(/<br\s*\/?>/i);
        if (at >= 0) s = text.indexOf('>', s + at) + 1;
        // an empty line at the end, which is not in the markdown
        if (i === n.childCount - 1) add(start + offset + 1, Math.min(s, cellEnd), 0);
      }
      else if (c.type.name === 'hard_break') {
        const end = text.indexOf('\n', s);
        if (end >= 0) s = end + 1;
        skip(START);
      } else if (c.type.name === 'image') skip(IMAGE);
      else {
        const raw = String(c.attrs.value ?? ''), at = text.indexOf(raw, s);
        if (at >= 0) s = at + raw.length;
      }
      const link = c.marks.find((m) => m.type.name === 'link');
      const next = n.maybeChild(i + 1);
      if (link && !(next && link.isInSet(next.marks))) skip(ADDRESS);
    });
  };
  /** each row on a line of its own, below the first that of the dashes */
  const table = (n: Node, start: number) => {
    const lines = text.split('\n');
    n.forEach((row, offset, i) => {
      const y = i && i + 1, at = lines.slice(0, y).reduce((sum, l) => sum + l.length + 1, 0);
      const cells = cellsOf(lines[y] ?? '');
      row.forEach((c, inRow, x) => {
        const end = lines[y]?.length ?? 0;
        s = Math.min(text.length, at + (cells[x]?.from ?? end));
        content(c, start + offset + 1 + inRow + 1, Math.min(text.length, at + (cells[x]?.to ?? end)));
      });
    });
  };
  const walk = (n: Node, start: number, item: Node | null, firstOfItem: boolean) => {
    if (n.type.name === 'table') table(n, start);
    else if (n.isTextblock) line(n, start, item, firstOfItem);
    else n.forEach((c, offset, i) => walk(c, start + offset + 1, n.type.name === 'list_item' ? n : item, n.type.name === 'list_item' ? i === 0 : firstOfItem && i === 0));
  };
  walk(block, 0, null, false);
  known.set(block, { text, runs });
  return runs;
}

interface Placed { node: Node; pos: number; at: number; text: string }
/** Those of a document, kept for the next place in it: everybody's cursor is looked for with each edit. */
const placed = new WeakMap<Node, { source: string; markdown: (n: Node) => string; out: Placed[] }>();

/** The blocks of `doc`, each with where it is in the document, and in `source`. */
function blocks(doc: Node, source: string, markdown: (n: Node) => string): Placed[] {
  const kept = placed.get(doc);
  if (kept?.source === source && kept.markdown === markdown) return kept.out;
  const out: Placed[] = [];
  let at = 0;
  doc.forEach((node, pos) => {
    const text = markdown(node);
    // a list whose marker was changed for its neighbor's sake is where the text goes on
    const found = text ? source.indexOf(text, at) : at;
    if (found < 0) while (/\s/.test(source[at] ?? '')) at++;
    const start = found < 0 ? at : found;
    out.push({ node, pos, at: start, text });
    at = Math.min(source.length, start + text.length);
  });
  placed.set(doc, { source, markdown, out });
  return out;
}

/** Where the position `pos` of `doc` is in `source`. */
export function offsetOf(doc: Node, source: string, markdown: (n: Node) => string, pos: number): number {
  const all = blocks(doc, source, markdown);
  const b = all.findLast((x) => x.pos <= pos);
  if (!b) return 0;
  const end = b.at + b.text.length;
  if (!b.text) return b.at;
  const inside = pos - b.pos - 1;
  let before: Run | undefined;
  for (const r of runsOf(b.node, b.text)) {
    if (inside < r.pos) {
      // between two lines, or before the first letter: the nearer of the two
      return b.at + (before && before.pos + before.length === inside ? before.at + before.length : r.at);
    }
    if (inside <= r.pos + r.length && (r.length === 0 || inside < r.pos + r.length)) return b.at + r.at + inside - r.pos;
    before = r;
  }
  return Math.min(end, b.at + (before ? before.at + before.length : b.text.length));
}

/** The position in `doc` of the place `offset` in `source`. */
export function posOf(doc: Node, source: string, markdown: (n: Node) => string, offset: number): number {
  const all = blocks(doc, source, markdown).filter((x) => x.text);
  const b = all.findLast((x) => x.at <= offset) ?? all[0];
  if (!b) return Math.min(1, doc.content.size);
  const inside = offset - b.at, start = b.pos + 1;
  let before: Run | undefined;
  for (const r of runsOf(b.node, b.text)) {
    if (inside < r.at) {
      // in what markdown adds: at the end of the letters before it, unless a line ended there
      const same = before && !b.text.slice(before.at + before.length, inside).includes('\n');
      return start + (same ? before!.pos + before!.length : r.pos);
    }
    if (inside < r.at + r.length || (!r.length && inside === r.at)) return start + r.pos + inside - r.at;
    before = r;
  }
  return start + (before ? before.pos + before.length : 0);
}
