// Where the writer is, scrolled into sight: into the box the text scrolls in and the ones around it, and clear of what lies
// over them. An app says what of its own does with `scroll-padding` on the box that scrolls, as for any page.

interface Sides { top: number; bottom: number; left: number; right: number }
const GAP = 6;

/** What there is to scroll around `el`, from the inside out; nothing past a dialog. */
function scrollers(el: Element): Element[] {
  const out: Element[] = [], root = document.scrollingElement ?? document.documentElement;
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e === root || e === document.body) break;
    const { overflowX, overflowY, position } = getComputedStyle(e);
    if (/auto|scroll/.test(overflowX + overflowY)) out.push(e);
    if (position === 'fixed') return out;
  }
  return [...out, root];
}

/** how far `from`–`to` is out of `start`–`end`; its start counts when it is larger */
const out = (from: number, to: number, start: number, end: number) => (from < start ? from - start : to > end ? Math.min(to - end, from - start) : 0);

/**
 * Scrolls to `at()`. `bar` is the editor's own, which may stick over the text; `dock` is how much is covered at the end of
 * what is seen. Where a page ends too early to scroll that far, `host` gets room at its end (`--rt-room`).
 */
export function reveal(dom: HTMLElement, at: () => Sides, bar: HTMLElement, host: HTMLElement, dock: number) {
  const all = scrollers(dom), root = all.at(-1) === (document.scrollingElement ?? document.documentElement) ? all.at(-1)! : null;
  const by = (e: Element, left: number, top: number) => { if (left || top) e.scrollBy({ left, top, behavior: 'instant' }); };
  const style = getComputedStyle(bar), stuck = style.position === 'sticky' ? bar.getBoundingClientRect().height + (parseFloat(style.top) || 0) : 0;
  const around = all.find((e) => e.contains(bar));
  for (const e of all) {
    const box = e === root ? { top: 0, left: 0, bottom: innerHeight, right: document.documentElement.clientWidth } : e.getBoundingClientRect();
    const pad = getComputedStyle(e), px = (v: string) => parseFloat(v) || 0, r = at();
    const top = box.top + px(pad.scrollPaddingTop) + (e === around ? stuck : 0) + GAP;
    by(e, out(r.left, r.right, box.left + GAP, box.right - GAP), out(r.top, r.bottom, top, box.bottom - px(pad.scrollPaddingBottom) - GAP));
  }
  // what is seen of the page: not what is under the keyboard and the buttons on it
  const seen = globalThis.visualViewport;
  const end = (seen ? seen.offsetTop + seen.height : innerHeight) - dock - GAP;
  const under = () => at().bottom - end;
  const go = () => { for (const e of [...all].reverse()) if (under() > 0) by(e, 0, under()); };
  go();
  const missing = under();
  if (missing > 0 && dock) {
    host.style.setProperty('--rt-room', `${Math.ceil(missing + (parseFloat(host.style.getPropertyValue('--rt-room')) || 0))}px`);
    go();
  }
}
