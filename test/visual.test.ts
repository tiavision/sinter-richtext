// <rt-visual>'s text: what nobody touched comes back as it was, and what was edited reads back as what is on the
// screen. Without a browser: the document, not the editing.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Node } from 'prosemirror-model';
import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { AllSelection, EditorState, TextSelection, type Command } from 'prosemirror-state';
import { tableEditing } from 'prosemirror-tables';
import { describe, expect, test } from 'vitest';
import { formats, insertDivider, insertNodes, leaveCode, mark, move, plainAtStart, replaceBlocks, setLink, setStyle, toggleList, toggleQuote, tidy, unlink } from '../sinter/visual/commands.js';
import { MarkdownText } from '../sinter/visual/document.js';
import { readBlocks } from '../sinter/visual/read.js';
import { schemaFor } from '../sinter/visual/schema.js';
import { tables } from '../sinter/visual/table.js';
import { canon, writeBlock } from '../sinter/visual/write.js';
import { PKG } from './app.js';

const s = schemaFor();
const style = { bullet: '-', ordered: '.', italic: '*' } as const;
const types = (d: Node) => d.content.content.map((n) => n.type.name);
/** the file and what an edit of the block `i` makes of it: `text` typed at the end of its first line of text */
function typed(source: string, i: number, text: string): string {
  const t = new MarkdownText(s);
  const doc = t.open(source);
  let at = 0;
  for (let k = 0; k < i; k++) at += doc.child(k).nodeSize;
  let end = -1;
  doc.child(i).descendants((n, pos) => { if (end < 0 && n.isTextblock) end = at + 1 + pos + 1 + n.content.size; return end < 0; });
  if (doc.child(i).isTextblock) end = at + 1 + doc.child(i).content.size;
  const state = EditorState.create({ doc });
  return t.save(state.tr.insertText(text, end).doc);
}

const MARKDOWN = join(PKG, 'node_modules/@tiaforge-ui/sinter-markdown');
const FILES = [join(PKG, 'README.md'), ...['docs', '.'].flatMap((d) => readdirSync(join(MARKDOWN, d)).filter((f) => f.endsWith('.md')).map((f) => join(MARKDOWN, d, f)))];
const PAGE = `Title
=====

Some *text*, _more_ and [a link](/x "T")
over two lines.  
And a break.
* one
* two

  with more
* [x] done

1) first
2) second

---
> quoted
> - in it

| a | b |
|---|---|
| 1 | 2 |

<div>
html
</div>

    indented

See [ref][r] and [[Page]], ![[file.png|300]].

[r]: https://example.com "R"
`;

