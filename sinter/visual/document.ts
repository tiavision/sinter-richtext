// A markdown text as the editor's document, and back. What nobody touched is saved as it was written: each top-level
// block keeps its own markdown, and only an edited one is written anew. A block that would not come back the same is
// shown as its markdown.
import { tokenize } from '@tiaforge-ui/sinter-markdown/parser';
import type { Fragment, Node, Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { mend } from './cells.js';
import { align, patch } from './patch.js';
import { offsetOf, posOf } from './places.js';
import { readBlocks, shape, Unsupported } from './read.js';
import { isList, styleOf, writeBlock, type Style } from './write.js';

/** All that is known of a text at a moment (MarkdownText.kept()). */
export interface Kept { origins: ReadonlyMap<number, Origin>; tail: string; crlf: boolean; saved: { doc: Node; text: string; blocks: string[] | null } | null; known: { blocks: readonly Written[]; front: string } | null }

/** A block of a text: its markdown, and the blank lines before it. */
interface Piece { gap: string; text: string; /** link definitions, or what stands before the text: they make no block */ definition: boolean }

/** An opened text's block, by its node's `origin`. */
interface Origin extends Piece { node: Node; /** the origin of the block before it, 0 for the first */ after: number; /** a table that came apart, shown mended: written so with the next edit */ apart: boolean }

const DEFAULT: Style = { bullet: '-', ordered: '.', italic: '*' };
/** Whether a block of quotes or lists has a definition in it, which its tokens do not show: a link to it, put before, is one. */
const defines = (text: string): boolean => [...text.matchAll(/\[([^\]]+)\]:/g)].some((m) => {
  const alone = `[${m[1]}]\n\n`;
  return shapes(tokenize(alone))[0] !== shapes(tokenize(alone + text))[0];
});

/**
 * What a file says of itself before its text begins: `key: value` lines between two `---`, as YAML. To markdown it would be a
 * divider and a heading.
 */
const FRONT = /^---[ \t]*\r?\n(?=[\w"'][^:\r\n]*:(?:[ \t]|\r?\n))(?:(?:[\w"'][^:\r\n]*:(?:[ \t][^\r\n]*)?|[ \t][^\r\n]*|-[ \t][^\r\n]*|#[^\r\n]*|)\r?\n)*?---[ \t]*(?=\r?\n|$)/;
/** What stands before a text; '' for nothing. */
const frontOf = (source: string): string => FRONT.exec(source)?.[0] ?? '';
type Tokens = ReturnType<typeof tokenize>;
/**
 * The tokens of a whole text, each at its line, without what stands before it, and how many lines that has. A passage that
 * is not its `start` has nothing before it.
 */
function read(source: string, start = true): { tokens: Tokens; front: number } {
  const before = start && frontOf(source);
  if (!before) return { tokens: tokenize(source), front: 0 };
  const front = before.split('\n').length;
  return { tokens: tokenize('\n'.repeat(front - 1) + source.slice(before.length)), front };
}

/** The top-level blocks of `source`, what follows the last, and the tokens they are from. */
export function split(source: string, start = true): { pieces: Piece[]; tail: string; tokens: Tokens } {
  const lines = source.split('\n');
  const ranges: Array<[number, number, boolean]> = [];
  const { tokens: own, front } = read(source, start);
  if (own.length && !own[0]!.lines) throw new Error('sinter-richtext: <rt-visual> needs a newer @tiaforge-ui/sinter-markdown, whose parser gives the lines of each block');
  const blank = (i: number) => !lines[i]!.trim();
  let at = front;
  if (front) ranges.push([0, front, true]);
  // lines no token is from: definitions
  const rest = (end: number) => {
    while (at < end) {
      if (blank(at)) { at++; continue; }
      const from = at;
      while (at < end && !blank(at)) at++;
      ranges.push([from, at, true]);
    }
  };
  for (const t of own) {
    if (!t.lines) continue;
    rest(t.lines[0]);
    let end = Math.min(t.lines[1], lines.length);
    while (end > t.lines[0] + 1 && blank(end - 1)) end--;
    ranges.push([t.lines[0], end, false]);
    at = end;
  }
  rest(lines.length);
  const pieces: Piece[] = [];
  let last = 0;
  for (const [from, to, definition] of ranges) {
    pieces.push({ gap: (pieces.length ? '\n' : '') + lines.slice(last, from).map((l) => l + '\n').join(''), text: lines.slice(from, to).join('\n'), definition });
    last = to;
  }
  const left = lines.slice(last);
  return { pieces, tail: pieces.length ? left.map((l) => '\n' + l).join('') : source, tokens: own };
}

/** What each top-level block says, from the tokens of the whole text. */
function shapes(tokens: Tokens): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length;) {
    let end = i + 1;
    while (end < tokens.length && !tokens[end]!.lines) end++;
    out.push(shape(tokens.slice(i, end)));
    i = end;
  }
  return out;
}

