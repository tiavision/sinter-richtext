// A toolbar as one stop of the Tab key: the arrows go from button to button in it, Home and End to its ends.

const ITEMS = 'button, select, input, a[href], [tabindex]';

/** Makes `toolbar` one, whatever an app has put into it. `leave` is Escape's: back to the text. */
export function roving(toolbar: HTMLElement, signal: AbortSignal, leave: () => void): { focus: () => boolean } {
  /** the button Tab leads to */
  let at: HTMLElement | undefined;
  // as they are seen: a stylesheet may order them (what is hidden, or in a menu of the app's own in the toolbar, is no part of the row)
  const items = () => [...toolbar.querySelectorAll<HTMLElement>(ITEMS)].filter((el) => {
    const within = el.parentElement!.closest('[popover], [role="menu"], [role="listbox"]');
    return (!within || !toolbar.contains(within) || within === toolbar) && !(el as HTMLButtonElement).disabled && !el.closest('[hidden]');
  }).map((el) => ({ el, order: +getComputedStyle(el).order || 0 })).sort((a, b) => a.order - b.order).map(({ el }) => el);
  const set = (el: HTMLElement | undefined) => {
    at = el;
    for (const i of items()) {
      const to = i === at ? 0 : -1;
      if (i.tabIndex !== to || !i.hasAttribute('tabindex')) i.tabIndex = to;
    }
  };
  const again = () => { const all = items(); set(at && all.includes(at) ? at : all[0]); };
  again();
  // buttons come and go, and a table turns some off
  const seen = new MutationObserver(again);
  seen.observe(toolbar, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  signal.addEventListener('abort', () => seen.disconnect());
  toolbar.addEventListener('focusin', (e) => {
    const el = (e.target as Element).closest<HTMLElement>(ITEMS);
    if (el && el !== at && items().includes(el)) set(el);
  }, { signal });
  toolbar.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = items(), now = all.indexOf((e.target as Element).closest<HTMLElement>(ITEMS)!);
    if (now < 0) return;
    if (e.key === 'Escape') leave();
    else {
      const by = getComputedStyle(toolbar).direction === 'rtl' ? -1 : 1;
      const next = { ArrowRight: now + by, ArrowLeft: now - by, Home: 0, End: all.length - 1 }[e.key];
      if (next === undefined || (e.target as Element).matches('input')) return;
      all[(next + all.length) % all.length]!.focus();
    }
    e.preventDefault();
    // (a dialog around the editor stays open)
    e.stopPropagation();
  }, { signal });
  return { focus: () => { again(); at?.focus(); return !!at; } };
}
