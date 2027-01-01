// What the buttons and keys of <rt-visual> do, as ProseMirror commands over the document of schema.ts.
import { lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { Fragment, Slice, type Mark, type MarkType, type Node, type NodeType, type ResolvedPos, type Schema } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { AllSelection, NodeSelection, Selection, TextSelection, Plugin, type Command, type EditorState } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { canJoin, findWrapping } from 'prosemirror-transform';
import { pictureOf, sized } from './picture.js';
import type { RtLanguage } from '../sinter.types.js';
import { address } from './address.js';
import { levelOf } from './schema.js';
import { cellAt, change, topPlace } from './table.js';
import { firstOf } from './write.js';

/** The innermost list a position is in, and its item. */
export function listAt(at: ResolvedPos): { list: Node; pos: number; item: Node; itemPos: number } | undefined {
  for (let d = at.depth; d > 0; d--) if (at.node(d).type.name === 'list_item') return { list: at.node(d - 1), pos: at.before(d - 1), item: at.node(d), itemPos: at.before(d) };
  return undefined;
}

/** Runs `steps` one after the other, as one change; false (and nothing done) when none applies. */
const chain = (...steps: Command[]): Command => (state, dispatch, view) => {
  const tr = state.tr;
  let now: EditorState = state, any = false;
  for (const step of steps) {
    any = step(now, (t) => {
      for (const s of t.steps) tr.step(s);
      tr.setSelection(Selection.fromJSON(tr.doc, t.selection.toJSON()));
      now = now.apply(t);
    }, view) || any;
  }
  if (any) dispatch?.(tr.scrollIntoView());
  return any;
};
const repeat = (step: Command): Command => (state, dispatch, view) => {
  const steps = [];
  let now = state;
  for (let i = 0; i < 50 && step(now, (t) => { now = now.apply(t); }); i++) steps.push(step);
  return steps.length ? chain(...steps)(state, dispatch, view) : false;
};

/** line breaks in the lines selected are spaces */
const oneLine: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  const tr = state.tr;
  state.doc.nodesBetween(state.doc.resolve(from).start(), state.doc.resolve(to).end(), (n, pos) => {
    if (n.type.name === 'hard_break') tr.replaceWith(pos, pos + 1, state.schema.text(' '));
  });
  if (!tr.docChanged) return false;
  dispatch?.(tr);
  return true;
};

/** `p`, `1`–`6` (a heading) or `code`, for the lines selected. */
export function setStyle(s: Schema, value: string): Command {
  const type = value === 'p' ? s.nodes.paragraph! : value === 'code' ? s.nodes.code_block : s.nodes.heading;
  if (!type) return () => false;
  const set = setBlockType(type, type.name === 'heading' ? { level: levelOf(s, Number(value)) } : null);
  // a heading stands on its own: out of the list first
  return type.name === 'heading' ? chain(oneLine, repeat(liftListItem(s.nodes.list_item ?? s.nodes.paragraph!)), set) : set;
}

