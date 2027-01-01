// A long text: an edit reads what is around it, and not all of the text again; and what it reads is enough.
import { EditorState } from 'prosemirror-state';
import type { Node } from 'prosemirror-model';
import { beforeEach, expect, test, vi } from 'vitest';

/** how many letters the parser was given */
let read = 0;
vi.mock('@tiaforge-ui/sinter-markdown/parser', async (original) => {
  const parser = await original<typeof import('@tiaforge-ui/sinter-markdown/parser')>();
  return { ...parser, tokenize: (source: string) => { read += source.length; return parser.tokenize(source); } };
});
const { MarkdownText } = await import('../sinter/visual/document.js');
const { schemaFor } = await import('../sinter/visual/schema.js');

const s = schemaFor();
const LONG = Array.from({ length: 400 }, (_, i) => (i % 10 === 4 ? `* item ${i}\n* more` : i % 10 === 8 ? `## Heading ${i}` : `This is paragraph ${i}, with **words** in it.`)).join('\n\n') + '\n';
/** `text` typed behind the first `word` */
function type(doc: Node, word: string, text: string): Node {
  let at = -1;
  doc.descendants((n, pos) => { if (at < 0 && n.isText && n.text!.includes(word)) at = pos + n.text!.indexOf(word) + word.length; return at < 0; });
  return EditorState.create({ doc }).tr.insertText(text, at).doc;
}
beforeEach(() => { read = 0; });

for (const [name, source] of [['a text', LONG], ['one with YAML before it', `---\ntitle: x\n---\n\n${LONG}`], ['one with link definitions', `${LONG}\n[r]: https://example.com\n`]] as const) {
  test(`${name}: each letter typed reads a few blocks`, () => {
    const t = new MarkdownText(s);
    let doc = t.open(source), value = source;
    for (const letter of 'word') {
      read = 0;
      const before = 'paragraph 200' + 'word'.slice(0, 'word'.indexOf(letter));
      doc = type(doc, before, letter);
      value = value.replace(before, before + letter);
      expect(t.save(doc)).toBe(value);
      expect(read).toBeLessThan(1500);
    }
  });
}

test('somebody else\'s edit reads the whole text, but not each of its blocks again', () => {
  const t = new MarkdownText(s), doc = t.open(LONG);
  const first = read;
  read = 0;
  const tr = EditorState.create({ doc }).tr;
  t.update(tr, LONG.replace('paragraph 200', 'paragraph two hundred'));
  expect(tr.doc.textContent).toContain('paragraph two hundred');
  expect(read).toBeLessThan(LONG.length * 1.5);
  expect(first).toBeGreaterThan(LONG.length * 2);
});

test('blocks that would run into each other are kept apart, also after other edits', () => {
  const t = new MarkdownText(s);
  let doc = t.open('a\n\nb\n# c\nd\n\n* e\n\nf\n');
  const save = () => t.save(doc);
  doc = type(doc, 'a', '!');
  expect(save()).toBe('a!\n\nb\n# c\nd\n\n* e\n\nf\n');
  // the heading becomes text, which would go on in the lines around it
  doc = EditorState.create({ doc }).tr.setNodeMarkup(doc.child(0).nodeSize + doc.child(1).nodeSize, s.nodes.paragraph!).doc;
  expect(save()).toBe('a!\n\nb\n\nc\n\nd\n\n* e\n\nf\n');
  // a comment, shown as its markdown
  const comment = s.nodes.markdown!.create(null, s.text('<!-- x -->'));
  doc = EditorState.create({ doc }).tr.insert(0, comment).doc;
  expect(save()).toBe('<!-- x -->\n\na!\n\nb\n\nc\n\nd\n\n* e\n\nf\n');
  // what goes between two lists makes them neighbors
  doc = t.open('* a\n\nb\n\n* c\n\nd\n');
  doc = type(doc, 'd', '!');
  expect(save()).toBe('* a\n\nb\n\n* c\n\nd!\n');
  const at = doc.child(0).nodeSize;
  doc = EditorState.create({ doc }).tr.delete(at, at + doc.child(1).nodeSize).doc;
  expect(save()).toBe('* a\n\n- c\n\nd!\n');
});

test('a letter typed after a part was copied reads a few blocks too', () => {
  const t = new MarkdownText(s);
  let doc = type(t.open(LONG), 'paragraph 200', 'x');
  const value = t.save(doc);
  expect(t.copy(doc.slice(0, doc.child(0).nodeSize).content)).toBe('This is paragraph 0, with **words** in it.');
  expect(t.save(doc)).toBe(value);
  read = 0;
  doc = type(doc, 'paragraph 200x', 'y');
  expect(t.save(doc)).toBe(value.replace('200x', '200xy'));
  expect(read).toBeLessThan(1500);
});
