// Tables: their markdown and back, what the menus do, and what a paste brings. The document alone, without a browser.
import { history, undo } from 'prosemirror-history';
import { Fragment, Slice, type Node } from 'prosemirror-model';
import { EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { tableEditing } from 'prosemirror-tables';
import { describe, expect, test } from 'vitest';
import { cellsOf, mend } from '../sinter/visual/cells.js';
import { insertDivider, insertNodes, toggleList, toggleQuote } from '../sinter/visual/commands.js';
import { MarkdownText } from '../sinter/visual/document.js';
import { others } from '../sinter/visual/others.js';
import { schemaFor } from '../sinter/visual/schema.js';
import { breakCell, change, grow, insertTable, intoCell, nextCell, readCells, tableOf, tables, unmerge } from '../sinter/visual/table.js';

const s = schemaFor();
class Writer {
  text = new MarkdownText(s);
  state: EditorState;
  constructor(public value: string) {
    this.state = EditorState.create({ doc: this.text.open(value), plugins: [history(), tableEditing({ allowTableNodeSelection: true }), tables(), others] });
  }
  #apply = (tr: Transaction) => { this.state = this.state.apply(tr); };
  at(word: string): this {
    let pos = -1;
    this.state.doc.descendants((n, p) => { if (pos < 0 && n.isText && n.text!.includes(word)) pos = p + n.text!.indexOf(word) + word.length; });
    expect(pos, word).toBeGreaterThan(-1);
    this.#apply(this.state.tr.setSelection(TextSelection.create(this.state.doc, pos)));
    return this;
  }
  run(c: Command): this { c(this.state, this.#apply); this.state.doc.check(); this.value = this.text.save(this.state.doc); return this; }
  type(words: string): this { return this.run((st, d) => { d?.(st.tr.insertText(words)); return true; }); }
  take(value: string): this {
    const { tr } = this.state;
    this.text.update(tr, value);
    this.#apply(tr.setMeta('addToHistory', false));
    this.text.is(this.state.doc, value);
    this.state.doc.check();
    this.value = value;
    return this;
  }
  other(word: string): this {
    const { doc } = this.state;
    const at = this.text.posOf(doc, this.value, this.value.indexOf(word));
    this.#apply(this.state.tr.setMeta(others, [{ id: '1', name: 'Alice', color: 'green', from: at, to: at, since: 0 }]));
    return this;
  }
}
const T = '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |';

describe('reading and writing', () => {
  /** `!` at the end of the first cell */
  const edited = (source: string) => {
    const t = new MarkdownText(s), doc = t.open(source);
    expect(t.save(doc.copy(doc.content))).toBe(source);
    expect(doc.firstChild!.type.name).toBe('table');
    const cell = doc.firstChild!.firstChild!.firstChild!;
    return t.save(EditorState.create({ doc }).tr.insertText('!', 3 + cell.content.size).doc);
  };
  test('an edited table is written without spaces to line it up; one that is not stays', () => {
    expect(edited('| Name  | Year |\n|:-----:|-----:|\n| Alice | 1    |\n')).toBe('| Name! | Year |\n| :---: | ---: |\n| Alice | 1 |\n');
    expect(edited('a | b\n--|:--\n1')).toBe('| a! | b |\n| --- | :--- |\n| 1 |  |');
    expect(edited('| a |\n|---|')).toBe('| a! |\n| --- |');
  });
  test('what is in a cell comes back', () => {
    const cells = ['x\\|y', '`a\\|b`', '**b** [l](https://a.test/?q=1\\|2)', '- 1. # >', 'one<br>two<br><br>three', '1', '![p](/c.png "t")', '<kbd>K</kbd>', '\\<br>', 'a\\*b'];
    for (const c of cells) expect(edited(`| h |\n| --- |\n| ${c} |`)).toBe(`| h! |\n| --- |\n| ${c} |`);
  });
  test('a break is one however it is written, and none at the ends of a cell', () => {
    expect(edited('| h |\n|--|\n| <br/>a<BR />b<br> |')).toBe('| h! |\n| --- |\n| a<br>b |');
  });
  test('one in a list or a quote, or that the app leaves out, is its markdown', () => {
    expect(new MarkdownText(s).open('> | a |\n> |---|').firstChild!.type.name).toBe('markdown');
    expect(new MarkdownText(s).open('- | a |\n  |---|').firstChild!.type.name).toBe('markdown');
    expect(new MarkdownText(schemaFor(['bold'])).open(T).firstChild!.type.name).toBe('markdown');
  });
});

describe('one that came apart', () => {
  test('is mended with all of its text', () => {
    expect(mend(T)).toBeNull();
    expect(mend('| a | b |\n| --- |\n| 1 | 2 |')).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(mend('| a | b |\n| --- | :---: | ---: |\n| 1 | 2 |  |')).toBe('| a | b |\n| --- | :---: |\n| 1 | 2 |');
    expect(mend('| a |\n| --- |\n| 1 | 2 |')).toBe('| a |  |\n| --- | --- |\n| 1 | 2 |');
    // an empty cell too many is nothing
    expect(mend('| a |\n| --- |\n| 1 |  |')).toBeNull();
    expect(mend('one | two\nthree')).toBeNull();
    expect(cellsOf('| a\\|b |  | c').map((c) => [c.from, c.to])).toEqual([[2, 6], [9, 9], [12, 13]]);
  });
  test('and is shown so, and saved so with the next edit, wherever that is', () => {
    const apart = 'x\n\n| a | b |\n| --- |\n| 1 | 2 |\n';
    const w = new Writer(apart);
    expect(w.text.apart).toBe(true);
    expect(w.state.doc.child(1).type.name).toBe('table');
    expect(w.text.save(w.state.doc)).toBe(apart);
    expect(w.at('x').type('!').value).toBe('x!\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n');
    expect(w.text.apart).toBe(false);
  });
});

describe('the menus', () => {
  const after = (word: string, c: Command) => new Writer(T).at(word).run(c).type('!').value;
  test.each([
    ['columnBefore', '| a |  | b | c |\n| --- | --- | --- | --- |\n| 1 | ! | 2 | 3 |\n| 4 |  | 5 | 6 |'],
    ['columnAfter', '| a | b |  | c |\n| --- | --- | --- | --- |\n| 1 | 2 | ! | 3 |\n| 4 | 5 |  | 6 |'],
    ['columnLeft', '| b | a | c |\n| --- | --- | --- |\n| 2! | 1 | 3 |\n| 5 | 4 | 6 |'],
    ['columnRight', '| a | c | b |\n| --- | --- | --- |\n| 1 | 3 | 2! |\n| 4 | 6 | 5 |'],
    ['alignCenter', '| a | b | c |\n| --- | :---: | --- |\n| 1 | 2! | 3 |\n| 4 | 5 | 6 |'],
    ['deleteColumn', '| a | c |\n| --- | --- |\n| 1 | 3! |\n| 4 | 6 |'],
    ['rowBefore', '| a | b | c |\n| --- | --- | --- |\n|  | ! |  |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |'],
    ['rowAfter', '| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n|  | ! |  |\n| 4 | 5 | 6 |'],
    ['rowDown', '| a | b | c |\n| --- | --- | --- |\n| 4 | 5 | 6 |\n| 1 | 2! | 3 |'],
    ['deleteRow', '| a | b | c |\n| --- | --- | --- |\n| 4 | 5! | 6 |'],
    ['deleteTable', '!'],
  ] as const)('%s, and the cursor in it', (action, want) => {
    expect(after('2', change(action))).toBe(want);
    const w = new Writer(T).at('2').run(change(action)).run(undo);
    expect(w.value).toBe(T);
  });
  test('the heading stays the heading, and a column is left', () => {
    for (const a of ['rowBefore', 'rowUp', 'rowDown', 'deleteRow'] as const) expect(change(a)(new Writer(T).at('b').state)).toBe(false);
    expect(change('rowUp')(new Writer(T).at('2').state)).toBe(false);
    expect(new Writer(T).at('5').run(change('rowUp')).value).toBe('| a | b | c |\n| --- | --- | --- |\n| 4 | 5 | 6 |\n| 1 | 2 | 3 |');
    expect(change('deleteColumn')(new Writer('| a |\n|---|').at('a').state)).toBe(false);
  });
  test('nothing moves or goes where somebody else writes', () => {
    const w = new Writer(T).other('2');
    for (const [word, a, can] of [
      ['5', 'deleteColumn', false], ['4', 'deleteColumn', true], ['4', 'columnRight', false], ['4', 'columnAfter', true],
      ['1', 'deleteRow', false], ['4', 'deleteRow', true], ['4', 'rowUp', false], ['4', 'rowBefore', true], ['4', 'deleteTable', false],
    ] as const) expect(change(a)(w.at(word).state), `${a} in ${word}`).toBe(can);
  });
  test('Tab goes on, into a new row after the last; the edges make more; Enter is a line in the cell', () => {
    expect(new Writer(T).at('3').run(nextCell(1)).type('x').value).toBe(T.replace('4', '4x'));
    expect(new Writer(T).at('4').run(nextCell(-1)).type('x').value).toBe(T.replace('3', '3x'));
    expect(new Writer(T).at('6').run(nextCell(1)).type('x').value).toBe(`${T}\n| x |  |  |`);
    expect(new Writer(T).at('2').run(grow(0, 'column')).type('x').value).toBe('| a | b | c |  |\n| --- | --- | --- | --- |\n| 1 | 2 | 3 | x |\n| 4 | 5 | 6 |  |');
    expect(new Writer(T).at('2').run(breakCell).value).toBe(T);
    expect(new Writer(T).at('2').run(breakCell).type('x').value).toBe(T.replace('2', '2<br>x'));
  });
});

test('a new table stands on its own: after the block the cursor is in, or in place of an empty line', () => {
  const NEW = '| ! |  |\n| --- | --- |\n|  |  |';
  expect(new Writer('- one\n- two\n\nend').at('one').run(insertTable(2, 2)).type('!').value).toBe(`- one\n- two\n\n${NEW}\n\nend`);
  expect(new Writer('').run(insertTable(2, 2)).type('!').value).toBe(NEW);
  // blocks do not go into a cell
  expect(new Writer(T).at('2').run(insertDivider(s)).value).toBe(`${T}\n\n---`);
  expect(new Writer(T).at('2').run(insertNodes([s.node('heading', null, [s.text('H')])], true)).value).toBe(`${T}\n\n## H`);
  expect(new Writer(T).at('2').run(insertNodes([s.node('paragraph', null, [s.text('H')])], false)).value).toBe(T.replace('2', '2H'));
  for (const c of [toggleList(s, 'taskList'), toggleQuote(s)]) expect(new Writer(T).at('2').run(c).value).toBe(T);
});

test('somebody else changes it: the cursor stays in its cell', () => {
  const type = (value: string) => new Writer(T).at('5').take(value).type('x').value;
  expect(type(T.replace('| 2 |', '| two |'))).toBe(T.replace('| 2 |', '| two |').replace('5', '5x'));
  expect(type('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 4 | 5 |')).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 4 | 5x |');
  expect(type(T.replace('| 1 | 2 | 3 |\n', ''))).toBe(T.replace('| 1 | 2 | 3 |\n', '').replace('5', '5x'));
  expect(type(T.replace('| --- | --- | --- |', '| --- | ---: | --- |'))).toBe(T.replace('| --- | --- | --- |', '| --- | ---: | --- |').replace('5', '5x'));
  expect(type(T.replace('| --- | --- | --- |', '| --- | --- |'))).toBe(T.replace('5', '5x'));
});

describe('a paste', () => {
  const cell = (text: string, attrs = {}) => s.node('table_cell', attrs, text ? [s.text(text)] : []);
  const row = (...cells: Node[]) => s.node('table_row', null, cells);
  const md = (n: Node) => new MarkdownText(s).save(s.node('doc', null, [n]));
  test('of merged cells is split, the text in the first', () => {
    const slice = new Slice(Fragment.from(s.node('table', null, [row(cell('a', { rowspan: 2 }), cell('b', { colspan: 2 })), row(cell('c'), cell('d'))])), 0, 0);
    const { slice: out, split } = unmerge(slice);
    expect(split).toBe(true);
    expect(md(out.content.firstChild!)).toBe('| a | b |  |\n| --- | --- | --- |\n|  | c | d |');
    expect(unmerge(out)).toEqual({ slice: out, split: false });
  });
  test('of text from a spreadsheet', () => {
    expect(readCells('a\tb\r\n1\t"two\nlines ""q"""\n')).toEqual([['a', 'b'], ['1', 'two\nlines "q"']]);
    expect(md(tableOf(s, [['a', 'b'], ['1\n2']]))).toBe('| a | b |\n| --- | --- |\n| 1<br>2 |  |');
  });
  test('of blocks into a cell is one text', () => {
    const p = (t: string) => s.node('paragraph', null, [s.text(t)]);
    const out = intoCell(new Slice(Fragment.from([p('a'), s.node('bullet_list', null, [s.node('list_item', null, [p('b')])])]), 1, 3), s);
    expect(md(s.node('table', null, [row(s.node('table_cell', null, out.content))]))).toBe('| a<br>b |\n| --- |');
  });
});