/** The language among `all` that `info` names, what stands after the ``` of a block. */
export const languageOf = (info: string, all: RtLanguage[] = []): RtLanguage | undefined => {
  const word = /^[^\s,{]*/.exec(info)![0].toLowerCase();
  return word ? all.find((l) => l.value.toLowerCase() === word || l.also?.includes(word)) : undefined;
};

/** Enter after the name of a language that is all a block of code has, as after ```js: it is the block's. */
export const nameLanguage = (all: RtLanguage[] | undefined): Command => ({ selection: { $from, empty }, tr }, dispatch) => {
  const pre = $from.parent, text = pre.textContent;
  if (!empty || pre.type.name !== 'code_block' || pre.attrs.info || $from.parentOffset !== text.length || text.includes('\n')) return false;
  const lang = languageOf(text, all);
  if (!lang || /[\s,{]/.test(text)) return false;
  dispatch?.(tr.delete($from.start(), $from.pos).setNodeMarkup($from.before(), null, { ...pre.attrs, info: text }));
  return true;
};

/** Enter right after typed backticks that made a block of code: it ended their line, and is no empty line in the code. */
export const endFence: Command = (state, dispatch) => {
  const { $from } = state.selection, made = state.plugins.find((p) => (p.spec as { isInputRules?: boolean }).isInputRules)?.getState(state) as unknown;
  if (!made || $from.parent.type.name !== 'code_block' || $from.parent.content.size) return false;
  dispatch?.(state.tr.setSelection(state.selection));
  return true;
};

/** Where the selection starts in the text: with everything selected (Ctrl+A), in the first line. */
const startOf = ({ selection, doc }: EditorState): ResolvedPos => (selection instanceof AllSelection ? Selection.atStart(doc).$from : selection.$from);

/** everything selected, as a selection of its lines */
const lines: Command = (state, dispatch) => {
  if (!(state.selection instanceof AllSelection)) return false;
  dispatch?.(state.tr.setSelection(TextSelection.between(Selection.atStart(state.doc).$from, Selection.atEnd(state.doc).$to)));
  return true;
};

/** Lines and lists selected together: one list of all of them, not lists in the items of another. */
function gather(s: Schema, type: NodeType, task: boolean): Command {
  return (state, dispatch) => {
    const range = state.selection.$from.blockRange(state.selection.$to);
    // the lines of one item and the list below them stay as they are
    if (!range || range.parent.type === s.nodes.list_item) return false;
    const blocks = range.parent.children.slice(range.startIndex, range.endIndex);
    const isList = (n: Node) => n.type === s.nodes.bullet_list || n.type === s.nodes.ordered_list;
    const isLine = (n: Node) => n.type === s.nodes.paragraph || n.type === s.nodes.heading;
    if (!blocks.some(isList) || !blocks.some((n) => isLine(n) && n.content.size) || !blocks.every((n) => isList(n) || isLine(n))) return false;
    const checked = task ? false : null;
    const items = blocks.flatMap((n) => (isList(n)
      ? n.children.map((i) => i.type.create({ ...i.attrs, checked: task ? i.attrs.checked ?? false : null }, i.content))
      // an empty line between them is no item
      : n.content.size ? [s.nodes.list_item!.create({ checked }, s.nodes.paragraph!.create(null, n.content))] : []));
    const list = type.create({ tight: blocks.filter(isList).every((n) => n.attrs.tight as boolean) }, items);
    const tr = state.tr.replaceWith(range.start, range.end, list);
    dispatch?.(tr.setSelection(TextSelection.between(tr.doc.resolve(range.start + 1), tr.doc.resolve(range.start + list.nodeSize - 1))).scrollIntoView());
    return true;
  };
}

export function toggleList(s: Schema, kind: 'bulletList' | 'orderedList' | 'taskList'): Command {
  const type: NodeType | undefined = s.nodes[kind === 'orderedList' ? 'ordered_list' : 'bullet_list'];
  const task = kind === 'taskList';
  if (!type) return () => false;
  const boxes: Command = (state, dispatch) => {
    const at = listAt(state.selection.$from);
    if (!at) return false;
    const tr = state.tr;
    at.list.forEach((item, offset) => {
      if ((item.attrs.checked === null) === task) tr.setNodeMarkup(at.pos + 1 + offset, null, { ...item.attrs, checked: task ? false : null });
    });
    if (!tr.docChanged) return false;
    dispatch?.(tr);
    return true;
  };
  return (state, dispatch, view) => {
    const at = listAt(startOf(state));
    if (gather(s, type, task)(state, dispatch)) return true;
    if (!at) return chain(setBlockType(s.nodes.paragraph!), wrapInList(type), boxes)(state, dispatch, view);
    if (at.list.type === type && (at.item.attrs.checked !== null) === task) return chain(lines, liftListItem(s.nodes.list_item!))(state, dispatch, view);
    const convert: Command = (st, d) => {
      if (at.list.type === type) return false;
      d?.(st.tr.setNodeMarkup(at.pos, type, { tight: at.list.attrs.tight, origin: at.list.attrs.origin }));
      return true;
    };
    return chain(lines, convert, boxes)(state, dispatch, view);
  };
}

export function toggleQuote(s: Schema): Command {
  if (!s.nodes.quote) return () => false;
  return (state, dispatch, view) => {
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === s.nodes.quote) return lift(state, dispatch, view);
    return wrapIn(s.nodes.quote!)(state, dispatch, view);
  };
}

export function insertDivider(s: Schema): Command {
  return (state, dispatch) => {
    if (!s.nodes.divider) return false;
    const { $from } = state.selection;
    const here = $from.parent;
    if (here.type.spec.code) return false;
    if (cellAt(state)) return insertNodes([s.nodes.divider.create()], true)(state, dispatch);
    const empty = here.type.name === 'paragraph' && !here.content.size;
    const at = empty ? $from.before() : $from.after();
    const line = s.nodes.divider.create();
    const tr = empty ? state.tr.replaceWith(at, $from.after(), line) : state.tr.insert(at, line);
    const after = tr.doc.resolve(at + 1);
    if (!after.nodeAfter?.isTextblock) tr.insert(at + 1, s.nodes.paragraph!.create());
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))).scrollIntoView());
    return true;
  };
}

