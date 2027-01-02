// The script of <rt-editor>: keys, toolbar buttons and pasted links, run as commands on the textarea.
// sinter renders the markup and binds the value; this applies each command's result as one edit the
// browser records for undo (the textarea's own `insertText`), so the textarea's `input` event, bound in
// the markup, emits `change` as typing does. It writes no node sinter renders: it edits the text of the
// textarea it was handed as a ref, as a user would.
import { RtEditorComponent } from './rt-editor.html';
import { asIn, revealCaret } from '../caret.js';
import { Dock } from '../dock.js';
import { flag, Moves } from '../flag.js';
import { choose, filesOf, sort, type RtPlaced } from '../files.js';
import type { RtInsert } from '../insert.js';
import { mergeText, movePosition, textChanges } from '../text.js';
import { roving } from '../roving.js';
import { bold, bulletList, code, commands, diff, heading, indent, insert, italic, link, moveLines, newline, orderedList, paragraph, pasteLink, strikethrough, taskList, type Command, type TextState } from '../commands.js';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Ctrl (⌘ on Apple) + key, and Tab, Shift+Tab, Enter */
const KEYS: Record<string, Command> = { b: bold, i: italic, e: code, k: link };
/** with Shift, by the key's place: what it writes there differs between keyboards */
const SHIFTED: Record<string, Command> = { KeyX: strikethrough, Digit7: orderedList, Digit8: bulletList, Digit9: taskList };
const level = (n: number): Command => (n ? heading(n as 1) : paragraph);

export class RtEditor extends RtEditorComponent {
  #stop = new AbortController();
  /** the textarea as the writer last left it: a value from the page moves the cursor to its end */
  #last: TextState = { text: '', start: 0, end: 0 };
  #composing = false;
  /** the buttons, above the keyboard for a finger */
  #row!: Dock;
  /** the timer that takes them away once the writer has left */
  #left: ReturnType<typeof setTimeout> | undefined;
  /** where the writer is, as last said */
  #place = 'null';
  #drawn = '';
  #moves = new Moves();
  /** the files the app has, by id */
  #waiting = new Map<string, string>();

