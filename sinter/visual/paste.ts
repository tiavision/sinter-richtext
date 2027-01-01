// Text that is pasted and is markdown, such as one copied from a chat or a README: read as such.
import { DOMParser, DOMSerializer, Fragment, Slice, type Node, type Schema } from 'prosemirror-model';
import { split } from './document.js';
import { readBlocks, Unsupported } from './read.js';
import { levelOf, schemaFor, type RtFormat } from './schema.js';

/** What a line of text can begin with, or have in it, that is no text; each counts only where the text may have it. */
const SIGNS: Array<[RtFormat, RegExp]> = [
  ['heading', /^ {0,3}#{1,6} +\S/m],
  ['taskList', /^\s*[-*+] \[[ xX]\] +\S/m],
  ['bulletList', /^\s*[-*+] +[^\s\-*+]/m],
  // one alone is a date: "24. December"
  ['orderedList', /^ *\d{1,9}[.)] +\S.*\n(?:\s*\n)?(?:\s+\S.*\n)* *\d{1,9}[.)] +\S/m],
  ['quote', /^ {0,3}> +\S/m],
  ['codeBlock', /^ {0,3}(`{3,}|~{3,})[^`\n]*\n[^]*?^ {0,3}\1/m],
  ['table', /^ *\|?.*\|.*\n *\|? *:?-+:? *(?:\| *:?-+:? *)+\|? *$/m],
  ['bold', /(?:^|[^\\*\w])(\*\*|__)(?=[^\s*_])[^\n]*?[^\s*_\\]\1(?![\w*])/m],
  ['strikethrough', /(?:^|[^\\~\w])~~(?=[^\s~])[^\n]*?[^\s~\\]~~(?![\w~])/m],
  ['code', /(?:^|[^\\`\w])`[^`\n]+`(?![`\w])/m],
  ['link', /(?:^|[^\\!\]\w])\[[^\]\n]+\]\((?:https?:\/\/|mailto:|tel:|\/|#)[^\s)]*\)/m],
];

/** Whether `text` clearly is markdown, as far as a text of `s` can have what it says. */
export const isMarkdown = (text: string, s: Schema): boolean => SIGNS.some(([format, sign]) => has(s, format) && sign.test(text));

const NODE: Partial<Record<RtFormat, string>> = { bulletList: 'bullet_list', taskList: 'bullet_list', orderedList: 'ordered_list', codeBlock: 'code_block' };
const has = (s: Schema, format: RtFormat) => { const name = NODE[format] ?? format; return !!(s.nodes[name] ?? s.marks[name]); };

/** Whether the HTML beside a text says nothing of how it looks: an editor of code colors its lines, and has no headings. */
export const saysNothing = (html: string): boolean => !/<(?:h[1-6]|p|ul|ol|li|table|td|blockquote|pre|code|strong|b|em|i|s|del|a|img|hr)\b/i.test(html);

/** Blocks from the markdown `source` for a text of `s`: what it cannot have comes in without that, as from a page. */
export function fromMarkdown(s: Schema, source: string): Node[] {
  const text = source.replace(/\r\n?/g, '\n');
  try {
    return readBlocks(s, text).map((n) => leveled(s, n));
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e;
  }
  return split(text).pieces.flatMap((p): Node[] => {
    try {
      return readBlocks(s, p.text).map((n) => leveled(s, n));
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
    }
    try {
      const full = schemaFor();
      const el = document.createElement('div');
      el.append(DOMSerializer.fromSchema(full).serializeFragment(Fragment.from(readBlocks(full, p.text))));
      return DOMParser.fromSchema(s).parse(el).children.filter((n) => n.content.size || n.isLeaf);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
    }
    // HTML
    return [s.nodes.markdown!.create(null, s.text(p.text))];
  });
}

/** With the headings the text may have. */
function leveled(s: Schema, n: Node): Node {
  if (n.type.name === 'heading') return n.type.create({ ...n.attrs, level: levelOf(s, n.attrs.level as number) }, n.content);
  return n.isTextblock || n.isLeaf ? n : n.copy(Fragment.from(n.children.map((c) => leveled(s, c))));
}

/** The blocks as a paste: the first and the last join the lines they are put between, where they can. */
export const asSlice = (nodes: Node[]): Slice => Slice.maxOpen(Fragment.from(nodes), false);

const LEVEL = /mso-list:[^;]*\blevel(\d+)/i, NUMBER = /^\s*\(?(?:(\d+)|[a-z]{1,5})[.)]/i;
/** Word writes the items of its lists as paragraphs, each with its level and its bullet or number as text: made into lists. */
export function wordLists(dom: ParentNode): void {
  const levelOf = (el: Element | null) => (el?.tagName === 'P' ? +(LEVEL.exec((el as HTMLElement).dataset.rtStyle ?? '')?.[1] ?? 0) : 0);
  /** the lists that are open, outermost first */
  let open: HTMLElement[] = [], last: Element | null = null;
  for (const p of dom.querySelectorAll<HTMLElement>('p[data-rt-style]')) {
    const level = levelOf(p);
    if (!level) continue;
    const signs = [...p.querySelectorAll<HTMLElement>('[data-rt-style]')].filter((e) => /mso-list:\s*ignore/i.test(e.dataset.rtStyle!));
    const number = NUMBER.exec(signs[0]?.textContent ?? '');
    for (const e of signs) e.remove();
    if (!last || p.previousElementSibling !== last) open = [];
    open.length = Math.min(open.length, level);
    const tag = number ? 'OL' : 'UL';
    // as deep as it is, but never more than one in the item before
    if (open.length === level && open[level - 1]!.tagName !== tag) open.pop();
    if (open.length < level) {
      const list = p.ownerDocument.createElement(tag);
      if (number?.[1] && number[1] !== '1') list.setAttribute('start', number[1]);
      const within = open.at(-1)?.lastElementChild;
      if (within) within.append(list); else p.before(list);
      open.push(list);
    }
    const item = p.ownerDocument.createElement('li');
    open.at(-1)!.append(item);
    item.append(p);
    last = open[0]!;
  }
}