/** On all of what is selected, unless all of it has it. */
export const mark = (s: Schema, name: string): Command => (s.marks[name] ? toggleMark(s.marks[name], null, { removeWhenPresent: false }) : () => false);

/** The right arrow at the end of a line that ends in code: what is typed next is none. */
export const afterCode: Command = (state, dispatch) => {
  const { $from, empty } = state.selection, code = state.schema.marks.code;
  if (!empty || !code || $from.parentOffset !== $from.parent.content.size || !code.isInSet(state.storedMarks ?? $from.marks())) return false;
  dispatch?.(state.tr.removeStoredMark(code));
  return true;
};

/** Enter over a selection of whole blocks: an empty paragraph in their place (ProseMirror's own Enter throws there). */
export const replaceBlocks: Command = (state, dispatch) => {
  if (!(state.selection instanceof TextSelection) || state.selection.empty) return false;
  const tr = state.tr.deleteSelection();
  if (tr.selection.$from.depth) return false;
  const at = tr.selection.from;
  tr.insert(at, state.schema.nodes.paragraph!.create());
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
};

/** Enter at the end of a code block whose last line is empty: a paragraph after it. */
export const leaveCode: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'code_block' || $from.parentOffset !== $from.parent.content.size || !$from.parent.textContent.endsWith('\n')) return false;
  const after = $from.after() - 1;
  const tr = state.tr.delete($from.pos - 1, $from.pos).insert(after, state.schema.nodes.paragraph!.create());
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  return true;
};

/** Tab in a list: the item goes in, where it can; the key does not leave the text from the ones that cannot. */
export const sink = (li: NodeType): Command => (state, dispatch, view) => sinkListItem(li)(state, dispatch, view) || !!listAt(state.selection.$from);

/** Backspace at the start: a heading or a code block is text again, an item leaves its list. */
export const plainAtStart: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset) return false;
  const s = state.schema, type = $from.parent.type.name;
  if (type === 'heading' || (type === 'code_block' && !$from.parent.textContent.includes('\n'))) return setBlockType(s.nodes.paragraph!)(state, dispatch, view);
  const at = listAt($from);
  if (!at || at.item.firstChild !== $from.parent) return false;
  if (at.item.attrs.checked !== null) {
    dispatch?.(state.tr.setNodeMarkup(at.itemPos, null, { ...at.item.attrs, checked: null }));
    return true;
  }
  return at.list.firstChild === at.item ? liftListItem(s.nodes.list_item!)(state, dispatch, view) : false;
};

