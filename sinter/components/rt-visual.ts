// The script of <rt-visual>: a ProseMirror editor in the field. sinter renders the buttons, the link's fields and the
// markdown's <rt-editor>; the editor owns the text, and each edit is sent as markdown (../visual/document.ts).
import { dropCursor } from 'prosemirror-dropcursor';
import { baseKeymap, chainCommands, exitCode } from 'prosemirror-commands';
import { gapCursor } from 'prosemirror-gapcursor';
import { closeHistory, history, isHistoryTransaction, redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { undoInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { DOMParser, Fragment, Slice, type Node, type Schema } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { EditorState, NodeSelection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { handlePaste as pasteCells, tableEditing } from 'prosemirror-tables';
import { EditorView, type NodeView } from 'prosemirror-view';
import type { RtMenuItem } from '../menu.js';
import { heading, headingAt, table as tableText, type Command as TextCommand } from '../commands.js';
import { Moves } from '../flag.js';
import type { RtInsert } from '../insert.js';
import { choose, filesOf, sort, type RtPlaced } from '../files.js';
import { revealCaret } from '../caret.js';
import { Dock } from '../dock.js';
import { reveal } from '../reveal.js';
import { roving } from '../roving.js';
import type { RtLead, RtPlace } from '../sinter.types.js';
import { mergeText } from '../text.js';
import { address } from '../visual/address.js';
import { afterCode, describe, endFence, formats, imageAt, insertDivider, insertNodes, languageOf, leaveCode, linkAt, linkText, linkBefore, listAt, mark, move, nameLanguage, pasteLink, plainAtStart, replaceBlocks, rules, setLink, setStyle, setWidth, sink, styleAt, toggleList, toggleQuote, tidy, unlink } from '../visual/commands.js';
import { MarkdownText, type Kept } from '../visual/document.js';
import { markAt, marks } from '../visual/marks.js';
import { others } from '../visual/others.js';
import { pictureOf } from '../visual/picture.js';
import { asSlice, fromMarkdown, isMarkdown, saysNothing, wordLists } from '../visual/paste.js';
import { stay } from '../visual/patch.js';
import { readBlocks, Unsupported } from '../visual/read.js';
import { levelOf, pasted, schemaFor } from '../visual/schema.js';
import { breakCell, busy, can, cellAt, cellPos, cellText, change, grow, insertTable, intoCell, kept, nextCell, onlyTable, readCells, tableOf, tables, unmerge, type TableAction } from '../visual/table.js';
import { drop, fill, spots, wait, waiting } from '../visual/waiting.js';
import { CellView, TableView, type TableWords } from '../visual/views.js';
import { RtVisualComponent } from './rt-visual.html';

export class RtVisual extends RtVisualComponent {
  #view!: EditorView;
  #text!: MarkdownText;
  #stop = new AbortController();
  /** the markdown on the screen: the value last taken or sent */
  #value = '';
  #allow = '';
  /** a value that came while a word was being composed, or while the markdown was shown */
  #late = false;
  /** the markdown while the writer edits it there: with what others wrote alone, and with both as last seen */
  #written: { theirs: string; all: string } | null = null;
  /** the texts before and after what was written in the markdown, which an undo or a redo leads to again */
  #marks: Array<{ doc: Node; value: string; kept: Kept }> = [];
  /** the last undo in the markdown was of something done in the text */
  #crossed = false;
  /** the others as last drawn, and the text they were drawn in */
  #drawn: unknown[] = [];
  #marked: unknown[] = [];
  #moves = new Moves();
  /** the timer that writes a table that came apart anew */
  #mend: ReturnType<typeof setTimeout> | undefined;
  /** a paste is being put in: what it says of merged cells stays till the next edit */
  #pasting = false;
  /** where the writer is, as last said */
  #place = 'null';
  /** the buttons, above the keyboard for a finger */
  #row!: Dock;
  /** the timer that takes the buttons away once the writer has left */
  #left: ReturnType<typeof setTimeout> | undefined;
  /** the button of the row that is being pressed */
  #held: HTMLElement | null = null;
  /** the card stays away: the writer is typing, or has closed it */
  #quiet = false;
  #frame = 0;
  #tools!: { focus: () => boolean };
  /** a paste without its formats was asked for (Ctrl+Shift+V) */
  #plain = false;
  /** Escape was pressed: the next Tab leaves the text, from a list too */
  #leaving = false;
  /** a `/` that was typed, and the menu for what is typed after it: where it is */
  #slash: number | null = null;
  #slashed = false;
  /** a menu is about to open */
  #showing = false;
  /** what the menu stands at */
  #anchor: () => { left: number; top: number; bottom: number } = () => this.refs.toolbar.getBoundingClientRect();

  get #mode(): 'visual' | 'markdown' {
    return ((this.state.chosen || this.props.mode) === 'markdown' ? 'markdown' : 'visual');
  }

  /** The <rt-editor> that shows the markdown. */
  get #source(): HTMLElement | null {
    return this.#mode === 'markdown' ? this.root.querySelector<HTMLElement>('.source [data-rt-editor]') : null;
  }

  connected() {
    this.state.popId = ++menus;
    const signal = this.#stop.signal;
    const { host, panel, check, card } = this.refs;
    this.#allow = JSON.stringify([this.props.allow, this.props.levels]);
    this.#row = new Dock(this.root, this.refs.toolbar, signal, { moved: () => this.#reveal(), changed: () => this.#dock() });
    this.#view = new EditorView(host, {
      state: this.#fresh(this.props.value),
      editable: () => !this.props.disabled,
      attributes: () => {
        const { label, describedby, invalid, required, disabled } = this.props;
        return {
          role: 'textbox', 'aria-multiline': 'true', 'aria-label': label,
          ...(describedby ? { 'aria-describedby': describedby } : {}), ...(invalid ? { 'aria-invalid': 'true' } : {}),
          ...(required ? { 'aria-required': 'true' } : {}), ...(disabled ? { 'aria-disabled': 'true' } : {}),
          ...(this.#slash === null ? {} : { 'aria-controls': `rt-menu-${this.state.popId}`, 'aria-activedescendant': `rt-menu-${this.state.popId}${this.state.now}` }),
        };
      },
      nodeViews: {
        list_item: (node, view, pos) => new Item(node, view, pos as () => number | undefined, this.props.text?.done ?? 'Done'),
        code_block: (node, view, pos) => new Code(node, view, pos as () => number | undefined, (select, info) => this.#languages(select, info)),
        table: (node) => new TableView(node, this.#words()),
        table_cell: (node) => new CellView(node, this.#words()),
      },
      dispatchTransaction: (tr) => {
        this.#view.updateState(this.#view.state.apply(tr));
        if (tr.docChanged && !tr.getMeta('value')) {
          if (this.state.merged && !this.#pasting) this.state.merged = false;
          if (this.state.refused) this.state.refused = '';
          this.#quiet = !imageAt(this.#view.state);
          const mark = isHistoryTransaction(tr) && this.#marks.find((m) => m.doc.eq(this.#view.state.doc));
          if (mark) this.#text.back(mark.kept, this.#view.state.doc);
          this.#send(mark ? mark.value : undefined);
        } else if (tr.selectionSet && !tr.docChanged) this.#quiet = false;
        this.#waits();
        this.#follow();
        this.#say();
        this.#complete(tr);
      },
      // (before the keys of the text)
      handleKeyDown: (_, e) => this.#slashKey(e),
      // `/` at the start of a word: the menu, unless a finger writes, which has the button beside it
      handleTextInput: (view, from, _to, text) => {
        const { parent, parentOffset } = view.state.doc.resolve(from);
        this.#slashed = text === '/' && !this.#fingers && !parent.type.spec.code && /(?:^|\s)$/.test(parent.textBetween(0, parentOffset, null, ' '));
        return false;
      },
      handleScrollToSelection: () => { this.#reveal(); return true; },
      handleDOMEvents: {
        keydown: (_, e) => {
          if (e.key !== 'Tab' && e.key !== 'Shift') this.#leaving = e.key === 'Escape' && !this.state.card;
          return false;
        },
        paste: (_, e) => (this.#plain = false, this.#came(e, e.clipboardData, this.#view.state.selection.from)),
        drop: (view, e) => !view.dragging && this.#came(e, e.dataTransfer, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? view.state.selection.from),
      },
      // a click on what is selected already changes nothing, but brings its card back
      handleClick: (view, pos, e) => {
        const id = (e.target as Element).closest('.rt-mark') && markAt(view.state, pos);
        if (typeof id === 'string') this.emit('mark', id);
        setTimeout(() => {
          if (this.#stop.signal.aborted) return;
          this.#quiet = false;
          this.#dock();
        });
        return false;
      },
      transformPastedHTML: pasted,
      clipboardParser: this.#parser(),
      transformPasted: (slice, view) => {
        if (!this.#schema.nodes.table) return slice;
        const whole = unmerge(slice);
        if (whole.split) this.#merged();
        // one cell is its text
        const only = onlyTable(whole.slice), one = only?.childCount === 1 && only.firstChild!.childCount === 1 ? only.firstChild!.firstChild! : undefined;
        if (one) return new Slice(one.content, 0, 0);
        return cellAt(view.state) ? intoCell(whole.slice, this.#schema) : whole.slice;
      },
      // (asked only for a text without HTML, or when it is to come in as it is)
      clipboardTextParser: (_text, _at, plain) => {
        this.#plain = plain;
        return undefined as unknown as Slice;
      },
      clipboardTextSerializer: (slice) => cellText(slice) ?? this.#copied(slice),
      // what was copied here, and is to come in without its formats: its text, not its markdown
      transformPastedText: (text) => (!this.#view.state.selection.$from.parent.type.spec.code && copied && lf(text).trim() === copied.markdown ? copied.text : text),
      handlePaste: (view, event, slice) => {
        const { clipboardData } = event, text = clipboardData?.getData('text/plain') ?? '';
        if (this.#pasteAddress(text)) return true;
        const { table } = this.#schema.nodes, html = clipboardData?.getData('text/html') ?? '';
        if (view.state.selection.$from.parent.type.spec.code) return false;
        const read = this.#pasteMarkdown(text, html);
        if (read) slice = table && cellAt(view.state) ? intoCell(read, this.#schema) : read;
        const as = () => {
          if (read) view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
          return !!read;
        };
        if (!table) return as();
        // a spreadsheet that gives nothing but text
        const rows = !read && !html && text.includes('\t') ? readCells(text) : [];
        const own = rows.length > 1 || (rows.length && cellAt(view.state)) ? tableOf(this.#schema, rows) : onlyTable(slice);
        if (!own) return as();
        if (cellAt(view.state)) return pasteCells(view, event, new Slice(Fragment.from(own), 0, 0));
        return insertNodes([own], true)(view.state, view.dispatch, view);
      },
    });
    this.#follow();
    this.#draw();
    this.#count();
    this.#name();
    this.#tools = roving(this.refs.toolbar, signal, () => this.#back());

    this.root.addEventListener('mousedown', (e) => {
      // a button leaves the selection in the text
      const el = e.target as Element;
      if (this.refs.toolbar.contains(el) && !el.closest('select, input')) e.preventDefault();
      else if (el.closest('button:is([data-rt-command], [data-rt-handle], [data-rt-grow], [data-rt-cell], [data-rt-menu], [data-rt-action])') || card.contains(el)) e.preventDefault();
    }, { signal });
    this.root.addEventListener('click', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-rt-command], [data-rt-link], [data-rt-mode], [data-rt-handle], [data-rt-grow], [data-rt-cell], [data-rt-menu], [data-rt-action], [data-rt-size], [data-rt-card]');
      if (!el || !this.root.contains(el) || (el as HTMLButtonElement).disabled) return;
      if (el.dataset.rtMode) this.#show(el.dataset.rtMode as 'visual' | 'markdown');
      else if (el.dataset.rtCommand && this.refs.toolbar.contains(el)) { if (el.tagName !== 'SELECT') this.#hold(el, () => this.#press(el.dataset.rtCommand!)); }
      else if (el.dataset.rtLink === 'set') this.#set();
      else if (el.dataset.rtLink === 'remove') { this.#run(unlink); this.#closeForm(); }
      else if (el.dataset.rtLink === 'cancel') this.#closeForm();
      else if (el.dataset.rtCard) this.#onCard(el.dataset.rtCard, el.dataset.rtWide);
      else this.#inTable(el);
    }, { signal });
    this.#menus(signal);
    this.root.addEventListener('change', (e) => {
      // only the text is a `change` of this component: not its fields', and the markdown's is sent on as its own
      if (e.target === this.root) return;
      e.stopPropagation();
      const text = (e as CustomEvent<unknown>).detail;
      if (typeof text === 'string') {
        this.#written = { theirs: this.#written?.theirs ?? this.props.value, all: text };
        this.#crossed = false;
        this.emit('change', text);
        return;
      }
      const el = e.target as HTMLSelectElement;
      if (el.dataset.rtCommand !== 'style') return;
      if (this.#source) this.#order(el.value === 'p' ? 'paragraph' : el.value === 'code' ? 'codeBlock' : toHeading(+el.value));
      else this.#hold(el, () => this.#run(setStyle(this.#schema, el.value)));
    }, { signal });
    // an undo in the markdown goes on to what was done in the text
    this.root.addEventListener('keydown', (e) => {
      if (e.target !== this.#input || e.isComposing || e.altKey || !(MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      const key = e.key.toLowerCase(), step = key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'y' && !e.shiftKey && !MAC ? 'redo' : undefined;
      if (!step || !this.#cross(step)) return;
      e.preventDefault();
      e.stopPropagation();
    }, { signal, capture: true });
    // the line of the markdown the writer is in
    this.root.addEventListener('cursor', (e) => {
      if (e.target === this.root || !this.#source) return;
      this.#follow();
      if ((e as CustomEvent<unknown>).detail) this.#reveal();
    }, { signal });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.#closeForm();
      else if (e.key === 'Enter' && !(e.target as Element).closest('button')) this.#set();
      else return;
      e.preventDefault();
    }, { signal });
    card.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      this.#view.focus();
      this.#hush();
    }, { signal });
    // (a picture that has come is larger than its place was)
    host.addEventListener('load', () => this.state.card && !this.#fingers && this.#put(), { signal, capture: true });
    for (const type of ['scroll', 'resize']) globalThis.addEventListener(type, () => this.state.card && !this.#fingers && this.#put(), { signal, capture: true, passive: true });
    // files nobody took, neither the editor nor the app around it: said, and not opened by the browser in the page's place
    for (const type of ['paste', 'drop'] as const) {
      globalThis.addEventListener(type, (e) => {
        const data = e instanceof ClipboardEvent ? e.clipboardData : (e as DragEvent).dataTransfer;
        if (e.defaultPrevented || !host.contains(e.target as globalThis.Node) || this.#view.dragging) return;
        const [file] = filesOf(data);
        if (!file) return;
        e.preventDefault();
        this.state.refused = file.name;
      }, { signal });
    }
    check.addEventListener('focus', () => this.#view.focus(), { signal });
    host.addEventListener('focusin', () => this.#say(), { signal });
    this.root.addEventListener('focusin', () => this.#dock(), { signal });
    // the browser moves the cursor, and does not know what lies over the text
    host.addEventListener('keydown', (e) => {
      if (/^(?:Arrow|Page|Home|End)/.test(e.key)) requestAnimationFrame(() => this.#reveal());
    }, { signal });
    // to a button of the bar is not away
    this.root.addEventListener('focusout', (e) => {
      if (this.root.contains(e.relatedTarget as globalThis.Node | null)) return;
      this.#say(true);
      this.#dock();
    }, { signal });
    host.addEventListener('compositionend', () => setTimeout(() => this.#late && this.#take()), { signal });
    this.root.addEventListener('rt-insert', (e) => {
      if (e.target !== this.root || this.#mode === 'markdown') return;
      const { markdown, block } = (e as CustomEvent<RtInsert>).detail;
      if (this.#insert(markdown, !!block)) e.preventDefault();
    }, { signal });
    this.root.addEventListener('rt-place', (e) => {
      if (e.target === this.root && this.#stand((e as CustomEvent<RtPlaced>).detail)) e.preventDefault();
    }, { signal });
  }

  propsChanged() {
    const now = this.#written, { value } = this.props;
    // what somebody else wrote meanwhile is not the writer's to undo
    if (now && value !== now.all) this.#written = { theirs: mergeText(now.all, now.theirs, value).text, all: value };
    const allow = JSON.stringify([this.props.allow, this.props.levels]);
    if (allow !== this.#allow) {
      this.#allow = allow;
      this.#view.updateState(this.#fresh(this.props.value));
      this.#follow();
    } else if (this.props.value !== this.#value) this.#take();
    // the label, whether it can be edited
    this.#view.setProps({});
    this.#draw();
    this.#count();
    this.#name();
  }

  /** what #name was last told */
  #named: unknown[] | undefined;

  /** The words the script writes: the boxes of tasks, and the heading of a block shown as its markdown. */
  #name() {
    const { text, languages, disabled } = this.props, now = [text, languages, disabled];
    // (what is drawn later takes them as they are then)
    if (this.#named?.every((x, i) => x === now[i])) return;
    this.#named = now;
    for (const box of this.refs.host.querySelectorAll('.box')) box.setAttribute('aria-label', text?.done ?? 'Done');
    this.#nameTables();
    for (const el of this.refs.host.querySelectorAll<HTMLSelectElement>('.language')) this.#languages(el, el.dataset.rtInfo ?? '');
    // set here, as a strict CSP refuses a style attribute
    if (text?.markdown) this.refs.host.style.setProperty('--rt-markdown', JSON.stringify(text.markdown));
    else this.refs.host.style.removeProperty('--rt-markdown');
  }

  /** what each block's list of languages was last drawn from */
  #drawnLanguages = new WeakMap<HTMLSelectElement, string>();

  /** The languages of a block of code to choose from, with the one it has. */
  #languages(select: HTMLSelectElement, info: string) {
    const { languages: all = [], text, disabled } = this.props, own = languageOf(info, all);
    select.dataset.rtInfo = info;
    select.hidden = !all.length;
    select.disabled = !!disabled;
    select.setAttribute('aria-label', text?.language ?? 'Language');
    const options = [[text?.noLanguage ?? 'No language', ''], ...all.map((l) => [l.label, l.value])];
    // one the app does not know stays
    if (info && !own) options.push([info, info]);
    // the page may draw again at any time, also between a pick's `input` and its `change`: what is picked stays then, and an open list too
    const drawn = JSON.stringify([info, options]);
    if (this.#drawnLanguages.get(select) === drawn) return;
    this.#drawnLanguages.set(select, drawn);
    select.replaceChildren(...options.map(([label, value]) => new Option(label, value)));
    select.value = own?.value ?? info;
  }

  disconnected() {
    this.#stop.abort();
    clearTimeout(this.#mend);
    clearTimeout(this.#left);
    cancelAnimationFrame(this.#frame);
    this.#view.destroy();
  }

  get #schema(): Schema {
    return this.#text.schema;
  }

  /** The editor's state for `value`, with nothing to undo. */
  #fresh(value: string): EditorState {
    this.#text = new MarkdownText(schemaFor(this.props.allow, this.props.levels));
    this.#value = value;
    this.#written = null;
    this.#marks = [];
    const s = this.#schema;
    const li = s.nodes.list_item;
    const newLine: Command = (state, dispatch) => {
      if (state.selection.$from.parent.type !== s.nodes.paragraph) return false;
      dispatch?.(state.tr.replaceSelectionWith(s.nodes.hard_break!.create()).scrollIntoView());
      return true;
    };
    const split: Command = (state, dispatch) => {
      const at = listAt(state.selection.$from);
      return !!at && splitListItem(li!, { checked: at.item.attrs.checked === null ? null : false })(state, dispatch);
    };
    // after Escape, Tab goes on in the page
    const stays = (command: Command): Command => (state, dispatch, view) => !this.#leaving && command(state, dispatch, view);
    const fresh = EditorState.create({
      doc: this.#text.open(value),
      plugins: [
        rules(s, !!this.props.complete, this.#may('taskList')),
        history(),
        keymap({ Enter: linkBefore(!!this.props.complete) }),
        keymap({
          'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo,
          'Mod-b': mark(s, 'bold'), 'Mod-i': mark(s, 'italic'), 'Mod-e': mark(s, 'code'),
          'Mod-Alt-m': () => !!this.props.comments && (this.#comment(), true),
          'Mod-k': () => !!s.marks.link && (this.#openLink(), true),
          Enter: chainCommands(breakCell, endFence, (state, d) => nameLanguage(this.props.languages)(state, d), replaceBlocks, leaveCode, ...(li ? [split] : [])),
          'Shift-Enter': chainCommands(breakCell, exitCode, newLine),
          // what typing just made of itself is again what was typed
          Backspace: chainCommands(undoInputRule, plainAtStart),
          ArrowRight: afterCode,
          Escape: () => !!this.state.card && (this.#hush(), true),
          'Alt-F10': () => this.#tools.focus(),
          'Alt-ArrowUp': move(-1), 'Alt-ArrowDown': move(1),
          Tab: stays(chainCommands(nextCell(1), ...(li ? [sink(li)] : []))), 'Shift-Tab': stays(chainCommands(nextCell(-1), ...(li ? [liftListItem(li)] : []))),
          'Shift-Mod-x': mark(s, 'strikethrough'), 'Shift-Mod-7': toggleList(s, 'orderedList'), 'Shift-Mod-8': toggleList(s, 'bulletList'), 'Shift-Mod-9': toggleList(s, 'taskList'),
          ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].flatMap((n) => {
            // (a Mac takes pictures of the screen with ⌘⇧3 to 5, and Ctrl+Alt writes ² and { on many keyboards)
            const style: Command = (state, d, view) => (n ? this.#heading(n) : setStyle(s, 'p')(state, d, view));
            return [[`Mod-Alt-${n}`, style], ...(MAC ? [] : [[`Ctrl-Shift-${n}`, style]])];
          })),
        }),
        keymap(baseKeymap),
        gapCursor(),
        dropCursor({ color: false, class: 'rt-drop' }),
        tidy(),
        ...(s.nodes.table ? [tableEditing({ allowTableNodeSelection: true }), tables()] : []),
        marks,
        others,
        waiting,
      ],
    });
    // a line after a table to write in, which is not in the markdown
    const more = s.nodes.table && kept(fresh);
    return more ? fresh.apply(more.setMeta('addToHistory', false)) : fresh;
  }

  /** The value set from outside, into the text on the screen: the blocks that differ, and nothing to undo. */
  #take() {
    if (this.#mode === 'markdown' || this.#view.composing) { this.#late = true; return; }
    this.#bring();
  }

  /** What the markdown is by now, into the text: what the writer changed there is one step to undo, and what others did is none. */
  #bring() {
    this.#late = false;
    const { value } = this.props, own = this.#written;
    this.#written = null;
    if (value === this.#value) return;
    if (own && own.theirs !== value) {
      if (own.theirs !== this.#value) this.#become(own.theirs);
      const before = this.#mark();
      if (this.#become(value, true)) this.#marks = [...this.#marks, before, this.#mark()].slice(-20);
    } else this.#become(value);
    this.#follow();
    clearTimeout(this.#mend);
    // two who changed a table at once: one of them puts it right, whoever comes first
    if (this.#text.apart && !this.props.disabled) this.#mend = setTimeout(() => this.#send(this.#text.mended(this.#view.state.doc)), 400 + Math.random() * 2000);
  }

  /** The text becomes `value`; whether that changed what is on the screen. */
  #become(value: string, own = false): boolean {
    this.#value = value;
    const { state } = this.#view;
    const tr = state.tr;
    this.#text.update(tr, value);
    const { docChanged } = tr;
    if (docChanged) {
      stay(tr, state.selection);
      // a format chosen for what is typed next stays chosen
      tr.setStoredMarks(state.storedMarks).setMeta('value', true);
      this.#view.dispatch(own ? closeHistory(tr) : tr.setMeta('addToHistory', false));
      // (what is typed next is a step of its own)
      if (own) this.#view.dispatch(closeHistory(this.#view.state.tr));
    }
    this.#text.is(this.#view.state.doc, value);
    // what somebody else wrote, or what only the markdown shows, is in none of the texts before
    if (!own || !docChanged) this.#marks = [];
    return docChanged;
  }

  #mark() {
    return { doc: this.#view.state.doc, value: this.#value, kept: this.#text.kept() };
  }

  /** Undoes, over the markdown, what was done in the text before, once nothing the writer did in the markdown is left; or does it again. */
  #cross(step: 'undo' | 'redo'): boolean {
    const { value, disabled } = this.props;
    if (disabled || !this.#source || (this.#written && this.#written.theirs !== value) || (step === 'redo' && !this.#crossed)) return false;
    if (!(step === 'undo' ? undoDepth : redoDepth)(this.#view.state)) return false;
    this.#bring();
    STEPS[step]!(this.#view.state, this.#view.dispatch, this.#view);
    this.#crossed = true;
    return true;
  }

  /** The others, where they are in the text. */
  #draw() {
    const { cursors = [], marks: passages = [], value } = this.props;
    // positions in a text that is not on the screen yet: the ones there move along with it
    if (this.#mode === 'markdown' || value !== this.#value || this.#view.composing) return;
    const at = (offset: number) => this.#text.posOf(this.#view.state.doc, lf(value), lf(value.slice(0, offset)).length);
    const marked = [this.#view.state.doc, JSON.stringify(passages)];
    if (!marked.every((x, i) => x === this.#marked[i]) && (passages.length || this.#marked.length)) {
      this.#marked = passages.length ? marked : [];
      this.#view.dispatch(this.#view.state.tr.setMeta(marks, passages.map((m) => ({ ...m, from: at(m.from), to: at(m.to) }))).setMeta('addToHistory', false));
    }
    const now = [this.#view.state.doc, JSON.stringify(cursors)];
    if (now.every((x, i) => x === this.#drawn[i]) || (!cursors.length && !this.#drawn.length)) return;
    this.#drawn = cursors.length ? now : [];
    const { state } = this.#view;
    this.#view.dispatch(state.tr.setMeta(others, cursors.map((c) => ({ ...c, from: at(c.from), to: at(c.to), since: this.#moves.since(c, value) }))).setMeta('addToHistory', false));
  }

  /** Where two positions of the text are in the markdown. */
  #placed(...both: [number, number]): RtPlace {
    const { doc } = this.#view.state;
    const value = lf(this.#value), crlf = value.length !== this.#value.length;
    const [from, to] = both.map((pos) => {
      const offset = this.#text.offsetOf(doc, value, pos);
      return crlf ? offset + (value.slice(0, offset).match(/\n/g)?.length ?? 0) : offset;
    });
    return { from: from!, to: to! };
  }

  /** A comment on what is selected. */
  #comment() {
    const { from, to, $to } = this.#view.state.selection;
    // up to its last letter, and not to the first after it: between the two may be a mark
    const last = from < to && $to.nodeBefore?.isText ? 1 : 0, place = this.#placed(from, to - last);
    place.to += last;
    if (place.from < place.to) this.emit('comment', place);
  }

  /** Tells where the writer is. */
  #say(away = false) {
    let place: RtPlace | null = null;
    if (!away && this.#view.hasFocus() && this.#mode === 'visual') {
      const { anchor, head } = this.#view.state.selection;
      place = this.#placed(anchor, head);
    }
    const said = JSON.stringify(place);
    if (said === this.#place) return;
    this.#place = said;
    this.emit('cursor', place);
  }

  #send(text = this.#text.save(this.#view.state.doc)) {
    if (text === this.#value) return;
    // a value that waits for the end of a word being composed has what somebody else wrote: this edit goes into it
    const all = this.#late ? mergeText(this.#value, text, this.props.value).text : text;
    this.#value = text;
    this.emit('change', all);
    this.#count();
  }

  #count() {
    const over = this.props.maxlength === undefined ? 0 : Math.max(0, this.#value.length - this.props.maxlength);
    if (over !== this.state.over) this.state.over = over;
  }

  #show(mode: 'visual' | 'markdown') {
    this.state.chosen = mode;
    this.state.form = '';
    this.#closeMenu();
    this.emit('mode', mode);
    if (mode === 'visual') {
      this.#take();
      // (what was marked meanwhile, and where the others are by now)
      this.#draw();
      this.#follow();
      requestAnimationFrame(() => this.#view.focus());
    } else {
      this.#follow();
      requestAnimationFrame(() => { this.root.querySelector('textarea')?.focus(); this.#follow(); });
    }
  }

  #run(command: Command): boolean {
    if (this.props.disabled) return false;
    const done = command(this.#view.state, this.#view.dispatch, this.#view);
    this.#view.focus();
    return done;
  }

  /** A command for the markdown: its name, or itself. */
  #order(detail: string | TextCommand) {
    this.#source?.dispatchEvent(new CustomEvent('rt-command', { detail }));
  }

  /** The buttons over the markdown: what the line is, and nothing pressed. */
  #followText() {
    const field = this.#source?.querySelector('textarea');
    const at = field ? headingAt({ text: field.value, start: field.selectionStart, end: field.selectionEnd }) : 0;
    for (const el of this.refs.toolbar.querySelectorAll<HTMLElement>('[data-rt-command]')) {
      if (el.dataset.rtCommand === 'style') (el as HTMLSelectElement).value = at ? String(at) : 'p';
      if (el.hasAttribute('aria-pressed')) el.setAttribute('aria-pressed', 'false');
      el.removeAttribute('aria-disabled');
      el.removeAttribute('disabled');
    }
    this.#dock();
  }

  /** The buttons, as the formats are where the cursor is. */
  #follow() {
    if (this.#mode === 'markdown') return this.#followText();
    const { state } = this.#view;
    const on = formats(state);
    const style = styleAt(state);
    for (const el of this.refs.toolbar.querySelectorAll<HTMLElement>('[data-rt-command]')) {
      const name = el.dataset.rtCommand!;
      if (name === 'style') (el as HTMLSelectElement).value = style;
      else if (Object.hasOwn(STEPS, name)) el.setAttribute('aria-disabled', String(!this.#step(name)));
      else if (name === 'comment') el.setAttribute('aria-disabled', String(state.selection.empty));
      else if (name !== 'divider' && name !== 'file' && name !== 'insert') el.setAttribute('aria-pressed', String(on.has(name) || name === `h${style}`));
    }
    // what a cell cannot be or have in it
    for (const name of ['style', 'bulletList', 'orderedList', 'taskList', 'quote', 'codeBlock', 'heading']) {
      this.refs.toolbar.querySelector(`[data-rt-command="${name}"]`)?.toggleAttribute('disabled', on.has('table'));
    }
    this.#dock();
    if (this.state.inLink !== on.has('link')) this.state.inLink = on.has('link');
    const { doc } = state;
    this.refs.host.toggleAttribute('data-empty', doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph' && !doc.firstChild!.content.size);
  }

  #press(name: string) {
    const s = this.#schema;
    const wanted = /^h([1-6])$/.exec(name)?.[1] ?? (name === 'heading' ? '2' : undefined);
    if (name === 'insert') { this.#openInsert(); return; }
    if (this.#source) {
      if ((name === 'undo' || name === 'redo') && this.#cross(name)) { this.#back(); return; }
      if (name === 'table') this.#newTable();
      else this.#order(wanted ? `h${levelOf(s, Number(wanted))}` : name);
      return;
    }
    if (wanted) this.#heading(Number(wanted));
    else if (name === 'bold' || name === 'italic' || name === 'strikethrough' || name === 'code') this.#run(mark(s, name));
    else if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') this.#run(toggleList(s, name));
    else if (name === 'quote') this.#run(toggleQuote(s));
    else if (name === 'codeBlock') this.#run(setStyle(s, styleAt(this.#view.state) === 'code' ? 'p' : 'code'));
    else if (name === 'divider') this.#run(insertDivider(s));
    else if (name === 'table') this.#newTable();
    else if (Object.hasOwn(STEPS, name)) this.#run(this.#command(name));
    else if (name === 'link') this.#openLink();
    else if (name === 'file') this.#choose();
    else if (name === 'comment') this.#comment();
  }

  /** A heading, the nearest the text may have, or plain text again. */
  #heading(n: number): boolean {
    const level = String(levelOf(this.#schema, n));
    return this.#run(setStyle(this.#schema, styleAt(this.#view.state) === level ? 'p' : level));
  }

  /** What a button does that is no format: it can be done, or not. */
  #command(name: string): Command {
    const li = this.#schema.nodes.list_item;
    return name === 'indent' || name === 'outdent' ? (li ? (name === 'indent' ? sinkListItem : liftListItem)(li) : () => false) : STEPS[name]!;
  }

  #step(name: string): boolean {
    const { state } = this.#view;
    // (a command asked whether it can would look at the whole history)
    return name === 'undo' ? undoDepth(state) > 0 : name === 'redo' ? redoDepth(state) > 0 : this.#command(name)(state);
  }

  /** What is copied, for where there are no formats: its markdown, or the text alone of a part of one line. */
  #copied({ content }: Slice): string {
    const text = content.textBetween(0, content.size, '\n\n', (n) => n.type.spec.leafText?.(n) ?? '');
    let only = content;
    while (only.childCount === 1 && !only.firstChild!.isLeaf && !only.firstChild!.isTextblock) only = only.firstChild!.content;
    const image = only.childCount === 1 && only.firstChild!.type.name === 'image';
    copied = null;
    if (!image && (only.childCount < 2 || only.firstChild!.isInline)) return text;
    const markdown = this.#text.copy(image ? Fragment.from(this.#schema.nodes.paragraph!.create(null, only)) : content);
    copied = { markdown: lf(markdown).trim(), text };
    return markdown;
  }

  /** Reads what is pasted, by the formats the text may have at that time. */
  #parser(): DOMParser {
    const parser: Pick<DOMParser, 'parseSlice'> = {
      parseSlice: (dom, options) => {
        wordLists(dom as unknown as ParentNode);
        return DOMParser.fromSchema(this.#schema).parseSlice(dom, options);
      },
    };
    return parser as DOMParser;
  }

  #read(markdown: string): Node[] {
    const s = this.#schema;
    try {
      return readBlocks(s, markdown);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      return [s.nodes.markdown!.create(null, s.text(markdown))];
    }
  }

  /** `markdown` in at the cursor, wherever the focus is. */
  #insert(markdown: string, block: boolean): boolean {
    if (this.props.disabled) return false;
    const { state } = this.#view;
    const nodes = this.#read(markdown);
    if (!nodes.length) return true;
    if (state.selection.$from.parent.type.spec.code && !block) {
      this.#view.dispatch(state.tr.insertText(markdown));
      return true;
    }
    return insertNodes(nodes, block)(state, this.#view.dispatch, this.#view);
  }

  // Tables ---------------------------------------------------------------------------------------------------------

  #words(): TableWords {
    const { text } = this.props;
    return { column: text?.column ?? 'Column', row: text?.row ?? 'Row', addColumn: text?.addColumn ?? 'Add a column', addRow: text?.addRow ?? 'Add a row' };
  }

  #nameTables() {
    const words = this.#words();
    for (const b of this.refs.host.querySelectorAll<HTMLElement>('.rt-handle, .rt-add')) {
      const name = b.dataset.rtHandle ? words[b.dataset.rtHandle as 'column' | 'row'] : b.dataset.rtGrow === 'row' ? words.addRow : words.addColumn;
      if (b.title === name) continue;
      b.title = name;
      b.setAttribute('aria-label', name);
      if (b.dataset.label) b.dataset.label = name;
    }
  }

  /** Whether there is little room, or a finger: the menus are at the bottom then. */
  get #small(): boolean {
    return !!globalThis.matchMedia?.('(pointer: coarse), (max-width: 40rem)').matches;
  }

  /** A merged cell came in a paste, which is put in now. */
  #merged() {
    this.state.merged = true;
    this.#pasting = true;
    setTimeout(() => { this.#pasting = false; });
  }

  #menus(signal: AbortSignal) {
    const { pop } = this.refs;
    pop.addEventListener('toggle', (e) => {
      // (said a little later: another menu may be there by then, or be about to)
      if ((e as ToggleEvent).newState === 'closed' && !this.#showing && !pop.matches(':popover-open')) this.#closeMenu();
    }, { signal });
    pop.addEventListener('keydown', (e) => this.#menuKey(e), { signal });
    const size = (e: Event) => {
      const at = (e.target as Element).closest<HTMLElement>('[data-rt-size]')?.dataset.rtSize!.split(' ').map(Number);
      if (at) [this.state.across, this.state.down] = [at[0]!, at[1]!];
    };
    pop.addEventListener('pointerover', size, { signal });
    pop.addEventListener('focusin', size, { signal });
  }

  /** a finger writes: the buttons are above the keyboard */
  get #fingers(): boolean {
    return this.#row.fingers;
  }

  /** the field of the markdown, where it is shown */
  get #input(): HTMLTextAreaElement | null {
    return this.#source?.querySelector('textarea') ?? null;
  }

  /** One writes: the focus is in here, and over the markdown not in its preview. */
  get #writes(): boolean {
    const at = document.activeElement, source = this.#source;
    return !this.props.disabled && this.root.contains(at) && (!source?.contains(at) || at === this.#input);
  }

  /** how high what stands above the keyboard is */
  #height(on = true): number {
    const { toolbar, panel, card } = this.refs;
    return !on ? 0 : this.state.form ? panel.offsetHeight : toolbar.offsetHeight + (this.state.card ? card.offsetHeight : 0);
  }

  /** The buttons for where the writer is; for a finger, above the keyboard while one writes: the link's fields, when they are asked for. */
  #dock() {
    const { toolbar, panel, cells, host } = this.refs;
    const text = this.#mode === 'markdown';
    const finger = this.#fingers;
    const { state } = this.#view, list = text ? this.#inItem() : !!listAt(state.selection.$from), table = !text && !!cellAt(state);
    const held = this.#held, was = held?.getBoundingClientRect().left ?? 0;
    let changed = cells.hidden !== !(table && this.#small);
    cells.hidden = !(table && this.#small);
    for (const el of toolbar.querySelectorAll<HTMLElement>('[data-rt-touch]')) {
      const hide = !this.#fingers || (el.dataset.rtTouch === 'list' ? !list : el.dataset.rtTouch === 'text' && (list || table));
      if (el.hidden !== hide) { el.hidden = hide; changed = true; }
    }
    for (const el of [toolbar, panel]) if (el.popover !== (finger ? 'manual' : null)) el.popover = finger ? 'manual' : null;
    clearTimeout(this.#left);
    if (!finger) { this.#tell(0); this.#showCard(!text && this.#writes); return; }
    // what is for this place is at the start of the row
    if (changed) toolbar.scrollLeft = held?.checkVisibility() ? toolbar.scrollLeft + held.getBoundingClientRect().left - was : 0;
    const show = (on: boolean) => {
      if (on && !this.#row.height) this.#row.keyboard();
      const form = !!this.state.form;
      for (const [el, open] of [[toolbar, on && !form], [panel, on && form]] as const) if (el.matches(':popover-open') !== open) el.togglePopover(open);
      this.#showCard(on && !text);
      this.#tell(this.#height(on));
      this.#row.more();
      if (!on) for (const el of [host, this.root.querySelector<HTMLElement>('.source')]) el?.style.removeProperty('--rt-room');
    };
    if (this.props.disabled) show(false);
    else if (this.#writes) show(true);
    // a moment later: what a finger is on must not move away under it
    else this.#left = setTimeout(() => show(this.#writes), 200);
  }

  /** Whether the line of the markdown one is in is an item of a list. */
  #inItem(): boolean {
    const input = this.#input, to = input?.selectionStart ?? 0;
    return !!input && /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]/.test(input.value.slice(input.value.lastIndexOf('\n', to - 1) + 1).split('\n', 1)[0]!);
  }

  /** Does what a button of the row says; the button stays under the finger, whatever comes and goes beside it. */
  #hold(button: HTMLElement, act: () => void) {
    this.#held = button;
    act();
    this.#held = null;
  }

  /** Tells the page how much of its end is under the buttons. */
  #tell(height: number) {
    if (this.#row.tell(height) && height) requestAnimationFrame(() => !this.#stop.signal.aborted && this.#reveal());
  }

  /** Scrolls to where the writer is, clear of the bars. */
  #reveal() {
    const { bar, host } = this.refs, input = this.#input;
    if (input) {
      // (a browser does it itself where nothing lies over the text)
      if (this.#fingers && document.activeElement === input) revealCaret(input, bar, this.root.querySelector('.source')!, this.#row.height);
      return;
    }
    if (!this.#view.hasFocus()) return;
    const { selection } = this.#view.state;
    const node = selection instanceof NodeSelection ? this.#view.nodeDOM(selection.from) : null;
    reveal(this.#view.dom, () => (node instanceof Element ? node.getBoundingClientRect() : this.#view.coordsAtPos(selection.head, 1)), bar, host, this.#row.height);
  }

  /** A button of a table was pressed: at its edge, over a column, beside a row, or in a menu. */
  #inTable(el: HTMLElement) {
    if (this.props.disabled) return;
    const { rtHandle, rtGrow, rtCell, rtMenu, rtAction, rtSize } = el.dataset;
    if (rtHandle) {
      // the cursor goes to that column, or that row
      const pos = this.#view.posAtDOM(el.parentElement!.lastElementChild!, 0);
      const { state } = this.#view, there = cellAt(state, pos)!, here = cellAt(state);
      const same = here?.pos === there.pos ? here : { row: 0, col: 0 };
      const [row, col] = rtHandle === 'column' ? [same.row, there.col] : [there.row, same.col];
      if (here?.pos !== there.pos || here.row !== row || here.col !== col) {
        const at = cellPos(there.table, there.pos, row, col) + 1;
        this.#run((s, d) => { d?.(s.tr.setSelection(TextSelection.create(s.doc, at + there.table.child(row).child(col).content.size))); return true; });
      }
      this.#openMenu(rtHandle as 'column' | 'row', el);
    } else if (rtGrow) this.#run(grow(this.#view.posAtDOM(el.parentElement!.querySelector('tbody')!, 0) - 1, rtGrow as 'column' | 'row'));
    else if (rtCell) this.#run(nextCell(+rtCell as 1 | -1));
    else if (rtMenu) this.#openMenu(rtMenu as 'column' | 'row', el);
    else if (rtAction?.startsWith(ENTRY)) { if (!el.ariaDisabled) this.#enter(rtAction.slice(ENTRY.length)); }
    else if (rtAction && !el.ariaDisabled) {
      this.#closeMenu();
      this.#run(change(rtAction as TableAction));
    } else if (rtSize) {
      const [cols, rows] = rtSize.split(' ').map(Number);
      this.#closeMenu();
      this.#putTable(cols!, rows!);
    }
  }

  /** The button that makes a table: which size, or a small one where there is no room to choose. */
  #newTable() {
    if (this.props.disabled || !this.#schema.nodes.table) return;
    const { text } = this.props;
    if (this.#small || !this.refs.pop.showPopover) { this.#putTable(3, 3); return; }
    if (this.state.menu === 'size') { this.#closeMenu(); return; }
    this.state.squares = Array.from({ length: 30 }, (_, i) => {
      const column = i % 6 + 1, row = Math.floor(i / 6) + 1;
      return { key: `${column} ${row}`, column, row, name: text?.tableSizeOf?.(column, row) ?? `${column} ${column === 1 ? 'column' : 'columns'}, ${row} ${row === 1 ? 'row' : 'rows'}` };
    });
    [this.state.across, this.state.down] = [3, 3];
    this.state.items = [];
    const button = this.refs.toolbar.querySelector<HTMLElement>('[data-rt-command="table"]');
    // chosen in the menu: where that is
    this.#showMenu('size', text?.table ?? 'Table', this.state.menu || !button ? undefined : button);
  }

  #putTable(cols: number, rows: number) {
    if (this.#source) this.#order(tableText(cols, rows));
    else this.#run(insertTable(cols, rows));
  }

  #openMenu(kind: 'column' | 'row', from: HTMLElement) {
    const { state } = this.#view, at = cellAt(state), text = this.props.text;
    if (!at) return;
    const align = at.table.firstChild!.child(at.col).attrs.align as string | null;
    const all: Array<[TableAction, string, boolean?]> = kind === 'column' ? [
      ['columnBefore', text?.columnBefore ?? 'Add column left'], ['columnAfter', text?.columnAfter ?? 'Add column right'],
      ['columnLeft', text?.columnLeft ?? 'Move left'], ['columnRight', text?.columnRight ?? 'Move right'],
      ['alignLeft', text?.alignLeft ?? 'Align left', !align || align === 'left'], ['alignCenter', text?.alignCenter ?? 'Align center', align === 'center'], ['alignRight', text?.alignRight ?? 'Align right', align === 'right'],
      ['deleteColumn', text?.deleteColumn ?? 'Delete column'], ['deleteTable', text?.deleteTable ?? 'Delete table'],
    ] : [
      ['rowBefore', text?.rowBefore ?? 'Add row above'], ['rowAfter', text?.rowAfter ?? 'Add row below'], ['rowUp', text?.rowUp ?? 'Move up'], ['rowDown', text?.rowDown ?? 'Move down'],
      ['deleteRow', text?.deleteRow ?? 'Delete row'], ['deleteTable', text?.deleteTable ?? 'Delete table'],
    ];
    this.state.items = all.map(([action, name, on]): RtMenuItem => ({ action, name, on: on ?? null, off: !can(at, action) || !!busy(state, at, action), gone: action.startsWith('delete') }));
    // who it waits for: in the column, or else anywhere in the table
    const own = all.map(([a]) => a !== 'deleteTable' && can(at, a) && busy(state, at, a)).find((x) => x), other = busy(state, at, 'deleteTable');
    const says = kind === 'column' ? text?.writingInColumn ?? ((name: string) => `${name} is writing in this column`) : text?.writingInRow ?? ((name: string) => `${name} is writing in this row`);
    const inOwn = kind === 'column' ? busy(state, at, 'deleteColumn') : busy(state, at, 'deleteRow');
    this.state.busy = inOwn ? says(inOwn) : own || other ? (text?.writingInTable ?? ((name: string) => `${name} is writing in this table`))((own || other)!) : '';
    this.#showMenu(kind, kind === 'column' ? text?.column ?? 'Column' : text?.row ?? 'Row', from);
  }

  /** Opens the menu beside `from` (where it was, without one), or at the bottom of a phone, with its first choice in focus. */
  #showMenu(menu: string, name: string, from?: HTMLElement) {
    const { pop } = this.refs;
    if (from) this.#anchor = () => from.getBoundingClientRect();
    this.state.menuOf = name;
    this.state.menu = menu;
    this.state.sheet = this.#small && menu !== 'size';
    if (menu === 'size' || menu === 'insert') this.state.busy = '';
    this.#showing = true;
    requestAnimationFrame(() => {
      this.#showing = false;
      if (!this.state.menu) return;
      if (!pop.matches(':popover-open')) pop.showPopover();
      this.#stands();
      pop.querySelector<HTMLElement>('button[tabindex="0"], .item:not([aria-disabled])')?.focus();
      // (none that can be chosen: the keys still are the menu's)
      if (!pop.contains(document.activeElement)) pop.querySelector<HTMLElement>('.item')?.focus();
    });
  }

  #stands() {
    const { pop } = this.refs;
    pop.style.removeProperty('left');
    pop.style.removeProperty('top');
    if (this.state.sheet) return;
    const a = this.#anchor(), b = pop.getBoundingClientRect();
    const below = a.bottom + 4 + b.height <= innerHeight || a.top < innerHeight - a.bottom;
    pop.style.left = `${Math.max(8, Math.min(a.left, innerWidth - b.width - 8))}px`;
    pop.style.top = `${Math.max(8, below ? Math.min(a.bottom + 4, innerHeight - b.height - 8) : a.top - 4 - b.height)}px`;
  }

  #closeMenu() {
    if (!this.state.menu) return;
    if (this.#slash !== null) this.#endSlash();
    this.state.menu = '';
    this.state.items = [];
    this.state.busy = '';
    const { pop } = this.refs;
    const within = pop.contains(document.activeElement);
    if (pop.matches(':popover-open')) pop.hidePopover();
    if (within) this.#back();
  }

  /** To where one writes. */
  #back() {
    if (this.#source) this.#source.querySelector('textarea')?.focus();
    else this.#view.focus();
  }

  #menuKey(e: KeyboardEvent) {
    const size = this.state.menu === 'size';
    const all = [...this.refs.pop.querySelectorAll<HTMLElement>(size ? '[data-rt-size]' : '.item')];
    const now = all.indexOf(document.activeElement as HTMLElement), wide = size ? 6 : 1;
    const by = { ArrowDown: wide, ArrowUp: -wide, ArrowRight: size ? 1 : 0, ArrowLeft: size ? -1 : 0 }[e.key];
    if (e.key === 'Escape' || e.key === 'Tab') this.#closeMenu();
    else if (!size && (e.key === 'Home' || e.key === 'End')) all.at(e.key === 'Home' ? 0 : -1)?.focus();
    else if (by === undefined) return;
    else if (size) {
      const next = now + by;
      if (next >= 0 && next < all.length && (wide === Math.abs(by) || Math.floor(next / 6) === Math.floor(now / 6))) all[next]!.focus();
    } else if (by) all[(now + by + all.length) % all.length]!.focus();
    e.preventDefault();
    e.stopPropagation();
  }

  // What is put in ------------------------------------------------------------------------------------------------

  /** The menu's entries: the app's own, and what the text may have; after a `/` also what its line can be. */
  #entries(all: boolean): RtMenuItem[] {
    const { text, files, entries = [] } = this.props, s = this.#schema, { state } = this.#view;
    const source = !!this.#source, cell = !source && !!cellAt(state), code = !source && !!state.selection.$from.parent.type.spec.code;
    const fits = (command: Command) => source || command(state);
    const own: Array<[string, string, boolean, boolean]> = [
      ['file', text?.file ?? 'File', !!files, !code],
      ['table', text?.table ?? 'Table', !!s.nodes.table, !cell && !code],
      ['quote', text?.quote ?? 'Quote', !!s.nodes.quote, !cell && fits(toggleQuote(s))],
      ['codeBlock', text?.codeBlock ?? 'Code', !!s.nodes.code_block, !cell && fits(setStyle(s, 'code'))],
      ['divider', text?.divider ?? 'Divider', !!s.nodes.divider, !cell && fits(insertDivider(s))],
      ...(all ? [
        ...(this.props.levels ?? [1, 2, 3]).map((n): [string, string, boolean, boolean] => [`h${n}`, text?.headingOf?.(n) ?? `Heading ${n}`, !!s.nodes.heading, !cell]),
        ['bulletList', text?.bulletList ?? 'Bulleted list', this.#may('bulletList'), !cell], ['orderedList', text?.orderedList ?? 'Numbered list', this.#may('orderedList'), !cell], ['taskList', text?.taskList ?? 'Task list', this.#may('taskList'), !cell],
      ] satisfies Array<[string, string, boolean, boolean]> : []),
    ];
    const item = (id: string, name: string, on = true): RtMenuItem => ({ action: ENTRY + id, name, on: null, off: !on, gone: false });
    const instead = new Map(entries.filter((e) => own.some(([id]) => id === e.id)).map((e) => [e.id, e.label]));
    return [
      // (markdown put into code would be code)
      ...entries.filter((e) => !instead.has(e.id)).map((e) => item(e.id, e.label, !code)),
      ...own.filter(([id, , there]) => there || instead.has(id)).map(([id, name, , on]) => item(id, instead.get(id) ?? name, instead.has(id) ? !code : on)),
    ];
  }

  #may(format: 'bulletList' | 'orderedList' | 'taskList'): boolean {
    return !this.props.allow || this.props.allow.includes(format);
  }

  #openInsert() {
    if (this.props.disabled) return;
    if (this.state.menu) { this.#closeMenu(); return; }
    const button = this.refs.toolbar.querySelector<HTMLElement>('[data-rt-command="insert"]');
    this.state.items = this.#entries(false);
    if (this.state.items.length) this.#showMenu('insert', this.props.text?.insert ?? 'Insert', button ?? this.refs.toolbar);
  }

  /** One of them was chosen. */
  #enter(id: string) {
    const from = this.#slash;
    if (from !== null) {
      this.#endSlash();
      const { state } = this.#view;
      this.#view.dispatch(state.tr.delete(from, state.selection.head));
    }
    // the table's size is asked for in the menu's place
    if (id !== 'table' || this.#small) this.#closeMenu();
    if (this.props.entries?.some((e) => e.id === id)) {
      this.#closeMenu();
      this.#back();
      this.emit('entry', id);
    } else if (id === 'table') this.#newTable();
    else this.#press(id);
  }

  /** What is typed after a `/` chooses from the menu, which goes away when there is nothing like it. */
  #complete(tr: Transaction) {
    const { state } = this.#view, { selection } = state;
    if (this.#slashed) {
      this.#slashed = false;
      this.#slash = selection.head - 1;
      this.state.now = '';
    } else if (this.#slash !== null) this.#slash = tr.mapping.map(this.#slash);
    else return;
    const from = this.#slash, at = state.doc.resolve(from);
    const typed = selection.empty && selection.head > from && at.sameParent(selection.$head) ? at.parent.textBetween(at.parentOffset, selection.$head.parentOffset, null, '\n') : '';
    const said = typed.slice(1).toLowerCase();
    const items = typed.startsWith('/') && !/^\s|\n/.test(said) ? this.#entries(true).filter((i) => !i.off && i.name.toLowerCase().includes(said)) : [];
    if (!items.length) {
      if (this.state.menu === 'slash') this.#closeMenu(); else this.#endSlash();
      return;
    }
    this.state.items = items;
    if (!items.some((i) => i.action === this.state.now)) this.state.now = items[0]!.action;
    this.state.busy = '';
    this.state.menuOf = this.props.text?.insert ?? 'Insert';
    this.state.menu = 'slash';
    this.state.sheet = false;
    this.#anchor = () => this.#view.coordsAtPos(Math.min(from, this.#view.state.doc.content.size));
    requestAnimationFrame(() => {
      if (this.state.menu !== 'slash') return;
      const { pop } = this.refs;
      if (!pop.matches(':popover-open')) pop.showPopover();
      this.#stands();
      this.#view.setProps({});
    });
  }

  #endSlash() {
    this.#slash = null;
    this.state.now = '';
    this.#view.setProps({});
  }

  #slashKey(e: KeyboardEvent): boolean {
    if (this.#slash === null || this.state.menu !== 'slash' || e.isComposing) return false;
    const { items } = this.state, now = items.findIndex((i) => i.action === this.state.now);
    if (e.key === 'Escape') this.#closeMenu();
    else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) this.#enter(items[Math.max(0, now)]!.action.slice(ENTRY.length));
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      this.state.now = items[(now + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]!.action;
      this.#view.setProps({});
      requestAnimationFrame(() => this.refs.pop.querySelector('.now')?.scrollIntoView({ block: 'nearest' }));
    } else return false;
    e.stopPropagation();
    return true;
  }

  // Links and pictures ---------------------------------------------------------------------------------------------

  /** The fields for a link, or for what a picture shows. */
  #open(form: 'link' | 'image', field: string) {
    this.state.wrong = false;
    this.state.form = form;
    this.#dock();
    requestAnimationFrame(() => { if (!this.refs.panel.contains(document.activeElement)) this.refs.panel.querySelector<HTMLElement>(field)?.focus(); });
  }

  #openLink() {
    if (this.state.form) return this.#closeForm();
    if (this.props.disabled) return;
    const { state } = this.#view;
    if (state.selection.$from.parent.type.spec.code) return;
    const link = linkAt(state), text = linkText(state);
    const known = link && this.props.links?.some((l) => l.value === link.href);
    const selected = state.doc.textBetween(state.selection.from, state.selection.to, ' ').trim();
    this.state.to = known ? link.href : '';
    // an address that is selected is where the link leads
    this.state.href = link && !known ? link.href.replace(/^(mailto|tel):/, '') : !link && address(selected, true) ? selected : '';
    this.state.named = text !== undefined;
    this.state.words = text ?? '';
    this.#open('link', this.props.links?.length && !this.state.href ? 'select' : 'input');
  }

  #closeForm() {
    this.state.form = '';
    this.state.wrong = false;
    this.#view.focus();
    this.#dock();
  }

  #set() {
    if (this.state.form === 'image') {
      this.#run(describe(this.state.words.trim()));
      this.#closeForm();
      return;
    }
    const { to, href, named, words } = this.state;
    const target = to || address(href, this.props.complete);
    if (!target) {
      this.state.wrong = true;
      this.refs.panel.querySelector('input')?.focus();
      return;
    }
    // without a text the link says where it leads
    const name = to ? (this.props.links?.find((l) => l.value === to)?.label.replace(/^.* › /, '') ?? to) : href.trim();
    this.#run(setLink(target, name, named && words.trim() ? words : ''));
    this.#closeForm();
  }

  /** The card at the link the cursor is in, or at the picture that is selected; while one types there is none. */
  #showCard(on: boolean) {
    const { card } = this.refs, { state } = this.#view;
    if (!('showPopover' in card)) return;
    const image = imageAt(state), link = state.selection.empty ? linkAt(state) : undefined;
    const kind = !on || this.#quiet || this.state.form ? '' : image ? 'image' : link ? 'link' : '';
    if (kind === 'image') {
      const { says, width } = pictureOf(image!.attrs.alt as string);
      this.state.says = says;
      this.state.width = width;
    }
    else if (kind) {
      const own = this.props.lead?.(link!.href), place = this.props.links?.find((l) => l.value === link!.href);
      const lead: RtLead = own ?? (place ? { name: place.label } : { href: link!.href });
      this.state.says = lead.name || link!.href;
      this.state.opens = lead.href && OPENS.test(lead.href) ? lead.href : '';
    }
    this.state.card = kind;
    if (card.matches(':popover-open') === !kind) card.togglePopover(!!kind);
    cancelAnimationFrame(this.#frame);
    // once it is drawn
    if (kind) this.#frame = requestAnimationFrame(() => (this.#fingers ? this.#tell(this.#height()) : this.#put()));
    if (kind) this.#put();
  }

  /** The card under its link or picture, or over it where there is more room; for a finger above the buttons. */
  #put() {
    const { card, toolbar } = this.refs, { state } = this.#view;
    if (this.#fingers) { card.style.setProperty('--rt-tools', `${toolbar.offsetHeight}px`); return; }
    const link = linkAt(state), node = imageAt(state) && this.#view.nodeDOM(state.selection.from);
    let at: { left: number; top: number; bottom: number };
    if (node instanceof Element) at = node.getBoundingClientRect();
    else {
      const here = this.#view.coordsAtPos(state.selection.head), start = link && this.#view.coordsAtPos(link.from);
      at = { left: start && Math.abs(start.top - here.top) < 4 ? start.left : here.left, top: here.top, bottom: here.bottom };
    }
    const box = this.#view.dom.getBoundingClientRect(), own = card.getBoundingClientRect();
    const under = at.bottom + 6, over = at.top - 6 - own.height, low = innerHeight - own.height - 8;
    card.style.left = `${Math.max(8, Math.min(at.left, innerWidth - own.width - 8))}px`;
    card.style.top = `${under <= low ? under : over >= 8 ? over : low}px`;
    // scrolled away
    card.style.visibility = at.bottom < Math.max(0, box.top) || at.top > Math.min(innerHeight, box.bottom) ? 'hidden' : '';
  }

  #hush() {
    this.#quiet = true;
    this.#dock();
  }

  #onCard(what: string, width = '') {
    if (this.props.disabled) return;
    if (what === 'edit') this.#openLink();
    else if (what === 'remove') this.#run(imageAt(this.#view.state) ? (s, d) => (d?.(s.tr.deleteSelection().scrollIntoView()), true) : unlink);
    else if (what === 'size') this.#run(setWidth(Number(width) || null));
    else if (what === 'describe') {
      this.state.words = this.state.says;
      this.#open('image', 'input');
    } else if (what === 'replace') this.#choose(true);
  }

  // Files ----------------------------------------------------------------------------------------------------------

  /** Files pasted or dropped: whether they are the editor's, or at least not to be read as a text. */
  #came(e: Event, data: DataTransfer | null, pos: number): boolean {
    const files = filesOf(data);
    if (!files.length || e.defaultPrevented) return false;
    if (this.props.files && !this.props.disabled) {
      e.preventDefault();
      this.#hand(files, pos);
    }
    return true;
  }

  /** The app is given the files, and each has its place in the text until it says what stands there. */
  #hand(all: File[], pos: number, instead = false) {
    const { files, refused } = sort(this.props.files ?? '', all);
    this.state.refused = refused;
    if (!files.length) return;
    this.#view.dispatch(wait(this.#view.state.tr, files.map(({ id, file }) => ({ id, name: file.name, pos, instead }))));
    this.emit('files', { files });
  }

  #choose(instead = false) {
    const { files } = this.props;
    if (!files || this.props.disabled) return;
    const pictures = files.split(',').filter((a) => /^\s*(?:image\/|\*)/.test(a)).map((a) => (a.includes('/') ? a : 'image/*')).join();
    // where the cursor is by then: somebody else's edit may move it while one looks for the file
    choose(instead ? pictures : files, !instead, (all) => {
      if (this.#stop.signal.aborted || !all.length) return;
      const { state } = this.#view;
      this.#hand(all, state.selection.from, instead && !!imageAt(state));
    });
  }

  /** What stands for a file is known, or that it does not go in. */
  #stand({ id, markdown, block }: RtPlaced): boolean {
    const spot = spots(this.#view.state).find((s) => s.id === id);
    const source = this.#source;
    if (spot && (markdown === null || source)) this.#view.dispatch(drop(this.#view.state.tr.setMeta('addToHistory', false), id));
    // the markdown is shown by now, or it was then: at the cursor there
    if (source) return !source.dispatchEvent(new CustomEvent<RtPlaced>('rt-place', { detail: { id, markdown, ...(block ? { block } : {}) }, cancelable: true }));
    if (markdown === null) return true;
    if (!spot) return this.#insert(markdown, !!block);
    this.#view.dispatch(fill(this.#view.state, spot, this.#read(markdown), !!block));
    return true;
  }

  /** Says which files are on their way. */
  #waits() {
    const names = spots(this.#view.state).map((s) => s.name).join(', ');
    if (names !== this.state.waits) this.state.waits = names;
  }

  /** An address pasted over selected words links them. */
  #pasteAddress(text: string): boolean {
    const { selection } = this.#view.state;
    const target = /\s/.test(text.trim()) ? undefined : address(text, true);
    if (selection.empty) return !this.#plain && !!this.#schema.marks.link && this.#run(pasteLink(text.trim(), !!this.props.complete));
    if (!target || !selection.$from.sameParent(selection.$to)) return false;
    return this.#run(setLink(target, ''));
  }

  /** The text of a paste read as markdown, where it is that and the writer did not ask for it as it is. */
  #pasteMarkdown(text: string, html: string): Slice | null {
    if (this.#plain || !saysNothing(html) || !isMarkdown(text, this.#schema)) return null;
    const nodes = fromMarkdown(this.#schema, text);
    return nodes.length ? asSlice(nodes) : null;
  }
}

/** The buttons that do a step. In and out are the list's of the text's schema (#command). */
const STEPS: Record<string, Command> = { undo, redo, moveUp: move(-1), moveDown: move(1), indent: () => false, outdent: () => false };

/** The lines are headings of that level, and stay so. */
const toHeading = (n: number): TextCommand => (s) => (headingAt(s) === n ? s : heading(n as 1)(s));

/** what the action of an entry of the menu to put something in begins with */
const ENTRY = 'insert:';
let menus = 0;
/** what was copied last as markdown, and its text */
let copied: { markdown: string; text: string } | null = null;

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** The addresses the card opens; the app says of its own where they lead (`lead`). */
const OPENS = /^(?:https?:|mailto:|tel:)|^(?:[/?]|\.\.?\/)(?![/\\])/i;

/** With every line's end as the document has it. */
const lf = (text: string) => text.replace(/\r\n/g, '\n');

/** A block of code, with its language over it, where the app names some. */
class Code implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  #node: Node;
  #select: HTMLSelectElement;
  #draw: (select: HTMLSelectElement, info: string) => void;

  constructor(node: Node, view: EditorView, pos: () => number | undefined, draw: (select: HTMLSelectElement, info: string) => void) {
    this.#node = node;
    this.#draw = draw;
    this.dom = document.createElement('div');
    this.dom.className = 'code';
    const select = this.#select = document.createElement('select');
    select.className = 'language';
    select.contentEditable = 'false';
    select.addEventListener('change', (e) => {
      e.stopPropagation();
      const at = pos();
      if (at === undefined || !view.editable) return;
      view.dispatch(closeHistory(view.state.tr).setNodeMarkup(at, null, { ...this.#node.attrs, info: select.value }));
      view.focus();
    });
    const pre = document.createElement('pre');
    this.contentDOM = document.createElement('code');
    this.contentDOM.spellcheck = false;
    pre.append(this.contentDOM);
    this.dom.append(select, pre);
    draw(select, node.attrs.info as string);
  }
  update(node: Node): boolean {
    if (node.type !== this.#node.type) return false;
    if (node.attrs.info !== this.#node.attrs.info) this.#draw(this.#select, node.attrs.info as string);
    this.#node = node;
    return true;
  }
  stopEvent(e: Event): boolean {
    return e.target === this.#select;
  }
  ignoreMutation(m: { target: globalThis.Node; type: string }): boolean {
    return m.type !== 'selection' && !this.contentDOM.contains(m.target);
  }
}

/** An item of a list, with a box to tick when it is a task. */
class Item implements NodeView {
  dom: HTMLLIElement;
  contentDOM: HTMLElement;
  #node: Node;
  #box: HTMLInputElement | null = null;
  /** the box with a finger's room around it */
  #tick: HTMLLabelElement | null = null;

  constructor(node: Node, view: EditorView, pos: () => number | undefined, done: string) {
    this.#node = node;
    this.dom = document.createElement('li');
    this.contentDOM = this.dom;
    if (node.attrs.checked === null) return;
    this.dom.className = 'task';
    const box = this.#box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'box';
    box.contentEditable = 'false';
    box.checked = node.attrs.checked as boolean;
    box.setAttribute('aria-label', done);
    const tick = this.#tick = document.createElement('label');
    tick.className = 'tick';
    tick.contentEditable = 'false';
    tick.append(box);
    tick.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('change', (e) => {
      e.stopPropagation();
      const at = pos();
      if (at === undefined || !view.editable) { box.checked = this.#node.attrs.checked as boolean; return; }
      view.dispatch(view.state.tr.setNodeMarkup(at, null, { ...this.#node.attrs, checked: box.checked }));
    });
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'item';
    this.dom.append(tick, this.contentDOM);
  }
  update(node: Node): boolean {
    if (node.type !== this.#node.type || (node.attrs.checked === null) !== (this.#node.attrs.checked === null)) return false;
    this.#node = node;
    if (this.#box) this.#box.checked = node.attrs.checked as boolean;
    return true;
  }
  stopEvent(e: Event): boolean {
    return !!this.#tick?.contains(e.target as globalThis.Node);
  }
  ignoreMutation(m: { target: globalThis.Node; type: string }): boolean {
    return m.type !== 'selection' && !this.contentDOM.contains(m.target);
  }
}
