// Others who write in the text, drawn where they are: a line in their color with their name, and what they selected.
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { flag } from '../flag.js';
import type { RtCursor } from '../sinter.types.js';

/** Someone's cursor, at positions of the document. */
export type Other = Pick<RtCursor, 'id' | 'name' | 'color'> & { from: number; to: number; /** when they came there */ since: number };

interface Drawn { all: readonly Other[]; set: DecorationSet }
const key = new PluginKey<Drawn>('others');

/** Where they are now. */
export const writers = (state: EditorState): readonly Other[] => key.getState(state)?.all ?? [];

/** Draws those it is told of (`tr.setMeta(others, …)`), at their words while the text around them changes. */
export const others = new Plugin<Drawn>({
  key,
  state: {
    init: () => ({ all: [], set: DecorationSet.empty }),
    apply: (tr, was) => {
      const now = tr.getMeta(key) as Other[] | undefined;
      if (now) return { all: now, set: DecorationSet.create(tr.doc, now.flatMap((o) => drawn(tr.doc, o))) };
      if (!tr.docChanged) return was;
      return { all: was.all.map((o) => ({ ...o, from: tr.mapping.map(o.from), to: tr.mapping.map(o.to) })), set: was.set.map(tr.mapping, tr.doc) };
    },
  },
  props: { decorations: (state) => key.getState(state)?.set },
});

function drawn(doc: Node, o: Other): Decoration[] {
  const inside = (p: number) => Math.max(0, Math.min(p, doc.content.size));
  const [from, to] = [inside(o.from), inside(o.to)];
  const at = Decoration.widget(to, () => flag(o, o.since), { key: `${o.id} ${o.since} ${o.name} ${o.color}`, side: 10, ignoreSelection: true, marks: [] });
  if (from === to) return [at];
  // ProseMirror sets it by script, which a strict CSP allows
  return [Decoration.inline(Math.min(from, to), Math.max(from, to), { class: 'rt-selected', style: `--rt-of: ${o.color.replace(/[;{}]/g, '')}` }), at];
}