/** The items, or the lines, selected (or the one the cursor is in) before the one above them, or after the one below; in a table its row. */
export const move = (by: 1 | -1): Command => (state, dispatch) => {
  if (cellAt(state)) return change(by < 0 ? 'rowUp' : 'rowDown')(state, dispatch);
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, (n) => n.type.name === 'bullet_list' || n.type.name === 'ordered_list') ?? $from.blockRange($to);
  const other = range?.parent.maybeChild(by < 0 ? range.startIndex - 1 : range.endIndex);
  if (!range || !other) return false;
  // the other one goes to the other side, so that what is selected stays so
  const tr = state.tr, size = other.nodeSize;
  if (by < 0) tr.delete(range.start - size, range.start).insert(range.end - size, other);
  else tr.delete(range.end, range.end + size).insert(range.start, other);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** The link the selection is in, all of it. */
export function linkAt(state: EditorState): { from: number; to: number; href: string; title: string | null } | undefined {
  const type = state.schema.marks.link;
  const { selection } = state;
  const { $from, empty } = selection;
  const parent = $from.parent;
  if (!type || !parent.isTextblock || !parent.childCount) return undefined;
  // the text the selection starts in; for a cursor at the end of a link, the link before it
  let index = $from.index();
  if (index >= parent.childCount || (empty && $from.textOffset === 0 && index > 0 && !type.isInSet(parent.child(index).marks))) index--;
  const m = type.isInSet(parent.child(index).marks);
  if (!m) return undefined;
  let start = index, end = index + 1;
  while (start > 0 && m.isInSet(parent.child(start - 1).marks)) start--;
  while (end < parent.childCount && m.isInSet(parent.child(end).marks)) end++;
  let from = $from.start();
  for (let i = 0; i < start; i++) from += parent.child(i).nodeSize;
  let to = from;
  for (let i = start; i < end; i++) to += parent.child(i).nodeSize;
  return selection.to <= to ? { from, to, href: m.attrs.href as string, title: m.attrs.title as string | null } : undefined;
}

/** The text a link has or would get: the link's the selection is in, or what is selected; undefined where it is not text alone. */
export function linkText(state: EditorState): string | undefined {
  const { from, to } = linkAt(state) ?? state.selection;
  if (!state.doc.resolve(from).sameParent(state.doc.resolve(to))) return undefined;
  let text: string | undefined = '';
  state.doc.nodesBetween(from, to, (n, pos) => {
    if (n.isText) text = text === undefined ? undefined : text + n.text!.slice(Math.max(0, from - pos), to - pos);
    else if (n.isInline) text = undefined;
  });
  return text;
}

/**
 * Links the link the selection is in, or what is selected, or `name` put in at the cursor. With a `text` that is
 * another than the one there, it stands in its place.
 */
export function setLink(href: string, name: string, text = ''): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.link;
    const { selection } = state;
    if (!type || !selection.$from.parent.inlineContent || selection.$from.parent.type.spec.code) return false;
    const link = linkAt(state);
    const m = type.create({ href, title: link?.title ?? null });
    const tr = state.tr;
    const { from, to } = link ?? selection;
    if (from === to || (text && text !== linkText(state))) {
      const marks = from === to ? selection.$from.marks() : state.doc.nodeAt(from)!.marks.filter((x) => x.type.name !== 'wrap');
      const put = text || name;
      tr.replaceWith(from, to, state.schema.text(put, m.addToSet(marks)));
      tr.setSelection(TextSelection.create(tr.doc, from + put.length));
    } else tr.removeMark(from, to, type).addMark(from, to, m);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** The picture that is selected. */
export const imageAt = ({ selection }: EditorState): Node | undefined => (selection instanceof NodeSelection && selection.node.type.name === 'image' ? selection.node : undefined);

const setAlt = (change: (now: ReturnType<typeof pictureOf>) => string): Command => (state, dispatch) => {
  const image = imageAt(state);
  if (!image) return false;
  dispatch?.(state.tr.setNodeAttribute(state.selection.from, 'alt', change(pictureOf(image.attrs.alt as string))));
  return true;
};

/** What the picture selected shows, in words. */
export const describe = (says: string): Command => setAlt((now) => sized(says, now.size));