/** A block as it is written: its markdown, and the blank lines before it. */
type Written = Pick<Piece, 'gap' | 'text'>;

/** The blocks of a node's markdown on its own, kept as long as that is the same. */
const alone = (n: Node, text: string): Piece[] => {
  const was = pieces.get(n);
  if (was?.text === text) return was.all;
  const all = split(text).pieces;
  pieces.set(n, { text, all });
  return all;
};
const pieces = new WeakMap<Node, { text: string; all: Piece[] }>();

/** The link definitions in a block shown as its markdown. */
const definitionsOf = (n: Node): string[] => {
  const text = n.textContent;
  return /^ {0,3}\[[^\]]+\]:/m.test(text) ? alone(n, text).filter((x) => x.definition).map((x) => x.text) : [];
};

export class MarkdownText {
  readonly schema: Schema;
  #origins = new Map<number, Origin>();
  #next = 1;
  #tail = '';
  #crlf = false;
  /** the document last read or written: its markdown, and that of each block ('' for one that markdown cannot say) */
  #saved: { doc: Node; text: string; blocks: string[] | null } | null = null;
  /** the blocks of a text that is known to be read as just these: only where another differs does it have to be read again */
  #known: { blocks: readonly Written[]; front: string } | null = null;
  /** the blocks as last read, by their markdown and what they say in the whole text */
  #read = new Map<string, Node>();

  constructor(schema: Schema) {
    this.schema = schema;
  }

  /** The document of `source`. */
  open(source: string): Node {
    this.#crlf = /\r\n/.test(source) && !/(?:^|[^\r])\n/.test(source);
    const text = source.replace(/\r\n?/g, '\n'), { pieces, tail, tokens } = split(text);
    this.#tail = tail;
    this.#known = { blocks: pieces, front: frontOf(text) };
    const whole = shapes(tokens), read = new Map<string, Node>();
    const nodes: Node[] = [];
    let k = 0, after = 0;
    for (const p of pieces) {
      const id = this.#next++;
      const says = p.definition ? null : whole[k++]!, key = `${says}\0${p.text}`;
      const n = read.get(key) ?? this.#read.get(key) ?? this.#node(p, says);
      read.set(key, n);
      const node = n.type.create({ ...n.attrs, origin: id }, n.content);
      this.#origins.set(id, { ...p, node, after, apart: n.type.name === 'table' && mend(p.text) !== null });
      nodes.push(node);
      after = id;
    }
    this.#read = read;
    const doc = this.schema.nodes.doc!.create(null, nodes.length ? nodes : [this.schema.nodes.paragraph!.create()]);
    this.#saved = { doc, text: source, blocks: pieces.length ? pieces.map((p) => p.text) : [''] };
    return doc;
  }

