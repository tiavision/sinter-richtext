// The script of <rt-editor>: keys, toolbar buttons and pasted links, run as commands on the textarea.
// sinter renders the markup and binds the value; this applies each command's result as one edit the
// browser records for undo (the textarea's own `insertText`), so the textarea's `input` event, bound in
// the markup, emits `change` as typing does. It writes no node sinter renders: it edits the text of the
// textarea it was handed as a ref, as a user would.
import { RtEditorComponent } from './rt-editor.html';
import { flag, Moves } from '../flag.js';
import type { RtInsert } from '../insert.js';
import { mergeText, movePosition, textChanges } from '../text.js';
import { bold, code, commands, diff, indent, insert, italic, link, newline, pasteLink, type Command, type TextState } from '../commands.js';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Ctrl (⌘ on Apple) + key, and Tab, Shift+Tab, Enter */
const KEYS: Record<string, Command> = { b: bold, i: italic, e: code, k: link };

export class RtEditor extends RtEditorComponent {
  #stop = new AbortController();
  /** the textarea as the writer last left it: a value from the page moves the cursor to its end */
  #last: TextState = { text: '', start: 0, end: 0 };
  #composing = false;
  /** where the writer is, as last said */
  #place = 'null';
  #drawn = '';
  #moves = new Moves();

