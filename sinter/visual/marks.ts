// Passages the app marks in the text, such as those somebody has commented on: shown, and not a part of the text.
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { RtMark } from '../sinter.types.js';

const key = new PluginKey<DecorationSet>('marks');

/** The one at `pos`, and of several the shortest. */
export function markAt(state: EditorState, pos: number): string | undefined {
  const all = key.getState(state)?.find(pos, pos) ?? [];
  return all.sort((a, b) => a.to - a.from - (b.to - b.from))[0]?.spec.id as string | undefined;
}

/** Draws those it is told of (`tr.setMeta(marks, …)`), and keeps them at their words while the text changes. */
export const marks = new Plugin<DecorationSet>({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, was) => {
      const now = tr.getMeta(key) as RtMark[] | undefined;
      if (!now) return tr.docChanged ? was.map(tr.mapping, tr.doc) : was;
      return DecorationSet.create(tr.doc, now.filter((m) => m.to > m.from).map(({ id, from, to, on }) =>
        Decoration.inline(from, to, { class: on ? 'rt-mark on' : 'rt-mark' }, { id })));
    },
  },
  props: { decorations: (state) => key.getState(state) },
});