describe('what nobody touched', () => {
  test('is saved as it was, whatever it is', () => {
    for (const source of [PAGE, '', '\n', '  \n\n', 'a', 'a\n', '\n\na\n\n\n', '# a\nb', 'a\r\n\r\n* b\r\n', '[a]: b', '```\nopen', '<!-- open\n\nx', 'a\n\n\n\nb   \n', '- a\n\n\n- b\n\n\nc', '\tcode\n', '\u00a0\n\nx', ...FILES.map((f) => readFileSync(f, 'utf8'))]) {
      const t = new MarkdownText(s);
      const doc = t.open(source);
      expect(t.save(doc)).toBe(source);
      // a copy of the document, so it is put together from its blocks
      expect(t.save(doc.copy(doc.content))).toBe(source);
      doc.check();
    }
  });

  test('is saved as it was beside an edit', () => {
    expect(typed(PAGE, 0, '!')).toBe(PAGE.replace('Title\n=====', '# Title!'));
    expect(typed(PAGE, 1, '!')).toBe(PAGE.replace('_more_', '*more*').replace('lines.  \nAnd a break.', 'lines.\\\nAnd a break.!'));
    expect(typed(PAGE, 3, '!')).toBe(PAGE.replace('first', 'first!'));
    expect(typed(PAGE, 5, '!')).toBe(PAGE.replace('quoted\n> - in it', 'quoted!\n>\n> - in it').replace('>\n> - in it', '>\n> - in it'));
  });

  test('of a callout: its first line stays one', () => {
    expect(typed('> [!NOTE]\n> careful\n', 0, '!')).toBe('> [!NOTE]\n> careful!\n');
    expect(typed('> [!tip]- A title\n> text\n', 0, '!')).toBe('> [!tip]- A title\n> text!\n');
    // a link's text, and a definition's name, are still told from it
    expect(typed('> \\[!a](b) c\n', 0, '!')).toBe('> \\[!a](b) c!\n');
    expect(typed('\\[!a] c\n\n[!a]: /x\n', 0, '!')).toBe('\\[!a\\] c!\n\n[!a]: /x\n');
  });

  test('what stands before the text, as YAML, is its markdown, and stays as it is written', () => {
    const front = '---\ntitle: My post\ntags:\n  - a\n- b\n# a note\n\ndate: 2027-01-01\n---\n', page = `${front}\n# Head\n\ntext\n`;
    const open = (source: string) => types(new MarkdownText(s).open(source));
    expect(open(page)).toEqual(['markdown', 'heading', 'paragraph']);
    expect(open(front)).toEqual(['markdown']);
    expect(open('---\na: b\n---\ntext')).toEqual(['markdown', 'paragraph']);
    expect(typed(page, 0, ' ')).toBe(page);
    expect(typed(page, 2, '!')).toBe(page.replace('text', 'text!'));
    expect(typed(page.replace(/\n/g, '\r\n'), 2, '!')).toBe(page.replace('text', 'text!').replace(/\n/g, '\r\n'));
    const t = new MarkdownText(s), doc = t.open(page);
    expect(t.save(EditorState.create({ doc }).tr.insertText('Our', 12, 14).doc)).toBe(page.replace('My', 'Our'));
    // dividers, and no more
    for (const other of ['---\n\na: b\n\n---\n', '---\n\ntext\n\n---\n', 'x\n\n---\na: b\n---\n', '---\na: b\n\nsome text\n\n---\n']) {
      expect(open(other)).not.toContain('markdown');
      expect(new MarkdownText(s).open(other).childCount).toBeGreaterThan(1);
    }
  });

  test('of a file: one edit changes that block alone', () => {
    for (const f of FILES) {
      const source = readFileSync(f, 'utf8');
      const doc = new MarkdownText(s).open(source);
      const lines = source.split('\n');
      doc.forEach((n, _, i) => {
        if (i % 7 || n.type.name === 'divider') return;
        const out = typed(source, i, ' Typed').split('\n');
        let a = 0, b = 0;
        while (a < lines.length && lines[a] === out[a]) a++;
        while (b < lines.length - a && lines[lines.length - 1 - b] === out[out.length - 1 - b]) b++;
        const changed = out.slice(a, out.length - b).join('\n');
        expect(changed, f).toContain('Typed');
        expect(changed.length, f).toBeLessThan(Math.max(200, 2 * n.textContent.length + 100));
      });
    }
  });
});

describe('a block that would not come back the same is its markdown', () => {
  test('HTML, definitions, links to them; a table is one', () => {
    const doc = new MarkdownText(s).open(PAGE);
    expect(types(doc)).toEqual(['heading', 'paragraph', 'bullet_list', 'ordered_list', 'divider', 'quote', 'table', 'markdown', 'code_block', 'markdown', 'markdown']);
    expect(doc.child(9).textContent).toBe('See [ref][r] and [[Page]], ![[file.png|300]].');
    expect(types(new MarkdownText(s).open('- a\n\n  [a]: /b\n\n> [c]: /d'))).toEqual(['markdown', 'markdown']);
  });
  test('and formats the app leaves out', () => {
    const t = new MarkdownText(schemaFor(['bold', 'link']));
    const source = '# a\n\n**b** [c](d)\n\n*e*\n\n- f\n';
    const doc = t.open(source);
    expect(types(doc)).toEqual(['markdown', 'paragraph', 'markdown', 'markdown']);
    expect(t.save(doc.copy(doc.content))).toBe(source);
  });
});