/** How wide the picture selected is shown, in pixels; `null` is its own size. */
export const setWidth = (width: number | null): Command => setAlt((now) => sized(now.says, width));

export const unlink: Command = (state, dispatch) => {
  const link = linkAt(state);
  if (!link) return false;
  dispatch?.(state.tr.removeMark(link.from, link.to, state.schema.marks.link!));
  return true;
};

/** Puts `nodes` (read from markdown) in at the cursor: within the line where they are one, else as blocks of their own. */
export function insertNodes(nodes: Node[], block: boolean): Command {
  return (state, dispatch) => {
    // in the last of the cells selected
    const selection = state.selection instanceof CellSelection ? TextSelection.near(state.selection.$head) : state.selection;
    const { $from } = selection;
    const tr = state.tr;
    const only = nodes.length === 1 && nodes[0]!.type.name === 'paragraph' ? nodes[0]! : null;
    if (only && !block && $from.parent.inlineContent) {
      // a link over selected words links them
      const link = only.childCount === 1 ? only.firstChild!.marks.find((m) => m.type.name === 'link') : undefined;
      if (link && !selection.empty) return setLink(link.attrs.href as string, '')(state, dispatch);
      tr.replaceWith(selection.from, selection.to, only.content);
      tr.setSelection(TextSelection.near(tr.doc.resolve(selection.from + only.content.size), -1));
      dispatch?.(tr.scrollIntoView());
      return true;
    }
    // a table is in nothing else, and has no blocks in it
    const top = cellAt(state) || nodes.some((n) => n.type.name === 'table') ? topPlace(state) : null;
    // where a block may stand: instead of an empty line, before or after the line the cursor is in, or between its halves
    if (!top && !selection.empty) tr.deleteSelection();
    const at = tr.selection.$from;
    let from = tr.selection.from, to = from;
    if (top) [from, to] = top;
    else if (at.parent.isTextblock) {
      if (!at.parent.content.size && at.parent.type.name === 'paragraph') { from = at.before(); to = at.after(); }
      else if (at.parentOffset === at.parent.content.size || at.parent.type.spec.code) from = to = at.after();
      else if (!at.parentOffset) from = to = at.before();
      else { tr.split(from); from = to = from + 1; }
    }
    tr.replace(from, to, new Slice(Fragment.from(nodes), 0, 0));
    let end = from;
    for (const n of nodes) end += n.nodeSize;
    if (end >= tr.doc.content.size && !nodes[nodes.length - 1]!.isTextblock) tr.insert(end, state.schema.nodes.paragraph!.create());
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), nodes[nodes.length - 1]!.isTextblock ? -1 : 1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * `**bold**` and the like, once its last sign is typed. The signs stand at the edges of words, so that 2*3*4, snake_case
 * and an address stay as they are.
 */
function between(type: MarkType, sign: string, inner: string): InputRule {
  const s = sign.replace(/\*/g, '\\*'), n = sign.length;
  return new InputRule(new RegExp(`(^|[\\s([{"'„“”‚‘’«»–—\\-*_~])${s}(${inner})${s}$`), (state, m, start, end) => {
    const before = m[1]!.length;
    // (what was typed last is not in the text yet; a word composed is)
    const open = start + before, close = end - (n - (m[0].length - (end - start)));
    // `**a*`: the bold is still being written
    if (m[1] === sign[0] || state.doc.rangeHasMark(open, close, type)) return null;
    const tr = state.tr;
    if (close < end) tr.delete(close, end);
    return tr.addMark(open + n, close, type.create()).delete(open, open + n).removeStoredMark(type);
  }, { inCodeMark: false });
}

const ADDRESS = '(?:https?:\\/\\/|www\\.)\\S+|[^\\s@:/]+@[\\w-]+(?:\\.[\\w-]+)+';
/** The address a word in the text is, without the sign after it: `www.` leads to http://, as the page makes it. */
function wordAddress(word: string, complete: boolean): { text: string; href: string } | undefined {
  if (!new RegExp(`^(?:${ADDRESS})$`).test(word)) return undefined;
  const text = word.replace(/[.,;:!?)]+$/, '');
  const href = /^www\./i.test(text) ? `http://${text}` : address(text, complete);
  return href ? { text, href } : undefined;
}

