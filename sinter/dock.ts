// A row of buttons above a phone's keyboard, for either editor: where the keyboard begins, what the page is told of the
// row, and at which ends it goes on.

/** the editor whose buttons are there, and told to the page */
let docked: Dock | null = null;

export class Dock {
  /** the room it takes, as told to the page */
  height = 0;
  #root: HTMLElement;
  #row: HTMLElement;
  #finger = globalThis.matchMedia?.('(pointer: coarse)');

  /** `moved`: a keyboard came or went; `changed`: a finger is there, or no more. */
  constructor(root: HTMLElement, row: HTMLElement, signal: AbortSignal, on: { moved: () => void; changed: () => void }) {
    this.#root = root;
    this.#row = row;
    row.addEventListener('scroll', () => this.more(), { signal, passive: true });
    const sized = new ResizeObserver(() => this.more());
    sized.observe(row);
    signal.addEventListener('abort', () => { sized.disconnect(); this.tell(0); });
    this.#finger?.addEventListener('change', on.changed, { signal });
    const seen = globalThis.visualViewport;
    let height = seen?.height ?? 0;
    const above = () => {
      this.keyboard();
      // a keyboard came or went, not the browser's own bar, which goes as one scrolls
      if (Math.abs(seen!.height - height) < 100) return;
      height = seen!.height;
      on.moved();
    };
    seen?.addEventListener('resize', above, { signal });
    seen?.addEventListener('scroll', above, { signal });
    globalThis.addEventListener('resize', () => this.keyboard(), { signal });
  }

  /** a finger writes: the buttons are above the keyboard */
  get fingers(): boolean {
    return !!this.#finger?.matches && 'showPopover' in this.#row;
  }

  /** A phone's keyboard may lie over the page: what is at its end stands on the keyboard. */
  keyboard() {
    const seen = globalThis.visualViewport;
    if (!seen) return;
    // (a page zoomed into has no more under it than before)
    this.#root.style.setProperty('--rt-keyboard', `${Math.max(0, Math.round(innerHeight - seen.height * seen.scale - seen.offsetTop))}px`);
    this.#root.style.setProperty('--rt-seen', `${Math.round(seen.height * seen.scale)}px`);
  }

  /** Shows at which ends the row goes on. */
  more() {
    const row = this.#row, at = Math.abs(row.scrollLeft), rest = row.scrollWidth - row.clientWidth - at;
    row.toggleAttribute('data-rt-before', at > 2);
    row.toggleAttribute('data-rt-after', rest > 2);
  }

  /** Tells the page how much of its end is under the buttons; whether that is news. */
  tell(height: number): boolean {
    if (height === this.height && (!height || docked === this)) return false;
    const { style } = document.documentElement;
    if (height) {
      style.setProperty('--rt-dock', `${height}px`);
      docked = this;
    } else if (docked === this) {
      // (another editor's may have come since)
      style.removeProperty('--rt-dock');
      docked = null;
    }
    this.height = height;
    return true;
  }
}