describe('writing', () => {
  const p = (text: string) => writeBlock(s.node('paragraph', null, text ? [s.text(text)] : []), { style });
  test('text that is no formatting stays as it is, or gets as few marks as it needs', () => {
    for (const same of ['5 * 3 * 2', 'a [b] c', 'snake_case_name', '-5 °C', '1.5 kg', '#tag', 'Tom & Jerry', 'a < b', 'a | b', '~5', 'See [[Getting started]] and [[a/b|c d]].', 'x ![[file.png|300]]', 'Hi! :-)']) expect(p(same)).toBe(same);
    expect(p('- not a list')).toBe('\\- not a list');
    expect(p('1. Mai')).toBe('1\\. Mai');
    expect(p('# hash')).toBe('\\# hash');
    expect(p('<b>x</b> &amp; *y*')).toBe('\\<b>x\\</b> \\&amp; \\*y\\*');
    expect(p('[x](y)')).toBe('\\[x](y)');
    // an address is a link on the page, whatever is before it
    expect(p('www.example.com')).toBe('www.example.com');
  });
  test('bold beside a letter, where stars alone would not do', () => {
    const n = s.node('paragraph', null, [s.text('Preis:', [s.mark('bold')]), s.text('5 €')]);
    expect(writeBlock(n, { style })).toBe('**Preis:**&#53; €');
  });
  test('pictures: the size after what they show, in a table too', () => {
    const t = new MarkdownText(s);
    for (const [source, alt] of [['![A \\[b\\]|300](/c.png)', 'A [b]|300'], ['![|300x200](/c.png)', '|300x200'], ['![a](/c.png)', 'a'], ['| ![A|300](/c.png) |\n| --- |', null], ['| ![A\\|300](/c.png) |\n| --- |', 'A|300']] as const) {
      const doc = t.open(source);
      let found: string | null = null;
      doc.descendants((n) => { if (n.type.name === 'image') found = n.attrs.alt as string; });
      expect(found, source).toBe(alt);
      if (alt === null) continue;
      expect(typed(source, 0, '!').replace('.png)!', '.png)')).toBe(source);
    }
  });
  test('links: bare where the text is the address', () => {
    const link = (text: string, href: string) => writeBlock(s.node('paragraph', null, [s.text('See '), s.text(text, [s.mark('link', { href })])]), { style });
    expect(link('https://example.com/a_b', 'https://example.com/a_b')).toBe('See https://example.com/a_b');
    expect(link('www.example.com', 'http://www.example.com')).toBe('See www.example.com');
    expect(link('me@example.com', 'mailto:me@example.com')).toBe('See me@example.com');
    expect(link('Page', 'entry:01JF~setup#x')).toBe('See [Page](entry:01JF~setup#x)');
    expect(link('a]b', '/a b(c')).toBe('See [a\\]b](</a b(c>)');
  });
});

describe('blocks that would run together', () => {
  const without = (source: string, i: number) => {
    const t = new MarkdownText(s);
    const doc = t.open(source);
    let at = 0;
    for (let k = 0; k < i; k++) at += doc.child(k).nodeSize;
    const next = doc.replace(at, at + doc.child(i).nodeSize, (doc.slice(0, 0)));
    const out = t.save(next);
    const back = new MarkdownText(s).open(out);
    expect(types(back)).toEqual(types(next));
    return out;
  };
  test('two lists stay two', () => {
    expect(without('- a\n\nb\n\n- c\n', 1)).toBe('- a\n\n* c\n');
    expect(without('1. a\n\nb\n\n1. c', 1)).toBe('1. a\n\n1) c');
  });
  test('an indented code block after a list is no part of it', () => {
    expect(without('- a\n\nb\n\n    code\n', 1)).toBe('- a\n\n```\ncode\n```\n');
  });
  test('a paragraph after an unclosed fence', () => {
    const t = new MarkdownText(s);
    const doc = t.open('```\nopen');
    expect(t.save(doc.copy(doc.content.addToEnd(s.node('paragraph', null, [s.text('after')]))))).toBe('```\nopen\n```\n\nafter');
  });
  test('a paragraph after a heading on the next line', () => {
    const t = new MarkdownText(s);
    const doc = t.open('# a\nb');
    const p = s.node('paragraph', { origin: doc.child(0).attrs.origin }, [s.text('a')]);
    expect(t.save(doc.copy(doc.content.replaceChild(0, p)))).toBe('a\n\nb');
  });
});

