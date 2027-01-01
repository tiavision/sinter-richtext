// A text that somebody else changes while it is open: the document alone, without a browser. What the other person
// wrote arrives as a new value; the cursor, and what markdown cannot say, stay.
import { baseKeymap } from 'prosemirror-commands';
import { history, undo } from 'prosemirror-history';
import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { describe, expect, test } from 'vitest';
import { mergeText, movePosition, textChanges } from '../sinter/text.js';
import { mark, setStyle, tidy, toggleList, toggleQuote } from '../sinter/visual/commands.js';
import { MarkdownText } from '../sinter/visual/document.js';
import { stay } from '../sinter/visual/patch.js';
import { schemaFor } from '../sinter/visual/schema.js';
import { canon } from '../sinter/visual/write.js';

const s = schemaFor();
const PAGE = 'Title\n=====\n\nSome _text_ here, and **bold** words.\n\n* one\n* two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nLast   paragraph with odd  spacing.\n';

/** Someone with a text open: `|` in what `show` returns is the cursor */
class Writer {
  text = new MarkdownText(s);
  state: EditorState;
  value: string;
  constructor(value: string) {
    this.value = value;
    this.state = EditorState.create({ doc: this.text.open(value), plugins: [history(), tidy()] });
  }
  #apply = (tr: Transaction) => { this.state = this.state.apply(tr); };
  at(words: string, by = words.length): this {
    let pos = -1;
    this.state.doc.descendants((n, p) => { if (pos < 0 && n.isText && n.text!.includes(words)) pos = p + n.text!.indexOf(words) + by; });
    expect(pos, words).toBeGreaterThan(-1);
    this.#apply(this.state.tr.setSelection(TextSelection.create(this.state.doc, pos)));
    return this;
  }
  run(c: Command): this { c(this.state, this.#apply); this.value = this.text.save(this.state.doc); return this; }
  type(words: string): this { return this.run((st, d) => { d?.(st.tr.insertText(words)); return true; }); }
  /** somebody else's edit arrives */
  take(value: string): this {
    const { tr } = this.state;
    this.text.update(tr, value);
    stay(tr, this.state.selection);
    this.#apply(tr.setMeta('addToHistory', false));
    this.text.is(this.state.doc, value);
    this.value = value;
    this.state.doc.check();
    return this;
  }
  get line(): string {
    const { $head } = this.state.selection;
    const t = $head.parent.textBetween(0, $head.parent.content.size, '', '¶');
    return t.slice(0, $head.parentOffset) + '|' + t.slice($head.parentOffset);
  }
}

describe('what somebody else writes', () => {
  const page = () => new Writer(PAGE);
  test('nothing stays of a text that goes as a whole, as when a form was sent', () => {
    const empty = (w: Writer) => { expect(w.state.doc.childCount).toBe(1); expect(w.state.doc.firstChild!.content.size).toBe(0); expect(w.line).toBe('|'); };
    empty(new Writer('').type('hi there ').take(''));
    empty(new Writer('').type('hi').run(baseKeymap.Enter!).run(baseKeymap.Enter!).take(''));
    empty(page().take('\n'));
    expect(new Writer('').type('hi ').take('').type('1').take('1').line).toBe('1|');
  });
  test('elsewhere in the same paragraph leaves the cursor in its word', () => {
    expect(page().at('Some', 2).take(PAGE.replace('words', 'XXwords')).line).toBe('So|me text here, and bold XXwords.');
    expect(page().at('words', 3).take(PAGE.replace('Some', 'Here is some')).line).toBe('Here is some text here, and bold wor|ds.');
    expect(page().at(' here', 2).take(PAGE.replace('Some', 'A').replace('words', 'letters')).line).toBe('A text h|ere, and bold letters.');
  });
  test('right at the cursor stays behind it: two who write at one place do not mix their letters', () => {
    const [ann, bob] = [new Writer('one end'), new Writer('one end')];
    ann.at('one ');
    bob.at('one ');
    for (let i = 0; i < 4; i++) {
      bob.take(ann.type('a').value);
      ann.take(bob.type('b').value);
    }
    expect(ann.line).toBe('one bbbbaaaa|end');
    expect(bob.line).toBe('one bbbb|aaaaend');
    // in an empty text, and at its end
    expect(new Writer('').take('x').line).toBe('|x');
    expect(new Writer('one').at('one').take('one two').line).toBe('one| two');
  });
  test('a format put on the word the cursor is in, or taken away', () => {
    expect(page().at('here', 2).take(PAGE.replace('here', '**here**')).line).toBe('Some text he|re, and bold words.');
    expect(page().at('bold', 2).take(PAGE.replace('**bold**', 'bold')).line).toBe('Some text here, and bo|ld words.');
  });
  test('the paragraph made a heading, or a list longer', () => {
    const w = page().at('here', 2).take(PAGE.replace('Some', '## Some'));
    expect(w.line).toBe('Some text he|re, and bold words.');
    expect(w.state.selection.$head.parent.type.name).toBe('heading');
    expect(page().at('two', 1).take(PAGE.replace('* one\n', '* zero\n* one\n')).line).toBe('t|wo');
    expect(page().at('two', 1).take(PAGE.replace('* one\n', '')).line).toBe('t|wo');
  });
  test('a paragraph before, and an edit of this one, at once', () => {
    expect(page().at('Some', 2).take(PAGE.replace('Some', 'New.\n\nSome').replace('words', 'letters')).line).toBe('So|me text here, and bold letters.');
  });
  test('leaves an empty line just made', () => {
    const w = page().at('words.').run(baseKeymap.Enter!);
    w.take(w.value.replace('Last', 'XXLast'));
    expect(w.line).toBe('|');
    w.type('more');
    expect(w.value).toBe(PAGE.replace('Last', 'XXLast').replace('words.\n\n', 'words.\n\nmore\n\n'));
  });
  test('leaves an empty line in a quote', () => {
    const w = new Writer('> one\n>\n> two\n\nend\n').at('one').run(baseKeymap.Enter!);
    w.take(w.value.replace('end', 'END'));
    expect(w.line).toBe('|');
    w.take(w.value.replace('two', 'TWO'));
    expect(w.line).toBe('|');
    expect(w.type('x').value).toBe('> one\n>\n> x\n>\n> TWO\n\nEND\n');
  });
  test('leaves a space just typed', () => {
    const w = page().at('words.').type(' ');
    w.take(w.value.replace('Some', 'A'));
    expect(w.line).toBe('A text here, and bold words. |');
    w.take(w.value.replace('Last', 'XXLast'));
    expect(w.type('So').value).toBe(PAGE.replace('Some', 'A').replace('Last', 'XXLast').replace('words.', 'words. So'));
  });
  test('is not what an undo takes back', () => {
    const w = page().at('here').type(' now');
    w.take(w.value.replace('Some', 'A').replace('here now', '**here now**'));
    w.run(undo);
    expect(w.value).toBe(PAGE.replace('Some', 'A').replace('here', '**here**'));
  });
  test('into an empty text, and all of it gone', () => {
    expect(new Writer('').take('a').state.doc.childCount).toBe(1);
    expect(page().at('Some').take('').state.doc.toString()).toBe('doc(paragraph)');
  });
  test('keeps the markdown of every block that nobody touched', () => {
    const w = page();
    for (const words of ['Some', 'here', 'Last', 'odd']) {
      w.take(w.value.replace(words, words + '!'));
      w.at('two').type('?');
    }
    expect(w.value).toBe(PAGE.replace(/Some|here|Last|odd/g, '$&!').replace('two', 'two????'));
  });
});

test('two people at once: both have the same text, and see it', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  // spaces at the ends and empty lines are only on the screen of who made them
  const seen = (d: Node): unknown[] => {
    const all: unknown[] = [];
    d.descendants((n) => {
      if (!n.isTextblock) return true;
      const words = n.type.spec.code ? n.textContent.trim() : canon(n);
      if (words.length) all.push([n.type.name, words]);
      return false;
    });
    return all;
  };
  const DO: Array<() => Command> = [
    ...Array.from({ length: 5 }, () => () => ((st, d) => { d?.(st.tr.insertText(['a', '😀', ' ', 'b c', 'word '][rnd(5)]!)); return true; }) as Command),
    () => baseKeymap.Enter!, () => baseKeymap.Backspace!, () => mark(s, ['bold', 'italic'][rnd(2)]!),
    () => setStyle(s, ['p', '2'][rnd(2)]!), () => toggleList(s, 'bulletList'), () => toggleQuote(s), () => undo,
  ];
  let other = 0, all = 0;
  for (let run = 0; run < 120; run++) {
    const two = [new Writer(PAGE), new Writer(PAGE)] as const;
    let base = PAGE;
    for (let round = 0; round < 8; round++) {
      for (const w of two) for (let i = rnd(4); i > 0; i--) {
        const { doc } = w.state;
        const at = rnd(doc.content.size + 1), to = rnd(3) ? at : Math.min(doc.content.size, at + rnd(12));
        w.state = w.state.apply(w.state.tr.setSelection(TextSelection.between(doc.resolve(at), doc.resolve(to))));
        w.run(DO[rnd(DO.length)]!());
      }
      const { text } = mergeText(base, two[0].value, two[1].value);
      for (const w of two) {
        w.take(text);
        all++;
        const [here, there] = [seen(w.state.doc), seen(new MarkdownText(s).open(text))];
        if (JSON.stringify(here) !== JSON.stringify(there)) other++;
        const plain = (d: Node) => d.textContent.replace(/\s/g, '');
        expect(plain(w.state.doc), JSON.stringify([run, round, text])).toBe(plain(new MarkdownText(s).open(text)));
      }
      base = text;
    }
  }
  expect(other / all).toBeLessThan(0.002);
});

describe('mergeText', () => {
  const merge = (a: string, b: string, c: string) => { const m = mergeText(a, b, c); return m.conflict ? `! ${m.text}` : m.text; };
  test('edits in different places are both there', () => {
    expect(merge('one two three', 'one 2 three', 'one two three four')).toBe('one 2 three four');
    expect(merge('a\n\nb\n\nc', 'a\n\nb!\n\nc', 'a\n\nx\n\nb\n\nc')).toBe('a\n\nx\n\nb!\n\nc');
    expect(merge('one two three', 'one **two** three', 'one twXXo three')).toBe('one **twXXo** three');
    expect(merge('a', 'a', 'b')).toBe('b');
    expect(merge('a', 'b', 'a')).toBe('b');
  });
  test('the same edit is there once; two insertions in one place are both there', () => {
    expect(merge('one two', 'one 2', 'one 2')).toBe('one 2');
    expect(merge('one two. x', 'one two!. y', 'one two!. x')).toBe('one two!. y');
    expect(merge('ab', 'aXb', 'aYb')).toBe('aYXb');
  });
  test('the same words changed in two ways is a conflict', () => {
    expect(merge('red', 'blue', 'green')).toMatch(/^! /);
    expect(merge('the red car', 'the car', 'the redder car')).toMatch(/^! .*der/);
  });
  test('nothing that was put in is lost', () => {
    let seed = 3;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const edit = (t: string, w: string) => { for (let i = 0; i < 3; i++) { const at = rnd(t.length + 1); t = t.slice(0, at) + w + t.slice(at + (rnd(2) ? 0 : rnd(5))); } return t; };
    for (let i = 0; i < 2000; i++) {
      const base = PAGE.slice(0, 5 + rnd(PAGE.length));
      const [mine, theirs] = [edit(base, 'M'), edit(base, 'T')];
      const n = (t: string, w: string) => t.split(w).length;
      const { text } = mergeText(base, mine, theirs);
      expect(n(text, 'M')).toBeGreaterThanOrEqual(n(mine, 'M') - (n(base, 'M') - 1));
      expect(n(text, 'T')).toBeGreaterThanOrEqual(n(theirs, 'T') - (n(base, 'T') - 1));
    }
  });
});

test('textChanges makes the one of the other, and movePosition goes along', () => {
  let seed = 9;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const word = () => ['a', 'b', '\n', '😀', '😁', 'one ', 'two '][rnd(7)]!;
  for (let i = 0; i < 3000; i++) {
    const [a, b] = [0, 0].map(() => Array.from({ length: rnd(14) }, word).join(''));
    let out = '', at = 0;
    for (const c of textChanges(a!, b!)) { out += a!.slice(at, c.from) + c.insert; at = c.to; }
    expect(out + a!.slice(at)).toBe(b);
  }
  const c = textChanges('one two three', 'one **two** three!');
  expect(c).toEqual([{ from: 4, to: 4, insert: '**' }, { from: 7, to: 7, insert: '**' }, { from: 13, to: 13, insert: '!' }]);
  expect([movePosition(c, 2), movePosition(c, 5), movePosition(c, 4), movePosition(c, 4, true), movePosition(c, 13, true)]).toEqual([2, 7, 6, 4, 17]);
});