  /** A block as it looks, when it would come back as it is; else its markdown. */
  #node(p: Piece, whole: string | null): Node {
    const s = this.schema;
    if (whole !== null && !defines(p.text)) {
      try {
        // a link to a definition elsewhere in the text is one only there
        if (shape(tokenize(p.text)) === whole) {
          const mended = s.nodes.table ? mend(p.text) : null;
          const [n, ...more] = readBlocks(s, mended ?? p.text);
          if (n && !more.length && shape(tokenize(writeBlock(n, { style: styleOf(p.text) }))) === (mended === null ? whole : shape(tokenize(mended)))) return n;
        }
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
      }
    }
    return s.nodes.markdown!.create(null, p.text ? [s.text(p.text)] : []);
  }

  /** The markdown of `doc`: this text's, edited. */
  save(doc: Node): string {
    if (this.#saved?.doc === doc) return this.#saved.text;
    return this.#write(doc).text;
  }

  /** The markdown of `content`, a part of this text that is copied: a block that is whole as it was written. */
  copy(content: Fragment): string {
    const [saved, origins, known] = [this.#saved, new Map(this.#origins), this.#known];
    const { text } = this.#write(this.schema.nodes.doc!.create(null, content));
    [this.#saved, this.#origins, this.#known] = [saved, origins, known];
    return text.replace(/\s+$/, '');
  }

  #write(doc: Node): { doc: Node; text: string; blocks: string[] } {
    const nodes = doc.children;
    const definitions = nodes.filter((n) => n.type.name === 'markdown').flatMap(definitionsOf).join('\n\n');
    const from = (n: Node) => this.#origins.get(n.attrs.origin as number);
    const styleFor = (n: Node) => { const o = from(n); return o ? styleOf(o.text) : DEFAULT; };
    interface Out extends Written { node: Node; anew: boolean }
    const out: Out[] = [], of: Array<Out | undefined> = [];
    let before = 0;
    for (const [i, n] of nodes.entries()) {
      const o = from(n);
      const kept = !!o && !o.apart && n.eq(o.node);
      const text = kept ? o.text : writeBlock(n, { style: styleFor(n), definitions });
      if (!text) continue;
      // the blank lines that were between the two, where both are still neighbors
      of[i] = { gap: o && o.after === before ? o.gap : out.length ? '\n\n' : '', text, node: n, anew: !kept };
      out.push(of[i]);
      before = (n.attrs.origin as number | null) ?? -1;
    }
    const write = (p: Out, style = styleFor(p.node)) => { p.text = writeBlock(p.node, { style, definitions }); p.anew = true; };
    // two lists of a kind in a row would be one: the second gets another marker
    const markOf = (p: Out | undefined, end: boolean): string => {
      if (!p || !(isList(p.node) || p.node.type.name === 'markdown')) return '';
      return /^ {0,3}(?:([-*+])|\d+([.)]))(?=\s|$)/.exec(alone(p.node, p.text).at(end ? -1 : 0)?.text ?? '')?.slice(1).join('') ?? '';
    };
    const turned = (p: Out, taken: string[]) => {
      const free = (all: string[], own: string) => (taken.includes(own) ? all.find((m) => !taken.includes(m)) ?? own : own);
      const style = styleFor(p.node);
      write(p, { ...style, bullet: free(['-', '*', '+'], style.bullet) as Style['bullet'], ordered: free(['.', ')'], style.ordered) as Style['ordered'] });
    };
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1]!, b = out[i]!;
      const mark = markOf(a, true);
      if (!mark || mark !== markOf(b, false) || (from(b.node)?.after === a.node.attrs.origin && !a.anew && !b.anew)) continue;
      // what is shown as markdown stays as it is
      if (isList(b.node)) turned(b, [mark]);
      else if (isList(a.node)) turned(a, [mark, markOf(out[i - 2], true)]);
    }
    const join = (from = 0, to = out.length) => out.slice(from, to).map((p, i) => (i || !from ? p.gap : '') + p.text).join('');
    // the blocks have to be the ones on the screen: where two would run together, they are written anew, a blank line between
    let text = join(), right = false;
    for (let tries = 0; tries <= out.length; tries++) {
      const [lo, hi] = this.#differs(out, text);
      const want = out.slice(lo, hi).flatMap((p, k) => alone(p.node, p.text).map((x) => ({ text: x.text, i: lo + k })));
      const got = lo < hi ? split(join(lo, hi), !lo).pieces : [];
      const at = want.findIndex((w, k) => got[k]?.text !== w.text);
      right = at < 0 && got.length === want.length;
      if (right) break;
      const i = at < 0 ? hi - 1 : want[at]!.i;
      const pair = [out[i - 1], out[i], out[i + 1]].filter((p): p is Out => !!p);
      let changed = false;
      for (const p of pair) {
        if (p !== out[0] && p.gap.length < 2) { p.gap = '\n\n'; changed = true; }
        if (!p.anew && p.node.type.name !== 'markdown') { write(p); changed = true; }
      }
      if (!changed) break;
      text = join();
    }
    this.#known = right ? { blocks: out.map(({ gap, text }) => ({ gap, text })), front: frontOf(text) } : null;
    if (out.length) text += this.#tail;
    if (this.#crlf) text = text.replace(/\n/g, '\r\n');
    const blocks = nodes.map((_, i) => of[i]?.text ?? '');
    for (const p of out) {
      const o = from(p.node);
      if (o?.apart) this.#origins.set(p.node.attrs.origin as number, { ...o, text: p.text, node: p.node, apart: false });
    }
    return this.#saved = { doc, text, blocks };
  }

  /**
   * The blocks of `out`, from one to before another, that have to be read to know that the text is read as `out` says: where
   * it differs from the one that is known, and one block on either side. A block ends where the next begins, and what is
   * read after that does not depend on what came before it (link definitions change no blocks).
   */
  #differs(out: readonly Written[], text: string): [number, number] {
    // what stands before a text is found by looking at the whole of it
    if (!this.#known || this.#known.front !== frontOf(text)) return [0, out.length];
    const was = this.#known.blocks;
    const same = (a: Written, b: Written) => a.text === b.text && a.gap === b.gap;
    const most = Math.min(was.length, out.length);
    let head = 0, foot = 0;
    while (head < most && same(was[head]!, out[head]!)) head++;
    if (head === out.length && head === was.length) return [0, 0];
    while (foot < most - head && same(was[was.length - 1 - foot]!, out[out.length - 1 - foot]!)) foot++;
    return [Math.max(0, head - 1), Math.min(out.length, out.length - foot + 1)];
  }

  /**
   * `value`, set from outside, as steps of `tr`, whose document is this text as it was: what differs changes, and a
   * cursor stays with the words it is in. An empty line, or a space at the end of one, that a writer has just made stays
   * too, although `value` cannot have it; but when all of the text goes, as in a form that was sent, nothing stays.
   */
  update(tr: Transform, value: string): void {
    const { doc } = tr;
    const texts = (this.#saved?.doc === doc && this.#saved.blocks) || this.#write(doc).blocks;
    const olds = doc.children, next = this.open(value), whole = this.#saved!.blocks!;
    if (!value.trim() && texts.some((t) => t)) {
      tr.replaceWith(0, doc.content.size, next.content);
      this.is(tr.doc, value);
      return;
    }
    const unsaid = (i: number) => !texts[i] && texts.some((t) => t);
    const news = next.children;
    // a block is the same when its markdown is, and it is shown the same way
    const key = (text: string | undefined, n: Node, i: number) => (text ? `${n.type.name === 'markdown'}${text}` : `\0${i}`);
    const keys = { olds: olds.map((n, i) => key(texts[i], n, i)), news: news.map((n, i) => key(whole[i], n, -1 - i)) };
    const steps = align(olds, news, keys, unsaid);
    patch(tr, doc.content.size, olds, news, steps, keys);
    // the blocks on the screen now stand for the new text's. One without an origin, or with that of the block it was split from, gets one
    const ids = new Set<number>();
    let at = 0, x = 0, before = 0;
    for (const s of steps) {
      if (s.now === null && !s.stays) continue;
      const node = tr.doc.child(x++), pos = at;
      at += node.nodeSize;
      if (s.now === null) continue;
      const fresh = news[s.now]!.attrs.origin as number | null, origin = this.#origins.get(fresh!);
      if (fresh === null || !origin) continue;
      let id = node.attrs.origin as number | null;
      if (id === null || ids.has(id)) tr.setNodeAttribute(pos, 'origin', id = fresh);
      ids.add(id);
      this.#origins.set(id, { ...origin, node: tr.doc.child(x - 1), after: before });
      before = id;
    }
    // what never got on the screen
    for (const n of next.children) if (!ids.has(n.attrs.origin as number)) this.#origins.delete(n.attrs.origin as number);
    this.is(tr.doc, value);
  }

  /** Where the position `pos` of `doc`, which is `source` in markdown, is in that. */
  offsetOf(doc: Node, source: string, pos: number): number {
    return offsetOf(doc, source, this.#markdownOf, pos);
  }

  /** The position in `doc` of the place `offset` in `source`. */
  posOf(doc: Node, source: string, offset: number): number {
    return posOf(doc, source, this.#markdownOf, offset);
  }

  #markdownOf = (n: Node): string => {
    const o = this.#origins.get(n.attrs.origin as number);
    return o && n.eq(o.node) ? o.text : writeBlock(n, { style: o ? styleOf(o.text) : DEFAULT });
  };

  /** Whether a table in it came apart (cells.ts), and is shown mended. */
  get apart(): boolean {
    return [...this.#origins.values()].some((o) => o.apart);
  }

  /** The markdown of `doc` with such tables mended. */
  mended(doc: Node): string {
    return this.#write(doc).text;
  }

  /** What is known of the text now, to come back to (back()). */
  kept(): Kept {
    return { origins: new Map(this.#origins), tail: this.#tail, crlf: this.#crlf, saved: this.#saved, known: this.#known };
  }

  /** `doc` is the text that it was when `kept` was kept, as after an undo: written as it was then. */
  back(kept: Kept, doc: Node): void {
    this.#origins = new Map(kept.origins);
    this.#tail = kept.tail;
    this.#crlf = kept.crlf;
    this.#saved = kept.saved && { ...kept.saved, doc };
    this.#known = kept.known;
  }

  /** Whatever `doc` would be written as, it is `source` now (after update()). */
  is(doc: Node, source: string): void {
    this.#saved = { doc, text: source, blocks: null };
  }
}