  connected() {
    const { input, toolbar } = this.refs;
    const signal = this.#stop.signal;
    this.#note();
    const tools = roving(toolbar, signal, () => input.focus());
    document.addEventListener('selectionchange', () => document.activeElement === input && this.#moved(), { signal });
    input.addEventListener('select', () => this.#moved(), { signal });
    input.addEventListener('focus', () => this.#say(), { signal });
    this.#row = new Dock(this.root, toolbar, signal, { moved: () => this.#reveal(), changed: () => this.#dock() });
    for (const type of ['focusin', 'focusout']) this.root.addEventListener(type, () => this.#dock(), { signal });
    this.#dock();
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
      if (this.props.comments && mod && e.altKey && !e.shiftKey && e.code === 'KeyM') { e.preventDefault(); this.#comment(); return; }
      let cmd: Command | undefined;
      const digit = /^Digit([0-6])$/.exec(e.code)?.[1];
      // (Ctrl+Alt writes ² and { on many keyboards)
      if (mod && digit && e.altKey !== e.shiftKey && (e.shiftKey ? !MAC : /^\d$/.test(e.key) || MAC)) cmd = level(+digit);
      else if (mod && e.shiftKey && !e.altKey) cmd = SHIFTED[e.code];
      else if (mod && !e.altKey && !e.shiftKey) cmd = KEYS[e.key.toLowerCase()];
      else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === 'F10' && tools.focus()) e.preventDefault();
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') cmd = moveLines(e.key === 'ArrowUp' ? -1 : 1);
      }
      else if (!mod && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'Enter' && !e.shiftKey) cmd = newline;
        else if (e.key === 'Tab') cmd = indent(e.shiftKey ? -1 : 1);
      }
      if (cmd && this.#run(cmd)) e.preventDefault();
    }, { signal });

    input.addEventListener('paste', (e) => {
      if (this.#came(e, e.clipboardData)) return;
      const url = e.clipboardData?.getData('text/plain');
      if (url && this.#run(pasteLink(url))) e.preventDefault();
    }, { signal });

    // markdown put in by the app (insertMarkdown): the root's own, not one from a slot
    this.root.addEventListener('rt-insert', (e) => {
      if (e.target !== this.root) return;
      const { markdown, block } = (e as CustomEvent<RtInsert>).detail;
      if (this.#run(insert(markdown, block), input.offsetParent !== null)) e.preventDefault();
    }, { signal });

    input.addEventListener('drop', (e) => this.#came(e, e.dataTransfer), { signal });
    // the click that puts the cursor in a marked passage
    input.addEventListener('click', () => {
      const at = input.selectionStart;
      if (at !== input.selectionEnd) return;
      const here = (this.props.marks ?? []).filter((m) => m.from <= at && at < m.to).sort((a, b) => a.to - a.from - (b.to - b.from))[0];
      if (here) this.emit('mark', here.id);
    }, { signal });
    // files nobody took, neither the editor nor the app around it: said, and not opened by the browser in the page's place
    for (const type of ['paste', 'drop'] as const) {
      globalThis.addEventListener(type, (e) => {
        const [file] = e.target === input && !e.defaultPrevented ? filesOf(e instanceof ClipboardEvent ? e.clipboardData : (e as DragEvent).dataTransfer) : [];
        if (!file) return;
        e.preventDefault();
        this.state.refused = file.name;
      }, { signal });
    }
    this.root.addEventListener('rt-place', (e) => {
      if (e.target !== this.root) return;
      const { id, markdown, block } = (e as CustomEvent<RtPlaced>).detail;
      this.#waiting.delete(id);
      this.#waits();
      if (markdown === null || this.#run(insert(markdown, block))) e.preventDefault();
    }, { signal });

    // split: `rows` as the least height, which `field-sizing: content` would ignore; set here, as a strict
    // CSP refuses a style attribute
    input.style.setProperty('--rt-rows', String(input.rows));
    // the preview follows the source, scrolled or typed in (after the preview has drawn the edit)
    input.addEventListener('scroll', () => { this.#follow(); this.#fit(); }, { signal, passive: true });
    input.addEventListener('input', () => {
      this.#say();
      if (this.state.refused) this.state.refused = '';
      requestAnimationFrame(() => this.#follow());
    }, { signal });

    // a button keeps the focus and the selection in the textarea
    toolbar.addEventListener('mousedown', (e) => {
      if (target(e)) e.preventDefault();
    }, { signal });
    toolbar.addEventListener('click', (e) => {
      const name = target(e)?.dataset.rtCommand;
      if (name) this.#do(name);
    }, { signal });
    // a button of the editor around this one: a command's name, or the command
    this.root.addEventListener('rt-command', (e) => {
      if (e.target !== this.root) return;
      const { detail } = e as CustomEvent<string | Command>;
      if (typeof detail === 'string') this.#do(detail);
      else this.#run(detail, true);
    }, { signal });
  }

  propsChanged() {
    this.#dock();
    this.#keep();
    this.#draw();
  }

  disconnected() {
    clearTimeout(this.#left);
    this.#stop.abort();
  }

  /** For a finger the buttons are above the keyboard while one writes, unless they are those of an editor around this one. */
  #dock() {
    const { toolbar, input } = this.refs, finger = this.#row.fingers && !this.props.bare;
    if (toolbar.popover !== (finger ? 'manual' : null)) toolbar.popover = finger ? 'manual' : null;
    clearTimeout(this.#left);
    if (!finger) { this.#row.tell(0); return; }
    const writes = () => !this.props.disabled && (document.activeElement === input || toolbar.contains(document.activeElement));
    const show = (on: boolean) => {
      if (this.#stop.signal.aborted) return;
      if (on && !this.#row.height) this.#row.keyboard();
      if (toolbar.matches(':popover-open') !== on) toolbar.togglePopover(on);
      if (this.#row.tell(on ? toolbar.offsetHeight : 0) && on) requestAnimationFrame(() => this.#reveal());
      this.#row.more();
      if (!on) this.refs.panes.style.removeProperty('--rt-room');
    };
    if (writes()) show(true);
    // a moment later: what a finger is on must not move away under it
    else this.#left = setTimeout(() => show(writes()), 200);
  }

  /** Scrolls to the line one writes in, clear of the buttons. */
  #reveal() {
    const { input, bar, panes } = this.refs;
    if (this.#row.height && document.activeElement === input && !this.#stop.signal.aborted) revealCaret(input, bar, panes, this.#row.height);
  }

  /** Files pasted or dropped. */
  #came(e: Event, data: DataTransfer | null): boolean {
    const files = filesOf(data);
    if (files.length && this.props.files && !this.refs.input.disabled) {
      e.preventDefault();
      this.#hand(files);
    }
    return !!files.length;
  }

  /** The app is given the files; what stands for each goes in at the cursor. */
  #hand(all: File[]) {
    const { files, refused } = sort(this.props.files ?? '', all);
    this.state.refused = refused;
    if (!files.length) return;
    for (const { id, file } of files) this.#waiting.set(id, file.name);
    this.#waits();
    this.emit('files', { files });
  }

  #do(name: string) {
    const { input } = this.refs;
    if (input.disabled) return;
    // where the preview is shown there is nothing to write in
    if (this.props.layout !== 'split' && this.state.tab !== 'write') { this.state.tab = 'write'; requestAnimationFrame(() => this.#do(name)); return; }
    if (name === 'file' && this.props.files) choose(this.props.files, true, (all) => !this.#stop.signal.aborted && this.#hand(all));
    else if (name === 'comment') this.#comment();
    else if (name === 'undo' || name === 'redo') {
      input.focus();
      document.execCommand(name);
    } else if (Object.hasOwn(commands, name)) this.#run(commands[name as keyof typeof commands], true);
  }

  /** A comment on what is selected. */
  #comment() {
    const { selectionStart: from, selectionEnd: to } = this.refs.input;
    if (from < to) this.emit('comment', { from, to });
  }

  #waits() {
    this.state.waits = [...this.#waiting.values()].join(', ');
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
    if (place) this.#reveal();
  }

  /** The others, and what the app marks: the text once more, over the textarea, with their cursors in it. */
  #draw() {
    const { others, input } = this.refs;
    const cursors = this.props.cursors ?? [];
    const marks = this.props.marks ?? [];
    const text = input.value, some = cursors.length + marks.length > 0;
    const now = some ? JSON.stringify([text, cursors, marks]) : '';
    if (now === this.#drawn) return;
    this.#drawn = now;
    const inside = (n: number) => Math.max(0, Math.min(n, text.length));
    const all = cursors.map((c) => ({ ...c, since: this.#moves.since(c, text), from: inside(Math.min(c.from, c.to)), to: inside(Math.max(c.from, c.to)), at: inside(c.to) }));
    const cuts = [...new Set([0, text.length, ...all.flatMap((c) => [c.from, c.to]), ...marks.flatMap((m) => [inside(m.from), inside(m.to)])])].sort((a, b) => a - b);
    const nodes: Node[] = [];
    cuts.forEach((from, i) => {
      for (const c of all) if (c.at === from) nodes.push(flag(c, c.since));
      const to = cuts[i + 1];
      if (to === undefined) return;
      const part = document.createElement('span');
      part.textContent = text.slice(from, to);
      const who = all.find((c) => c.from <= from && c.to >= to);
      const over = marks.filter((m) => m.from <= from && m.to >= to);
      if (over.length) part.className = over.some((m) => m.on) ? 'rt-mark on' : 'rt-mark';
      if (who) {
        part.className = 'rt-selected';
        part.style.setProperty('--rt-of', who.color);
      }
      nodes.push(part);
    });
    others.replaceChildren(...(some ? nodes : []));
    this.#fit();
  }

  /** Lays the unseen text out as the textarea does its own. */
  #fit() {
    if (!this.props.cursors?.length && !this.props.marks?.length) return;
    const { others, input } = this.refs;
    asIn(input, others);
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