describe('a new value from outside', () => {
  const change = (source: string, value: string, edit = -1) => {
    const t = new MarkdownText(s);
    let state = EditorState.create({ doc: t.open(source) });
    if (edit >= 0) { state = state.apply(state.tr.insertText('!', edit)); t.save(state.doc); }
    const tr = state.tr;
    t.update(tr, value);
    state = state.apply(tr);
    state.doc.check();
    expect(t.save(state.doc.copy(state.doc.content))).toBe(value);
    return tr;
  };
  test('replaces the blocks that differ alone', () => {
    const { ranges } = change('a\n\n[[Page]]\n\n* c\n', 'a\n\n[Page](entry:1~page)\n\n* c\n').mapping.maps[0] as unknown as { ranges: number[] };
    expect(ranges[0]).toBeGreaterThanOrEqual(3);
    expect(ranges[0]! + ranges[1]!).toBeLessThanOrEqual(13);
    change('a\n\nb', 'a\n\nx\n\ny\n\nb\n');
    change('a\n\nb\n\nc', 'a\n\nc');
    change('', 'a');
    change('a', '');
    expect(change('a\n\nb', 'a!\n\nb', 2).docChanged).toBe(false);
    change('a\n\nb', 'a!\n\nc', 2);
  });
});

test.each([
  ['a list of the kind', 'bulletList', '- a\n- b\n', 'a\n\nb\n'],
  ['a list of another', 'taskList', '- a\n- b\n', '- [ ] a\n- [ ] b\n'],
  ['lines before a list', 'bulletList', 'x\n\n- a\n- b\n', '- x\n- a\n- b\n'],
  ['lines after a list', 'orderedList', '- a\n- b\n\nx\n', '1. a\n2. b\n3. x\n'],
  ['a task that is done stays done', 'taskList', 'x\n\n- [x] a\n  - b\n', '- [ ] x\n- [x] a\n  - b\n'],
] as const)('everything selected, a list button: %s', (_, name, before, after) => {
  const t = new MarkdownText(s);
  let state = EditorState.create({ doc: t.open(before) });
  state = state.apply(state.tr.setSelection(new AllSelection(state.doc)));
  expect(toggleList(s, name)(state, (tr) => { state = state.apply(tr); })).toBe(true);
  expect(t.save(state.doc)).toBe(after);
});

test('bold on a selection that is partly bold makes all of it bold, and the button says so only then', () => {
  const t = new MarkdownText(s);
  let state = EditorState.create({ doc: t.open('a **b** c\n') });
  state = state.apply(state.tr.setSelection(new AllSelection(state.doc)));
  const press = () => mark(s, 'bold')(state, (tr) => { state = state.apply(tr); });
  expect(formats(state).has('bold')).toBe(false);
  press();
  expect(t.save(state.doc)).toBe('**a b c**\n');
  expect(formats(state).has('bold')).toBe(true);
  press();
  expect(t.save(state.doc)).toBe('a b c\n');
});

test('whatever is on the screen is written so that it reads back', () => {
  // small documents put together at random, the same ones every time
  let seed = 11;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const PARTS = ['a', 'b:', ' ', '  ', '*', '**', '_', '`', '``', '[', ']', '(', ')', '\\', '- ', '1. ', '# ', 'ü', '](x)', '~~', '+', '!', '<b>', '&amp;', '|', '>', '„x“', '.', 'www.a.b', '[[P]]', '=', '---', '[x] ', ':'];
  const inline = (heading: boolean): Node[] => Array.from({ length: rnd(6) }, () => {
    const marks = (['bold', 'italic', 'strikethrough', 'code'] as const).filter((m) => !rnd(m === 'code' ? 7 : 4)).map((m) => s.mark(m));
    if (!rnd(5)) marks.push(s.mark('link', { href: ['https://a.b/(c)', 'entry:1~x#y', '/a b', 'http://www.a.b'][rnd(4)], title: rnd(4) ? null : 'a "t"' }));
    const k = rnd(14);
    if (k === 0 && !heading) return s.node('hard_break');
    if (k === 1) return s.node('image', { src: '/i.png', alt: 'a [b' }, undefined, marks.filter((m) => m.type.name !== 'code'));
    if (k === 2 && !heading) return s.text(' ', [s.mark('wrap')]);
    return s.text(Array.from({ length: 1 + rnd(4) }, () => PARTS[rnd(PARTS.length)]).join(''), marks);
  });
  const textblock = () => (rnd(4) ? s.node('paragraph', null, inline(false)) : s.node('heading', { level: 1 + rnd(6) }, inline(true)));
  let lost = 0, all = 0;
  const words = (n: unknown[]) => JSON.stringify((n as string[][]).map((r) => r[0]).join('').replace(/\s/g, ''));
  for (let i = 0; i < 6000; i++) {
    const n = textblock();
    n.check();
    const text = writeBlock(n, { style });
    const [back, ...more] = text ? readBlocks(s, text) : [s.node('paragraph')];
    expect(more, JSON.stringify(text)).toEqual([]);
    all++;
    const [a, b] = [canon(n), canon(back!)];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    lost++;
    // where a mark cannot be written, every letter is still there
    expect(words(b), JSON.stringify([text, n.toJSON()])).toBe(words(a));
  }
  expect(lost / all).toBeLessThan(0.005);
});

