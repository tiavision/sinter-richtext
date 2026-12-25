// Others who write in the text, drawn where they are: a line in their color with their name, and what they selected.
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { flag } from '../flag.js';
import type { RtCursor } from '../sinter.types.js';

/** Someone's cursor, at positions of the document. */
export type Other = Pick<RtCursor, 'id' | 'name' | 'color'> & { from: number; to: number; /** when they came there */ since: number };

const key = new PluginKey<DecorationSet>('others');

/** Draws those it is told of (`tr.setMeta(others, …)`), at their words while the text around them changes. */
export const others = new Plugin<DecorationSet>({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, set) => {
      const now = tr.getMeta(key) as Other[] | undefined;
      return now ? DecorationSet.create(tr.doc, now.flatMap((o) => drawn(tr.doc, o))) : set.map(tr.mapping, tr.doc);
    },
  },
  props: { decorations: (state) => key.getState(state) },
});

function drawn(doc: Node, o: Other): Decoration[] {
  const inside = (p: number) => Math.max(0, Math.min(p, doc.content.size));
  const [from, to] = [inside(o.from), inside(o.to)];
  const at = Decoration.widget(to, () => flag(o, o.since), { key: `${o.id} ${o.since} ${o.name} ${o.color}`, side: 10, ignoreSelection: true, marks: [] });
  if (from === to) return [at];
  // ProseMirror sets it by script, which a strict CSP allows
  return [Decoration.inline(Math.min(from, to), Math.max(from, to), { class: 'rt-selected', style: `--rt-of: ${o.color.replace(/[;{}]/g, '')}` }), at];
}