/** Before Enter: the address one has just typed becomes a link. Never the key's own doing. */
export const linkBefore = (complete: boolean): Command => (state, dispatch) => {
  const { $from, empty } = state.selection, { link, code } = state.schema.marks;
  if (!empty || !link || $from.parent.type.spec.code || !$from.parent.inlineContent) return false;
  const word = /\S+$/.exec($from.parent.textBetween(0, $from.parentOffset, null, ' '))?.[0] ?? '';
  const own = wordAddress(word, complete), from = $from.pos - word.length;
  if (own && !state.doc.rangeHasMark(from, $from.pos, link) && !(code && state.doc.rangeHasMark(from, $from.pos, code))) dispatch?.(state.tr.addMark(from, from + own.text.length, link.create({ href: own.href })));
  return false;
};

/** An address pasted on its own: a link that says where it leads. */
export const pasteLink = (word: string, complete: boolean): Command => (state, dispatch) => {
  const own = wordAddress(word, complete), { $from, empty } = state.selection;
  if (!own || own.text !== word || !empty || linkAt(state) || state.schema.marks.code?.isInSet(state.storedMarks ?? $from.marks())) return false;
  // the rest of a word around it: a part of something else
  if (/\S$/.test($from.parent.textBetween(0, $from.parentOffset, null, ' ')) && !/[(\[{"'„“‚‘«<]$/.test($from.parent.textBetween(0, $from.parentOffset, null, ' '))) return false;
  return setLink(own.href, word)(state, dispatch);
};

/** What typing does by itself: a list from `- `, a heading from `# `, bold from `**…**`, a link from an address. */
export function rules(s: Schema, complete: boolean, tasks = true): Plugin {
  const { bullet_list: ul, ordered_list: ol, quote, heading, code_block: pre, list_item: li, divider } = s.nodes;
  const list: InputRule[] = [];
  if (ul) list.push(wrappingInputRule(/^\s*[-•*+]\s$/, ul));
  if (ol) list.push(wrappingInputRule(/^(\d{1,9})[.)]\s$/, ol, (m) => ({ start: +m[1]! }), (m, n) => n.childCount + (n.attrs.start as number) === +m[1]!));
  if (li && ul && tasks) {
    // `[ ] ` at the start of an item makes it a task, and at the start of a line an item too
    list.push(new InputRule(/^\[([ xX]?)\]\s$/, (state, m, from, to) => {
      const { $from } = state.selection, at = listAt($from), checked = /x/i.test(m[1]!);
      if (at) return at.item.firstChild === $from.parent ? state.tr.delete(from, to).setNodeMarkup(at.itemPos, null, { ...at.item.attrs, checked }) : null;
      if ($from.parent.type !== s.nodes.paragraph) return null;
      const tr = state.tr.delete(from, to), range = tr.doc.resolve(from).blockRange(), wrap = range && findWrapping(range, ul);
      if (!range || !wrap) return null;
      tr.wrap(range, wrap).setNodeMarkup(range.start + 1, null, { checked });
      // the next one of the list before it
      if (tr.doc.resolve(range.start).nodeBefore?.type === ul && canJoin(tr.doc, range.start)) tr.join(range.start);
      return tr;
    }));
  }
  if (quote) list.push(wrappingInputRule(/^\s*>\s$/, quote));
  if (heading) list.push(textblockTypeInputRule(/^(#{1,6})\s$/, heading, (m) => ({ level: levelOf(s, m[1]!.length) })));
  if (pre) list.push(textblockTypeInputRule(/^```$/, pre));
  if (divider) list.push(new InputRule(/^---$/, (state, _, from) => {
    const $at = state.doc.resolve(from);
    const tr = state.tr.replaceWith($at.before(), $at.after(), [divider.create(), s.nodes.paragraph!.create()]);
    return tr.setSelection(TextSelection.near(tr.doc.resolve($at.before() + 2)));
  }));
  const { link, bold, italic, strikethrough, code } = s.marks;
  // the longer sign first
  if (bold) list.push(between(bold, '**', '[^\\s*](?:[^*]*[^\\s*])?'), between(bold, '__', '[^\\s_](?:[^_]*[^\\s_])?'));
  if (italic) list.push(between(italic, '*', '[^\\s*](?:[^*]*[^\\s*])?'), between(italic, '_', '[^\\s_](?:[^_]*[^\\s_])?'));
  if (strikethrough) list.push(between(strikethrough, '~~', '[^\\s~](?:[^~]*[^\\s~])?'));
  if (code) list.push(between(code, '`', '[^`\\s](?:[^`]*[^`\\s])?'));
  if (link) list.push(new InputRule(new RegExp(`(?:^|\\s)(${ADDRESS})\\s$`), (state, m, start, end) => {
    const own = wordAddress(m[1]!, complete);
    const from = start + m[0].indexOf(m[1]!);
    if (!own || state.doc.rangeHasMark(from, end, link)) return null;
    const tr = state.tr.addMark(from, from + own.text.length, link.create({ href: own.href }));
    // (a space at the end of a word composed is in the text already)
    return m[0].length > end - start ? tr.insertText(' ', end) : tr;
  }, { inCodeMark: false }));
  return inputRules({ rules: list });
}

/** Keeps the document to what markdown has: a task's box stands before a line of text, not before a quote or a list. */
export const tidy = (): Plugin => new Plugin({
  appendTransaction: (all, _, state) => {
    if (!all.some((t) => t.docChanged)) return null;
    const tr = state.tr;
    state.doc.descendants((n, pos) => {
      if (n.type.name === 'list_item' && n.attrs.checked !== null && (firstOf(n) ?? n.firstChild!).type.name !== 'paragraph') tr.setNodeMarkup(pos, null, { ...n.attrs, checked: null });
      return !n.isTextblock;
    });
    return tr.docChanged ? tr : null;
  },
});

/** Whether all of the text from `from` to `to` that can have `type` has it, spaces aside: as toggleMark sees it. */
function allHave(doc: Node, from: number, to: number, type: MarkType): boolean {
  let any = false, all = true;
  doc.nodesBetween(from, to, (n, pos, parent) => {
    if (!n.isInline || !parent!.type.allowsMarkType(type) || (n.isText && !n.text!.slice(Math.max(0, from - pos), to - pos).trim())) return;
    if (type.isInSet(n.marks)) any = true; else all = false;
  });
  return any && all;
}

/** The state of the formats where the selection is: what the buttons show as pressed. */
export function formats(state: EditorState): Set<string> {
  const { selection, storedMarks, schema, doc } = state;
  const { $from, from, to, empty } = selection;
  const on = new Set<string>();
  for (const name of ['bold', 'italic', 'strikethrough', 'code']) {
    const type = schema.marks[name];
    const marks: readonly Mark[] = storedMarks ?? $from.marks();
    if (type && (empty ? type.isInSet(marks) : allHave(doc, from, to, type))) on.add(name);
  }
  if (linkAt(state)) on.add('link');
  const at = listAt(startOf(state));
  if (at) on.add(at.list.type.name === 'ordered_list' ? 'orderedList' : at.item.attrs.checked === null ? 'bulletList' : 'taskList');
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'quote') on.add('quote');
  if ($from.parent.type.name === 'code_block') on.add('codeBlock');
  if (cellAt(state)) on.add('table');
  if (selection instanceof NodeSelection && selection.node.type.name === 'divider') on.add('divider');
  return on;
}
/** `p`, `1`–`6` or `code`; '' in a block of markdown */
export function styleAt(state: EditorState): string {
  const n = state.selection.$from.parent;
  return n.type.name === 'heading' ? String(n.attrs.level) : n.type.name === 'code_block' ? 'code' : n.type.name === 'markdown' ? '' : 'p';
}
