// Where a cursor is in the markdown of a text, and back: the document alone, without a browser.
import { expect, test } from 'vitest';
import { MarkdownText } from '../sinter/visual/document.js';
import { schemaFor } from '../sinter/visual/schema.js';

/** The text with `|` where a cursor before `word` on the screen is in the markdown, and `word` where that leads back to. */
function at(source: string, word: string, after = false) {
  const text = new MarkdownText(schemaFor(undefined, undefined));
  const doc = text.open(source);
  let pos = -1;
  doc.descendants((n, p) => {
    const i = n.isText ? n.text!.indexOf(word) : -1;
    if (i >= 0 && pos < 0) pos = p + i + (after ? word.length : 0);
  });
  if (pos < 0) throw new Error(`no ${word} in ${doc}`);
  const offset = text.offsetOf(doc, source, pos);
  expect(text.posOf(doc, source, offset), `${source}: back from ${offset}`).toBe(pos);
  return source.slice(0, offset) + '|' + source.slice(offset);
}

test.each([
  ['One two.\n\nThree four.', 'four', 'One two.\n\nThree |four.'],
  ['# Head line\n\nText', 'line', '# Head |line\n\nText'],
  ['A **bold word** here', 'word', 'A **bold |word** here'],
  ['A **bold** here', 'here', 'A **bold** |here'],
  ['See [the docs](https://a.test/the-end), then *go*.', 'then', 'See [the docs](https://a.test/the-end), |then *go*.'],
  ['See [a](https://a.test/x)x now', 'x', 'See [a](https://a.test/x)|x now'],
  ['![a cat](/c.png) cat', 'cat', '![a cat](/c.png) |cat'],
  ['- one\n- two\n  - three\n\nafter', 'three', '- one\n- two\n  - |three\n\nafter'],
  ['1. 1 apple\n2. 2 pears', '2', '1. 1 apple\n2. |2 pears'],
  ['- [ ] x\n- [x] x done', 'done', '- [ ] x\n- [x] x |done'],
  ['- [ ] x', 'x', '- [ ] |x'],
  ['> quoted\n> text\n\nend', 'text', '> quoted\n> |text\n\nend'],
  ['> - a\n>\n>   b', 'b', '> - a\n>\n>   |b'],
  ['```js\nlet js = 1;\n```\n\njs', 'js', '```js\nlet |js = 1;\n```\n\njs'],
  ['1 \\* 2 * 3', '3', '1 \\* 2 * |3'],
  ['| a | b |\n|---|---|\n| c | d |\n\nend', 'd', '| a | b |\n|---|---|\n| c | |d |\n\nend'],
  ['| a \\| b | same |\n|---|---|\n| same |  |\n| x<br>y |', 'y', '| a \\| b | same |\n|---|---|\n| same |  |\n| x<br>|y |'],
  ['same\n\nsame\n\nsame end', 'end', 'same\n\nsame\n\nsame |end'],
  ['😀 smile 😀 more', 'more', '😀 smile 😀 |more'],
  ['one  \ntwo', 'two', 'one  \n|two'],
])('%j before %j', (source, word, want) => {
  expect(at(source, word)).toBe(want);
});

test('the end of what is bold, of a line and of the text', () => {
  expect(at('A **bold**', 'bold', true)).toBe('A **bold|**');
  expect(at('One.\n\nTwo.\n', 'One.', true)).toBe('One.|\n\nTwo.\n');
  expect(at('One.\n\nTwo.\n', 'Two.', true)).toBe('One.\n\nTwo.|\n');
});

test('a place within what markdown adds is beside the letters, and any place is somewhere', () => {
  const source = '# T\n\nSee [a](https://a.test) and **b**\n\n- x\n-\n\n| a |\n|---|\n\n[d]: https://d.test\n\n---\n\nend';
  const text = new MarkdownText(schemaFor(undefined, undefined));
  const doc = text.open(source);
  let last = 0;
  for (let i = 0; i <= source.length; i++) {
    const pos = text.posOf(doc, source, i);
    expect(pos).toBeGreaterThanOrEqual(last);
    expect(pos).toBeLessThanOrEqual(doc.content.size);
    last = pos;
  }
  last = 0;
  for (let p = 0; p <= doc.content.size; p++) {
    const offset = text.offsetOf(doc, source, p);
    expect(offset).toBeGreaterThanOrEqual(last);
    last = offset;
  }
  const empty = text.open('');
  expect([text.posOf(empty, '', 0), text.offsetOf(empty, '', 1)]).toEqual([1, 0]);
});