test('whatever is done to a text, it is saved as it is on the screen', () => {
  // the buttons, keys and typing at random places of a page, each saved text opened again
  let seed = 5;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const DO: Array<() => Command> = [
    () => setStyle(s, ['p', '1', '2', 'code'][rnd(4)]!), () => toggleList(s, (['bulletList', 'orderedList', 'taskList'] as const)[rnd(3)]!), () => toggleQuote(s), () => insertDivider(s),
    () => mark(s, ['bold', 'italic', 'strikethrough', 'code'][rnd(4)]!), () => setLink('/x', 'x'), () => unlink, () => plainAtStart, () => leaveCode, () => move(1), () => move(-1), () => liftListItem(s.nodes.list_item!), () => sinkListItem(s.nodes.list_item!),
    () => splitListItem(s.nodes.list_item!), () => chainCommands(replaceBlocks, baseKeymap.Enter!), () => baseKeymap.Backspace!, () => baseKeymap.Delete!,
    () => (st, d) => { d?.(st.tr.insertText(['a', ' ', '- ', '*', 'b c', '1. ', '#'][rnd(7)]!)); return true; },
    () => insertNodes(readBlocks(s, ['[a](b)', '![a](b)', '- x\n- y', 'one\n\ntwo'][rnd(4)]!), !!rnd(2)),
  ];
  // what markdown has no word for: empty lines, spaces at the ends, how far apart a list's items are
  const seen = (d: Node): unknown => {
    const kids: unknown[] = [];
    if (d.type.name === 'markdown') return ['markdown', d.textContent.trim()];
    if (d.isTextblock && !d.type.spec.code) return d.type.name === 'paragraph' ? canon(d) : [d.type.name, d.attrs.level, canon(d)];
    if (d.type.spec.code) return ['code', d.textContent];
    // an edited block of markdown is whatever it says now
    const parts = d.type.name === 'doc' ? d.content.content.flatMap((c) => (c.type.name === 'markdown' ? new MarkdownText(s).open(c.textContent).content.content : [c])) : d.content.content;
    parts.forEach((c) => { const k = seen(c); if (!(c.type.name === 'paragraph' && !(k as unknown[]).length)) kids.push(k); });
    return [d.type.name, (kids.length && d.attrs.checked) ?? null, kids];
  };
  let lost = 0;
  for (let run = 0; run < 150; run++) {
    const t = new MarkdownText(s);
    let state = EditorState.create({ doc: t.open(PAGE), plugins: [tidy(), tableEditing(), tables()] });
    const done: string[] = [];
    for (let i = 0; i < 12; i++) {
      const at = rnd(state.doc.content.size + 1), to = rnd(3) ? at : Math.min(state.doc.content.size, at + rnd(30));
      state = state.apply(state.tr.setSelection(TextSelection.between(state.doc.resolve(at), state.doc.resolve(to))));
      const command = DO[rnd(DO.length)]!();
      command(state, (tr) => { state = state.apply(tr); });
      state.doc.check();
      const text = t.save(state.doc);
      done.push(text);
      const back = new MarkdownText(s).open(text);
      if (JSON.stringify(seen(back)) !== JSON.stringify(seen(state.doc))) {
        // marks that begin and end in each other's middle: the words are there, a mark is not
        const plain = (d: Node) => d.textContent.replace(/\s/g, '');
        if (plain(back) !== plain(state.doc) || ++lost > 3) expect(seen(back), JSON.stringify([run, i, done.slice(-2)])).toEqual(seen(state.doc));
        break;
      }
      expect(t.save(state.doc.copy(state.doc.content))).toBe(text);
    }
  }
});
