// The files on their way to the server, each at the place it will stand in: a mark that is not in the markdown.
import { pictureOf, sized } from './picture.js';
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { cellAt } from './table.js';
import { insertNodes } from './commands.js';

export interface Spot {
  id: string;
  name: string;
  pos: number;
  /** the picture at `pos` is to be replaced */
  instead: boolean;
}
type Change = { add: Spot[] } | { gone: string; /** where the ones after it go on */ next?: number };
const key = new PluginKey<readonly Spot[]>('waiting');

export const spots = (state: EditorState): readonly Spot[] => key.getState(state) ?? [];
export const wait = (tr: Transaction, add: Spot[]): Transaction => tr.setMeta(key, { add } satisfies Change).setMeta('addToHistory', false);
export const drop = (tr: Transaction, id: string, next?: number): Transaction => tr.setMeta(key, { gone: id, ...(next === undefined ? {} : { next }) } satisfies Change);

export const waiting = new Plugin<readonly Spot[]>({
  key,
  state: {
    init: () => [],
    apply: (tr, was) => {
      const change = tr.getMeta(key) as Change | undefined;
      if (change && 'gone' in change) {
        const at = was.findIndex((s) => s.id === change.gone), own = was[at];
        return was.flatMap((s, i) => (i === at ? [] : [{ ...s, pos: change.next !== undefined && i > at && !s.instead && s.pos === own?.pos ? change.next : tr.mapping.map(s.pos, s.instead ? 1 : -1) }]));
      }
      const now = tr.docChanged ? was.map((s) => ({ ...s, pos: tr.mapping.map(s.pos, s.instead ? 1 : -1) })) : was;
      return change && 'add' in change ? [...now, ...change.add] : now;
    },
  },
  props: {
    decorations: (state) => {
      const all = spots(state);
      return all.length ? DecorationSet.create(state.doc, all.map((s) => (picture(state.doc, s) ? Decoration.node(s.pos, s.pos + 1, { class: 'rt-waiting' }) : Decoration.widget(s.pos, () => mark(s.name), { key: s.id, side: -1, marks: [], ignoreSelection: true })))) : null;
    },
  },
});

const picture = (doc: Node, s: Spot): Node | null => {
  const n = s.instead ? doc.nodeAt(s.pos) : null;
  return n?.type.name === 'image' ? n : null;
};

function mark(name: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'rt-wait';
  // drawn by the stylesheet: it is no text of the editor's
  el.dataset.name = name;
  return el;
}

/** `nodes` in the place of a file that waited; the writer stays where they are, or goes behind it when they were there. */
export function fill(state: EditorState, spot: Spot, nodes: Node[], block: boolean): Transaction {
  const old = picture(state.doc, spot), only = nodes.length === 1 && nodes[0]!.childCount === 1 ? nodes[0]!.firstChild! : null;
  if (old && only?.type.name === 'image') {
    const tr = state.tr.setNodeAttribute(spot.pos, 'src', only.attrs.src);
    // (its size stays, and what it shows unless that was never said)
    const was = pictureOf(old.attrs.alt as string);
    if (!was.says) tr.setNodeAttribute(spot.pos, 'alt', sized(pictureOf(only.attrs.alt as string).says, was.size));
    return drop(tr, spot.id);
  }
  const { selection } = state, there = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(spot.pos), 1)));
  const tr = state.tr;
  // in a cell, in its line: a block would go behind the table
  insertNodes(nodes, block && !cellAt(there))(there, (t) => {
    for (const s of t.steps) tr.step(s);
    const here = selection.empty && selection.from === spot.pos;
    tr.setSelection(here ? TextSelection.near(tr.doc.resolve(t.selection.from), -1) : selection.map(tr.doc, tr.mapping));
    if (here) tr.scrollIntoView();
    drop(tr, spot.id, t.selection.from);
  });
  return tr;
}
