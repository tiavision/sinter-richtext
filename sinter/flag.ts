import type { RtCursor } from './sinter.types.js';
import { movePosition, textChanges } from './text.js';

/** Since when each of the others is where they are: their name shows for a moment after they moved. */
export class Moves {
  #last = new Map<string, { text: string; to: number; since: number }>();

  /** When the owner of `c`, a cursor in `text`, last moved. That others wrote before it is no move. */
  since(c: RtCursor, text: string): number {
    const last = this.#last.get(c.id);
    const stays = last && (last.text === text ? last.to : movePosition(textChanges(last.text, text), last.to, true)) === c.to;
    const since = stays ? last.since : Date.now();
    this.#last.set(c.id, { text, to: c.to, since });
    return since;
  }
}

/** Someone's cursor: a line in their color, with their name on it. For the eye only. */
export function flag({ name, color }: Pick<RtCursor, 'name' | 'color'>, since: number): HTMLElement {
  const el = document.createElement('span');
  el.className = 'rt-cursor';
  el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--rt-of', color);
  el.style.setProperty('--rt-since', `${since - Date.now()}ms`);
  const label = document.createElement('span');
  label.className = 'rt-name';
  // drawn by the stylesheet: it is no text of the editor's, to copy or to find
  label.dataset.name = name;
  el.append(label);
  // no room above the first line
  requestAnimationFrame(() => el.classList.toggle('low', el.offsetTop < 16));
  return el;
}