  connected() {
    const { input, toolbar } = this.refs;
    const signal = this.#stop.signal;
    this.#note();
    document.addEventListener('selectionchange', () => document.activeElement === input && this.#moved(), { signal });
    input.addEventListener('select', () => this.#moved(), { signal });
    input.addEventListener('focus', () => this.#say(), { signal });
    input.addEventListener('blur', () => this.#say(true), { signal });
    // the others' cursors are over the text, at whatever size it has
    const sized = new ResizeObserver(() => this.#fit());
    sized.observe(input);
    signal.addEventListener('abort', () => sized.disconnect());
    this.#draw();
    // on the window, to be ahead of the markup's listener: that one sends the edit, and the page may answer at once
    window.addEventListener('input', (e) => e.target === input && this.#note(), { signal, capture: true });

    // a word being composed (an IME, a phone's keyboard) is cut short by a new value: the page's waits until its end
    input.addEventListener('compositionstart', () => {
      this.#composing = true;
      this.state.held = input.value;
      this.state.holding = true;
    }, { signal });
    input.addEventListener('compositionend', () => {
      this.#composing = false;
      setTimeout(() => this.#release());
    }, { signal });
    input.addEventListener('input', () => {
      // the markup sends every other edit
      if (!this.state.holding) return;
      const before = this.state.held;
      this.state.held = input.value;
      // the page's value may have what somebody else wrote meanwhile: this edit goes into it
      this.emit('change', mergeText(before, input.value, this.props.value).text);
    }, { signal });

    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return; // an IME's Enter is the IME's
      const mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      let cmd: Command | undefined;
      if (mod && !e.altKey && !e.shiftKey) cmd = KEYS[e.key.toLowerCase()];
      else if (!mod && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'Enter' && !e.shiftKey) cmd = newline;
        else if (e.key === 'Tab') cmd = indent(e.shiftKey ? -1 : 1);
      }
      if (cmd && this.#run(cmd)) e.preventDefault();
    }, { signal });

    input.addEventListener('paste', (e) => {
      const url = e.clipboardData?.getData('text/plain');
      if (url && this.#run(pasteLink(url))) e.preventDefault();
    }, { signal });

    // markdown put in by the app (insertMarkdown): the root's own, not one from a slot
    this.root.addEventListener('rt-insert', (e) => {
      if (e.target !== this.root) return;
      const { markdown, block } = (e as CustomEvent<RtInsert>).detail;
      if (this.#run(insert(markdown, block), input.offsetParent !== null)) e.preventDefault();
    }, { signal });

    // split: `rows` as the least height, which `field-sizing: content` would ignore; set here, as a strict
    // CSP refuses a style attribute
    input.style.setProperty('--rt-rows', String(input.rows));
    // the preview follows the source, scrolled or typed in (after the preview has drawn the edit)
    input.addEventListener('scroll', () => { this.#follow(); this.#fit(); }, { signal, passive: true });
    input.addEventListener('input', () => {
      this.#say();
      requestAnimationFrame(() => this.#follow());
    }, { signal });

    // a button keeps the focus and the selection in the textarea
    toolbar.addEventListener('mousedown', (e) => {
      if (target(e)) e.preventDefault();
    }, { signal });
    toolbar.addEventListener('click', (e) => {
      const name = target(e)?.dataset.rtCommand;
      const cmd = name && Object.hasOwn(commands, name) ? commands[name as keyof typeof commands] : undefined;
      if (cmd) this.#run(cmd, true);
    }, { signal });
  }

  propsChanged() {
    this.#keep();
    this.#draw();
  }

  disconnected() {
    this.#stop.abort();
  }

  #moved() {
    this.#note();
    this.#say();
  }

  /** Tells where the writer is. */
  #say(away = false) {
    const { input } = this.refs;
    const back = input.selectionDirection === 'backward';
    const [a, b] = [input.selectionStart, input.selectionEnd];
    const place = away || document.activeElement !== input ? null : back ? { from: b, to: a } : { from: a, to: b };
    const said = JSON.stringify(place);
    if (said === this.#place) return;
    this.#place = said;
    this.emit('cursor', place);
  }

  /** The others: the text once more, over the textarea, with their cursors in it. */
  #draw() {
    const { others, input } = this.refs;
    const cursors = this.props.cursors ?? [];
    const text = input.value;
    const now = cursors.length ? JSON.stringify([text, cursors]) : '';
    if (now === this.#drawn) return;
    this.#drawn = now;
    const inside = (n: number) => Math.max(0, Math.min(n, text.length));
    const all = cursors.map((c) => ({ ...c, since: this.#moves.since(c, text), from: inside(Math.min(c.from, c.to)), to: inside(Math.max(c.from, c.to)), at: inside(c.to) }));
    const cuts = [...new Set([0, text.length, ...all.flatMap((c) => [c.from, c.to])])].sort((a, b) => a - b);
    const nodes: Node[] = [];
    cuts.forEach((from, i) => {
      for (const c of all) if (c.at === from) nodes.push(flag(c, c.since));
      const to = cuts[i + 1];
      if (to === undefined) return;
      const part = document.createElement('span');
      part.textContent = text.slice(from, to);
      const who = all.find((c) => c.from <= from && c.to >= to);
      if (who) {
        part.className = 'rt-selected';
        part.style.setProperty('--rt-of', who.color);
      }
      nodes.push(part);
    });
    others.replaceChildren(...(cursors.length ? nodes : []));
    this.#fit();
  }

  /** Lays the unseen text out as the textarea does its own. */
  #fit() {
    if (!this.props.cursors?.length) return;
    const { others, input } = this.refs;
    const from = getComputedStyle(input);
    for (const p of ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size', 'text-align', 'direction', 'text-indent', 'padding', 'overflow-wrap', 'word-break']) others.style.setProperty(p, from.getPropertyValue(p));
    // without the scrollbar
    others.style.width = `${input.clientWidth}px`;
    others.style.left = `${input.clientLeft}px`;
    others.style.top = `${input.clientTop - input.scrollTop}px`;
  }

  #note() {
    const { value, selectionStart, selectionEnd } = this.refs.input;
    this.#last = { text: value, start: selectionStart, end: selectionEnd };
  }

  /** Puts the cursor back at the words it was in, after the page has changed the text. */
  #keep() {
    const { input } = this.refs;
    const { text, start, end } = this.#last;
    if (input.value === text) return;
    const { scrollTop } = input;
    const changes = textChanges(text, input.value);
    // in front of what was put in right there: two who write at one place would mix their letters else
    input.setSelectionRange(movePosition(changes, start, start === end), movePosition(changes, end, true));
    input.scrollTop = scrollTop;
    this.#note();
  }

  /** The word is written: what the page has set meanwhile can come in. */
  #release() {
    if (!this.state.holding || this.#composing || this.#stop.signal.aborted) return;
    const { input } = this.refs;
    if (input.value !== this.props.value) {
      input.value = this.props.value;
      this.#keep();
    }
    this.state.holding = false;
  }

  /** Scrolls the split preview as far through its content as the source is through its own; a source too
      short to scroll goes by the caret. */
  #follow() {
    const { input, preview } = this.refs;
    if (!preview || this.props.layout !== 'split') return;
    const room = input.scrollHeight - input.clientHeight;
    // the caret on the last line leaves the padding below it unscrolled: that is the end too
    const at = room > 1 ? (room - input.scrollTop < 16 ? 1 : input.scrollTop / room) : input.selectionEnd / (input.value.length || 1);
    preview.scrollTop = at * (preview.scrollHeight - preview.clientHeight);
  }

  /** Runs `cmd` on the textarea; false when it does not apply (or the textarea takes no edits). */
  #run(cmd: Command, focus = false): boolean {
    const el = this.refs.input;
    if (el.disabled || el.readOnly) return false;
    const before: TextState = { text: el.value, start: el.selectionStart, end: el.selectionEnd };
    const next = cmd(before);
    if (!next) return false;
    if (focus) el.focus({ preventScroll: true });
    const d = diff(before.text, next.text);
    if (d) {
      el.setSelectionRange(d.from, d.to);
      // insertText keeps the browser's undo; where it does not take, the text is set and `input` sent
      const done = document.activeElement === el && (d.insert ? document.execCommand('insertText', false, d.insert) : document.execCommand('delete'));
      const set = !done || el.value !== next.text; // not inserted, or changed by the browser as it was
      if (!done) el.setRangeText(d.insert, d.from, d.to);
      else if (set) el.value = next.text;
      if (set) el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: d.insert }));
    }
    el.setSelectionRange(next.start, next.end);
    return true;
  }
}

/** The command button an event is from: inside the toolbar, not disabled. */
function target(e: Event): HTMLElement | null {
  const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-rt-command]');
  return el && !(el as HTMLButtonElement).disabled ? el : null;
}
