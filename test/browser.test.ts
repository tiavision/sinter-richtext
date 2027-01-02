// The fixture pages built as an app and used in Chromium (or BROWSER=webkit), as a person types: the keys, the toolbar, the
// undo, pasting a link, the tabs and the live preview drawn by sinter-markdown, and a form that resets
// the value. Every page runs under `script-src 'self'; style-src 'self'; require-trusted-types-for
// 'script'` and fails on any violation report or console error.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test as one } from 'vitest';
import * as playwright from 'playwright';
import type { Browser, Page } from 'playwright';
import sinter from '@tiaforge-ui/sinter/vite';
import { app } from './app.js';

/** a few at once (vitest.config.ts), each in a page of its own; one that polls takes `expect` from its argument */
const test = one.concurrent;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'";
const a = app(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
/** the browser: Chromium, or with BROWSER=webkit the one of Safari */
const ENGINE = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'webkit' | 'firefox';
const dist = join(a.root, 'dist');
let server: Server;
let base: string;
let browser: Browser;

beforeAll(async () => {
  await build({
    root: a.root, logLevel: 'silent',
    plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown', '@tiavision/sinter-richtext'] })],
    build: { outDir: dist, emptyOutDir: true },
  });
  server = createServer((req, res) => {
    let path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path.endsWith('/')) path += 'index.html';
    if (path.endsWith('.png')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><path fill="teal" d="M0 0h80v50H0z"/></svg>');
      return;
    }
    try {
      const body = readFileSync(join(dist, path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  browser = await playwright[ENGINE].launch();
});
afterAll(async () => {
  await browser?.close();
  server?.close();
  a.remove();
});

/** a tab on `path` that records every policy violation and console error */
async function open(path: string, phone = false): Promise<{ page: Page; check: () => Promise<void> }> {
  const p = await browser.newPage(phone ? { viewport: { width: 400, height: 460 }, hasTouch: true, isMobile: true } : {});
  p.setDefaultTimeout(8000);
  const errors: string[] = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    (window as unknown as { __v: string[] }).__v = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __v: string[] }).__v.push(`${e.violatedDirective} ${e.sample}`));
  });
  await p.goto(base + path);
  await p.waitForFunction(() => document.documentElement.hasAttribute('data-sn-ready') || !!document.querySelector('textarea, .ProseMirror'));
  // (a long line of the page's own would make it wider than the phone)
  if (phone) await p.$$eval('pre', (all) => all.forEach((e) => { (e as HTMLElement).style.whiteSpace = 'pre-wrap'; (e as HTMLElement).style.overflowWrap = 'anywhere'; }));
  return { page: p, check: async () => {
    expect(await p.evaluate(() => (window as unknown as { __v: string[] }).__v)).toEqual([]);
    expect(errors).toEqual([]);
    await p.close();
  } };
}

const value = (p: Page, sel = 'textarea') => p.$eval(sel, (t) => (t as HTMLTextAreaElement).value);
/** puts the selection on the text, `«` and `»` marking it in `marked` */
async function select(p: Page, marked: string) {
  const start = marked.indexOf('«');
  const end = marked.indexOf('»') - 1;
  await p.focus('textarea');
  await p.$eval('textarea', (t, [s, e]) => (t as HTMLTextAreaElement).setSelectionRange(s!, e!), [start, end]);
}
const selection = (p: Page) => p.$eval('textarea', (t) => {
  const el = t as HTMLTextAreaElement;
  return el.value.slice(0, el.selectionStart) + '«' + el.value.slice(el.selectionStart, el.selectionEnd) + '»' + el.value.slice(el.selectionEnd);
});
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const count = (p: Page) => p.textContent('#count');

test('tabs: the source in the first frame, the preview drawn by md-doc when shown', async () => {
  const { page: p, check } = await open('');
  expect(await value(p)).toBe('# Fish & chips\n\nA short history of *fish & chips*.\n\n- London\n- Lancashire\n');
  expect(await p.$('.preview')).toBeNull(); // not rendered, so not parsed, until it is shown
  expect(await p.$eval('[role=tab][aria-selected=true]', (b) => b.textContent)).toBe('Write');
  await p.click('text=Preview');
  await p.waitForSelector('.preview h1');
  expect(await p.textContent('.preview h1')).toBe('Fish & chips');
  expect(await p.$$eval('.preview li', (l) => l.map((e) => e.textContent))).toEqual(['London', 'Lancashire']);
  expect(await p.isVisible('textarea')).toBe(false);
  expect(await p.isVisible('[role=toolbar]')).toBe(false);
  // back to the source, as it was
  await p.click('text=Write');
  expect(await p.isVisible('textarea')).toBe(true);
  expect(await p.$('.preview')).toBeNull();
  await check();
});

test('keys: Ctrl+B wraps the selection, and one undo takes it back; the model follows each edit', async () => {
  const { page: p, check } = await open('');
  await p.fill('textarea', 'one two three');
  expect(await count(p)).toBe('13 characters');
  await select(p, 'one «two» three');
  await p.keyboard.press(`${MOD}+b`);
  expect(await selection(p)).toBe('one **«two»** three');
  expect(await count(p)).toBe('17 characters');
  await p.keyboard.press(`${MOD}+i`);
  expect(await value(p)).toBe('one **_two_** three');
  await p.keyboard.press(`${MOD}+z`);
  expect(await value(p)).toBe('one **two** three');
  await p.keyboard.press(`${MOD}+z`);
  expect(await value(p)).toBe('one two three');
  expect(await count(p)).toBe('13 characters');
  await p.keyboard.press(`${MOD}+Shift+z`);
  expect(await value(p)).toBe('one **two** three');
  await check();
});

test('keys: Enter continues a list and ends it on an empty item; Tab nests an item, Shift+Tab takes it back', async () => {
  const { page: p, check } = await open('');
  await p.fill('textarea', '');
  await p.keyboard.type('- one');
  await p.keyboard.press('Enter');
  await p.keyboard.type('two');
  await p.keyboard.press('Tab');
  expect(await value(p)).toBe('- one\n  - two');
  expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA'); // Tab stayed in the field
  await p.keyboard.press('Enter');
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.type('three');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter'); // an empty item: the list ends
  await p.keyboard.type('after');
  expect(await value(p)).toBe('- one\n  - two\n- three\nafter');
  // Tab outside a list moves focus, as in any field
  await p.keyboard.press('Tab');
  expect(await p.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA');
  await check();
});

test('the toolbar: a button applies its command and keeps the focus and the selection in the textarea', async () => {
  const { page: p, check } = await open('');
  await p.fill('textarea', 'alpha\nbeta');
  await select(p, '«alpha\nbeta»');
  await p.click('[data-rt-command=bulletList]');
  expect(await selection(p)).toBe('- «alpha\n- beta»');
  expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  await p.click('[data-rt-command=bulletList]');
  expect(await value(p)).toBe('alpha\nbeta');
  await select(p, '«alpha»\nbeta');
  await p.click('[data-rt-command=link]');
  expect(await selection(p)).toBe('[alpha](«url»)\nbeta');
  await p.keyboard.type('https://example.com');
  expect(await value(p)).toBe('[alpha](https://example.com)\nbeta');
  await p.click('text=Preview');
  await p.waitForSelector('.preview a');
  expect(await p.$eval('.preview a', (e) => [e.getAttribute('href'), e.textContent])).toEqual(['https://example.com', 'alpha']);
  await check();
});

test('pasting a URL over selected text links it', async () => {
  const { page: p, check } = await open('');
  await p.fill('textarea', 'read the docs');
  await select(p, 'read the «docs»');
  await p.$eval('textarea', (t) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.com/docs');
    t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  expect(await selection(p)).toBe('read the [docs](https://example.com/docs)«»');
  expect(await count(p)).toBe(`${'read the [docs](https://example.com/docs)'.length} characters`);
  await check();
});

test('split: the preview is live beside the source, with the app\'s fill for links', async () => {
  const { page: p, check } = await open('split.html');
  expect(await p.$$('[role=tab]')).toHaveLength(0);
  expect(await p.textContent('.preview')).toBe(''); // md-doc over an empty draft: the fill, so not the default
  await p.focus('textarea');
  await p.keyboard.type('## Notes\n\nSee [the site](https://example.com).');
  await p.waitForFunction(() => document.querySelector('.preview h2')?.textContent === 'Notes');
  expect(await p.$eval('.preview a', (e) => [e.className, e.textContent])).toEqual(['ext', 'the site ↗']);
  expect(await p.getAttribute('textarea', 'placeholder')).toBe('Write in markdown');
  expect(await p.getAttribute('textarea', 'rows')).toBe('12');
  // the page's own help text, and aria-invalid from the page
  expect(await p.$eval('textarea', (t) => [t.getAttribute('aria-describedby'), t.getAttribute('aria-invalid')])).toEqual(['notes-help', null]);
  await p.fill('textarea', 'x'.repeat(201));
  await p.waitForFunction(() => document.querySelector('textarea')?.getAttribute('aria-invalid') === 'true');
  await check();
});

test('split: a long text scrolls in its pane, and the preview follows it', async () => {
  const { page: p, check } = await open('split.html');
  await p.setViewportSize({ width: 1100, height: 700 });
  const size = () => p.evaluate(() => {
    const [t, v] = [document.querySelector('textarea')!, document.querySelector('.preview')!];
    const [a, b] = [t.getBoundingClientRect(), v.getBoundingClientRect()];
    return { height: a.height, same: Math.abs(a.height - b.height) < 1, beside: b.left >= a.right - 1, scrolls: v.scrollHeight > v.clientHeight, at: v.scrollTop / (v.scrollHeight - v.clientHeight || 1) };
  });
  const empty = await size();
  await p.focus('textarea');
  await p.fill('textarea', Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\nText.`).join('\n\n'));
  await p.waitForFunction(() => document.querySelectorAll('.preview h2').length === 60);
  const long = await size();
  expect(long).toMatchObject({ same: true, beside: true, scrolls: true });
  expect(long.height).toBeGreaterThan(empty.height);
  expect(long.height).toBeLessThanOrEqual(0.75 * 700 + 1);
  for (const [top, at] of [[0, 0], [1e6, 1]] as const) {
    await p.$eval('textarea', (t, y) => { t.scrollTop = y; }, top);
    await p.waitForFunction((n) => { const v = document.querySelector('.preview')!; return Math.abs(v.scrollTop / (v.scrollHeight - v.clientHeight) - n) < 0.01; }, at);
  }
  // typing at the end keeps the end in sight
  await p.$eval('textarea', (t) => t.setSelectionRange(t.value.length, t.value.length));
  await p.keyboard.type('\n\n## The end\n\nLast words.');
  await p.waitForFunction(() => { const v = document.querySelector('.preview')!; return v.textContent!.includes('Last words.') && v.scrollHeight - v.clientHeight - v.scrollTop < 2; });
  // narrow: stacked, both in sight
  await p.setViewportSize({ width: 390, height: 700 });
  const narrow = await size();
  expect(narrow.beside).toBe(false);
  expect(narrow.height).toBeLessThanOrEqual(351);
  await check();
});

test('a form: its own toolbar, the comment policy in the preview, the value reset by the page', async () => {
  const { page: p, check } = await open('comment.html');
  expect(await p.$$eval('[role=toolbar] button', (bs) => bs.map((b) => b.getAttribute('aria-label')))).toEqual(['Bold', 'Link']);
  expect(await p.$eval('textarea', (t) => [t.hasAttribute('required'), t.getAttribute('maxlength'), t.getAttribute('aria-label')])).toEqual([true, '2000', 'Comment']);
  await p.focus('textarea');
  await p.keyboard.type('# Not a heading');
  await select(p, '# Not a «heading»');
  await p.click('[data-rt-command=bold]');
  expect(await value(p)).toBe('# Not a **heading**');
  await p.click('text=Preview');
  await p.waitForSelector('.preview strong');
  expect(await p.$$('.preview h1')).toHaveLength(0); // headings: 'strong'
  await p.click('#send');
  await p.waitForFunction(() => document.querySelector('#sent')?.textContent === '# Not a **heading**');
  await p.click('text=Write');
  expect(await value(p)).toBe(''); // the page set its state, and the textarea followed
  await check();
});

// <rt-visual> -------------------------------------------------------------------------------------------------------

const POST = '# Fish & chips\n\nA *short* history of [fish](https://example.com/fish)\nand __chips__.\n\n* London\n* Lancashire\n\n| Town | Year |\n|---|---|\n| Mossley | 1863 |\n\nSee [[Potatoes]].\n';
const draft = (p: Page) => p.$eval('#draft', (e) => e.textContent);
const TEXT = '#post .ProseMirror';
/** the cursor (or a selection) on `words` of the text: at their end, or over them */
const put = (p: Page, words: string, over = false, root = TEXT) => p.$eval(root, (el, [w, o]) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = n.textContent!.indexOf(w as string);
    if (i < 0) continue;
    (el as HTMLElement).focus();
    const end = i + (w as string).length;
    document.getSelection()!.setBaseAndExtent(n, o ? i : end, n, end);
    return;
  }
  throw new Error(`no "${w}"`);
}, [words, over] as const).then(() => p.waitForTimeout(30)); // the editor hears of a selection a moment later
const pasteInto = (p: Page, data: Record<string, string>, root = TEXT) => p.$eval(root, (t, d) => {
  const data = new DataTransfer();
  for (const [k, v] of Object.entries(d)) data.setData(k, v);
  t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, data);

test('visual: shows the text as it will look, and an edit changes the markdown of its block alone', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  expect(await p.textContent(`${TEXT} h1`)).toBe('Fish & chips');
  expect(await p.$$eval(`${TEXT} li`, (l) => l.map((e) => e.textContent))).toEqual(['London', 'Lancashire']);
  expect(await p.$$eval(`${TEXT} td`, (l) => l.map((e) => e.textContent))).toEqual(['Town', 'Year', 'Mossley', '1863']);
  expect(await p.$eval(TEXT, (e) => [e.getAttribute('role'), e.getAttribute('aria-label')])).toEqual(['textbox', 'Post']);
  expect(await draft(p)).toBe(POST); // showing it wrote nothing
  await put(p, 'chips', false, `${TEXT} h1`);
  await p.keyboard.type('!');
  expect(await draft(p)).toBe(POST.replace('# Fish & chips', '# Fish & chips!'));
  await p.keyboard.press(`${MOD}+z`);
  expect(await draft(p)).toBe(POST);
  // in a cell: the table is written anew, and nothing else
  await put(p, '1863');
  await p.keyboard.type('?');
  expect(await draft(p)).toBe(POST.replace('|---|---|', '| --- | --- |').replace('1863', '1863?'));
  await check();
});

/** what the menu of the button "+" puts in */
const insert = async (p: Page, sel: string, id: string) => {
  await p.click(`${sel} [data-rt-command=insert]`);
  await p.click(`${sel} [data-rt-action="insert:${id}"]`);
};

test('visual: the buttons and keys, pressed as the text is where the cursor is', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const pressed = (c: string) => p.getAttribute(`#post [data-rt-command=${c}]`, 'aria-pressed');
  await put(p, 'short');
  expect(await pressed('italic')).toBe('true');
  expect(await pressed('bold')).toBe('false');
  await put(p, 'history', true);
  await p.click('#post [data-rt-command=bold]');
  expect(await draft(p)).toContain('A *short* **history** of [fish](https://example.com/fish)\nand **chips**.');
  expect(await pressed('bold')).toBe('true');
  await put(p, 'London');
  expect(await pressed('bulletList')).toBe('true');
  await p.click('#post [data-rt-command=orderedList]');
  expect(await draft(p)).toContain('\n1. London\n2. Lancashire\n');
  await p.click('#post [data-rt-command=taskList]');
  expect(await draft(p)).toContain('* [ ] London\n* [ ] Lancashire\n');
  await p.click(`${TEXT} li:nth-child(2) input`);
  expect(await draft(p)).toContain('* [ ] London\n* [x] Lancashire\n');
  await put(p, 'Lancashire');
  await p.keyboard.press('Enter');
  await p.keyboard.type('York');
  await p.keyboard.press('Tab');
  expect(await draft(p)).toContain('* [ ] London\n* [x] Lancashire\n  * [ ] York\n');
  await put(p, 'Fish');
  expect(await p.$eval('#post select', (s) => (s as HTMLSelectElement).value)).toBe('1');
  await p.selectOption('#post select', '2');
  expect(await draft(p)).toMatch(/^## Fish & chips\n/);
  await p.selectOption('#post select', 'p');
  expect(await draft(p)).toMatch(/^Fish & chips\n\nA /);
  await p.click('#post [data-rt-command=quote]');
  expect(await draft(p)).toMatch(/^> Fish & chips\n\nA /);
  await insert(p, '#post', 'divider');
  expect(await draft(p)).toMatch(/^> Fish & chips\n>\n> ___\n/);
  await check();
});

test('visual: the right arrow leaves code at the end of a line', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click(TEXT);
  await p.keyboard.press(`${MOD}+a`);
  await p.keyboard.press('Delete');
  await p.keyboard.type('run ');
  await p.keyboard.press(`${MOD}+e`);
  await p.keyboard.type('npm test');
  await p.keyboard.press('ArrowRight');
  expect(await p.getAttribute('#post [data-rt-command=code]', 'aria-pressed')).toBe('false');
  await p.keyboard.type(' first');
  expect(await draft(p)).toBe('run `npm test` first\n');
  await check();
});

test('visual: typing makes lists, headings and links; Enter ends them', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click(TEXT);
  await p.keyboard.press(`${MOD}+a`);
  await p.keyboard.press('Delete');
  expect(await draft(p)).toBe('');
  expect(await p.$eval('#post .text', (e) => getComputedStyle(e, '::before').content)).toBe('"Write something"');
  await p.keyboard.type('## Shops\nOpen at www.example.com now, 5 * 3 _ *really*\n- one\ntwo\n\n1. first\n\n\n> said\n\n```code\n- x\n\n\nend');
  expect(await draft(p)).toBe('## Shops\n\nOpen at www.example.com now, 5 * 3 _ *really*\n\n- one\n- two\n\n1. first\n\n> said\n\n```\ncode\n- x\n```\n\nend\n'); // the line end the text had
  expect(await p.$eval(`${TEXT} a`, (a) => (a as HTMLElement).dataset.href)).toBe('http://www.example.com');
  await check();
});

test('visual: links, from the panel, over selected words, and taken away', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'short', true);
  await p.keyboard.press(`${MOD}+k`);
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-rt-link') === 'address');
  await p.keyboard.type('nonsense');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#post [role=alert]');
  await p.fill('#post [data-rt-link=address]', 'example.com/short');
  await p.keyboard.press('Enter');
  expect(await draft(p)).toContain('A [*short*](https://example.com/short) history');
  await put(p, 'fish');
  await p.click('#post [data-rt-command=link]');
  expect(await p.inputValue('#post [data-rt-link=address]')).toBe('https://example.com/fish');
  await p.click('#post [data-rt-link=remove]');
  expect(await draft(p)).toContain('history of fish\n');
  await put(p, 'history', true);
  await pasteInto(p, { 'text/plain': 'https://example.com/h' });
  expect(await draft(p)).toContain('[history](https://example.com/h) of fish\n');
  await check();
});

test('visual: a paste keeps the formats the text can have', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const html = '<b style="font-weight:normal"><h2>Pasted</h2><p>a <span style="font-weight:700">bold</span> <a href="https://x.y">link</a> <a href="javascript:alert(1)">no</a><img src="data:image/png;base64,AA"></p><ul><li><p>one</p></li></ul></b>';
  await put(p, '1863'); // in markdown: its text alone
  await put(p, 'Lancashire');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await pasteInto(p, { 'text/html': html, 'text/plain': 'x' });
  expect(await draft(p)).toContain('* Lancashire\n\n## Pasted\n\na **bold** [link](https://x.y) no\n\n');
  await pasteInto(p, { 'text/html': html, 'text/plain': 'x' }, '#few .ProseMirror');
  expect(await p.$$('#few .ProseMirror :is(h2, ul, img)')).toHaveLength(0);
  expect(await p.textContent('#few .ProseMirror strong')).toBe('bold');
  await check();
});

/** the text of `sel` empty, the cursor in it */
const clear = async (p: Page, sel = TEXT) => {
  await p.click(sel);
  await p.keyboard.press(`${MOD}+a`);
  await p.keyboard.press('Delete');
};

test('visual: pasted markdown is read as such, and with Shift as it is', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  const chat = '## Shops\n\nOpen **now**, see [the list](https://example.com/list):\n\n1. one\n2. two\n';
  await pasteInto(p, { 'text/plain': chat });
  expect(await draft(p)).toBe(chat);
  expect(await p.textContent(`${TEXT} h2`)).toBe('Shops');
  // an editor of code colors its lines, and says nothing more
  await clear(p);
  await pasteInto(p, { 'text/plain': '- a\n- b', 'text/html': '<div><span style="color: red">- a</span></div><div>- b</div>' });
  expect(await p.$$eval(`${TEXT} li`, (l) => l.length)).toBe(2);
  // a page that says how it looks is right
  await clear(p);
  await pasteInto(p, { 'text/plain': '**x**', 'text/html': '<p>**x**</p>' });
  expect((await draft(p))!.trim()).toBe('\\*\\*x\\*\\*');
  // what only looks a little like it stays
  await clear(p);
  await pasteInto(p, { 'text/plain': '24. December, 5 * 3 * 2, a_b_c #1' });
  expect(await p.textContent(TEXT)).toBe('24. December, 5 * 3 * 2, a_b_c #1');
  expect(await p.$(`${TEXT} li, ${TEXT} em`)).toBeNull();
  // in code nothing is read
  await clear(p);
  await p.keyboard.type('```\n');
  await pasteInto(p, { 'text/plain': '# a\n- b' });
  expect(await p.textContent(`${TEXT} pre`)).toContain('# a\n- b');
  await clear(p);
  await p.keyboard.down('Shift');
  await pasteInto(p, { 'text/plain': '**x**' });
  await p.keyboard.up('Shift');
  expect((await draft(p))!.trim()).toBe('\\*\\*x\\*\\*');
  // without the formats
  const few = '#few .ProseMirror';
  await p.click(few);
  await pasteInto(p, { 'text/plain': '# Hi **you**' }, few);
  expect(await p.$(`${few} h1`)).toBeNull();
  expect(await p.textContent(`${few} strong`)).toBe('you');
  await check();
});

test('visual: lists pasted from Word and with boxes keep what they are', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const word = (sign: string, text: string, level = 1, of = 1) => `<p class=MsoListParagraph style='margin-left:36.0pt;mso-list:l${of} level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${sign}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>`;
  const into = async (html: string) => { await clear(p); await pasteInto(p, { 'text/html': html, 'text/plain': 'x' }); return (await draft(p))!.trimEnd(); };
  expect(await into(`<p class=MsoNormal>Before</p>\n${word('·', 'One')}\n${word('o', 'In it', 2)}\n${word('1.', 'Number', 3)}\n${word('·', '<b>Two</b>')}\n<p class=MsoNormal>Between</p>\n${word('3.', 'Three')}\n${word('4.', 'Four')}`))
    .toBe('Before\n\n- One\n  - In it\n    1. Number\n- **Two**\n\nBetween\n\n3. Three\n4. Four');
  expect(await into('<ul><li><input type="checkbox" checked disabled> done</li><li><input type="checkbox"> todo<ul><li>plain</li></ul></li></ul>')).toBe('- [x] done\n- [ ] todo\n  - plain');
  expect(await into('<ul><li role="checkbox" aria-checked="true"><p>done</p></li><li role="checkbox" aria-checked="false"><p>todo</p></li></ul>')).toBe('- [x] done\n- [ ] todo');
  await check();
});

test('visual: a box typed at the start of a line makes a task', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  await p.keyboard.type('[ ] one');
  await p.keyboard.press('Enter');
  await p.keyboard.type('two');
  expect((await draft(p))!.trimEnd()).toBe('- [ ] one\n- [ ] two');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await p.keyboard.type('[x] three');
  expect((await draft(p))!.trimEnd()).toBe('- [ ] one\n- [ ] two\n- [x] three');
  // what was typed comes back
  await clear(p);
  await p.keyboard.type('[ ] ');
  await p.keyboard.press('Backspace');
  expect(await p.textContent(TEXT)).toBe('[ ] ');
  await check();
});

test('visual: a form that was sent leaves nothing in the editor', async () => {
  const { page: p, check } = await open('visual.html');
  const NOTE = '#few .ProseMirror';
  await p.click(NOTE);
  await p.keyboard.type('hi there ');
  await p.click('#send');
  await p.waitForFunction(() => document.querySelector('#sent')?.textContent === 'hi there');
  expect(await p.$eval(NOTE, (e) => e.textContent)).toBe('');
  expect(await p.$eval('#few .text', (e) => e.hasAttribute('data-empty'))).toBe(true);
  await check();
});

test('visual: typed marks become formats, and Backspace gives back what was typed', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  await p.keyboard.type('a **b c** d `x*y*` ~~no~~ _so_ snake_case_name 2*3*4');
  expect(await draft(p)).toBe('a **b c** d `x*y*` ~~no~~ *so* snake_case_name 2\\*3\\*4\n');
  expect(await p.$$eval(`${TEXT} :is(strong, code, em, s, del)`, (l) => l.map((e) => e.textContent))).toEqual(['b c', 'x*y*', 'no', 'so']);
  await clear(p);
  await p.keyboard.type('**b**');
  await p.keyboard.press('Backspace');
  expect(await p.textContent(TEXT)).toBe('**b**');
  expect(await p.$(`${TEXT} strong`)).toBeNull();
  await clear(p);
  await p.keyboard.type('24. ');
  expect(await p.$(`${TEXT} ol`)).not.toBeNull();
  await p.keyboard.press('Backspace');
  await p.keyboard.type('December');
  expect(await p.$(`${TEXT} ol`)).toBeNull();
  expect(await p.textContent(TEXT)).toBe('24. December');
  await check();
});

test('visual: an address becomes a link with Enter, and pasted on its own', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  const links = () => p.$$eval(`${TEXT} a`, (l) => l.map((e) => (e as HTMLElement).dataset.href));
  await p.keyboard.type('see www.example.com');
  await p.keyboard.press('Enter');
  await p.keyboard.type('next');
  expect(await links()).toEqual(['http://www.example.com']);
  expect(await p.$$eval(`${TEXT} > p`, (l) => l.map((e) => e.textContent))).toEqual(['see www.example.com', 'next']);
  await clear(p);
  await pasteInto(p, { 'text/plain': 'https://example.com/a_b' });
  await p.keyboard.type(' and');
  expect(await links()).toEqual(['https://example.com/a_b']);
  expect(await p.textContent(`${TEXT} a`)).toBe('https://example.com/a_b');
  await check();
});

test('visual: the toolbar is one stop of Tab, with the arrows inside; keys make lists and headings', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const now = () => p.evaluate(() => document.activeElement?.getAttribute('data-rt-command') ?? document.activeElement?.className ?? '');
  expect(await p.$$eval('#post .tools [tabindex="0"]', (l) => l.length)).toBe(1);
  await put(p, 'history');
  await p.keyboard.press('Alt+F10');
  expect(await now()).toBe('undo');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowRight');
  expect(await now()).toBe('style');
  await p.keyboard.press('ArrowRight');
  expect(await now()).toBe('bold');
  await p.keyboard.press('ArrowRight');
  expect(await now()).toBe('italic');
  await p.keyboard.press('End');
  expect(await now()).toBe('insert');
  await p.keyboard.press('ArrowRight');
  expect(await now()).toBe('undo');
  await p.keyboard.press('Escape');
  expect(await now()).toContain('ProseMirror');
  await p.keyboard.press(`${MOD}+Shift+Digit7`);
  expect(await draft(p)).toContain('1. A *short*');
  // the first item cannot go further in, and the cursor stays
  await p.keyboard.press('Tab');
  expect(await now()).toContain('ProseMirror');
  await p.keyboard.press(`${MOD}+Shift+Digit7`);
  await p.keyboard.press(`${MOD}+Alt+Digit2`);
  expect(await draft(p)).toContain('## A *short*');
  await p.keyboard.press(`${MOD}+Alt+Digit0`);
  expect(await draft(p)).toContain('\nA *short*');
  await put(p, 'history', true);
  await p.keyboard.press(`${MOD}+Shift+KeyX`);
  expect(await draft(p)).toContain('~~history~~');
  // out of the editor by keys alone
  await put(p, 'London');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Tab');
  expect(await now()).not.toContain('ProseMirror');
  await check();
});

test('visual: what is put in comes from one menu, by its button or by typing /', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  const names = () => p.$$eval('#post .pop .item', (l) => l.map((e) => e.textContent));
  await p.click('#post [data-rt-command=insert]');
  expect(await names()).toEqual(['Link to…', 'File', 'Table', 'Saying', 'Code', 'Divider']);
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-rt-action') === 'insert:page');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Home');
  await p.keyboard.press('Enter');
  expect(await p.textContent('#entry')).toBe('page');
  await p.keyboard.type('up /');
  await p.waitForSelector('#post .pop[role=listbox]:popover-open');
  expect(await p.getAttribute(TEXT, 'aria-activedescendant')).toBe(await p.getAttribute('#post .pop .now', 'id'));
  await p.keyboard.type('div');
  expect(await names()).toEqual(['Divider']);
  await p.keyboard.press('Enter');
  expect(await p.isVisible('#post .pop')).toBe(false);
  await p.keyboard.type('/heading');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Low');
  expect(await draft(p)).toBe('up\n\n---\n\n## Low\n');
  // a / that is one, and a menu nobody wants
  await p.keyboard.press('Enter');
  await p.keyboard.type('and/or /');
  await p.waitForSelector('#post .pop:popover-open');
  await p.keyboard.press('Escape');
  expect(await p.isVisible('#post .pop')).toBe(false);
  await p.keyboard.type('x');
  expect(await draft(p)).toBe('up\n\n---\n\n## Low\n\nand/or /x\n');
  await p.keyboard.type(' /say');
  await p.waitForSelector('#post .pop:popover-open');
  await p.keyboard.press('Enter');
  expect(await p.textContent('#entry')).toBe('quote');
  expect(await draft(p)).toBe('up\n\n---\n\n## Low\n\nand/or /x\n');
  await check();
});

test('visual: a block of code has a language, chosen at the block or typed after the three backticks', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await clear(p);
  const LANG = `${TEXT} .language`;
  await p.keyboard.type('```\nlet a');
  expect(await p.$$eval(`${LANG} option`, (l) => l.map((e) => e.textContent))).toEqual(['No language', 'JavaScript', 'Python']);
  await p.selectOption(LANG, 'python');
  expect((await draft(p))!.trim()).toBe('```python\nlet a\n```');
  // markdown put into code would be code
  await p.click('#post [data-rt-command=insert]');
  await p.waitForFunction(() => document.activeElement?.closest('.pop'));
  expect(await p.$$eval('#post .pop .item:not([aria-disabled])', (l) => l.map((e) => e.textContent))).not.toContain('Link to…');
  await p.keyboard.press('Escape');
  // the cursor is where it was
  await p.keyboard.type(' = 1');
  expect((await draft(p))!.trim()).toBe('```python\nlet a = 1\n```');
  await p.keyboard.press(`${MOD}+z`);
  expect(await p.textContent(`${TEXT} pre`)).toBe('let a');
  expect(await p.$eval(LANG, (s) => (s as HTMLSelectElement).value)).toBe('');
  await clear(p);
  await p.keyboard.type('```js\nx');
  expect((await draft(p))!.trim()).toBe('```js\nx\n```');
  expect(await p.$eval(LANG, (s) => (s as HTMLSelectElement).value)).toBe('javascript');
  // one from a page, which the app does not name
  await clear(p);
  await pasteInto(p, { 'text/html': '<pre><code class="hljs language-rust">fn a()</code></pre>', 'text/plain': 'fn a()' });
  expect((await draft(p))!.trim()).toBe('```rust\nfn a()\n```');
  expect(await p.$eval(LANG, (s) => (s as HTMLSelectElement).selectedOptions[0]!.text)).toBe('rust');
  await p.selectOption(LANG, '');
  expect((await draft(p))!.trim()).toBe('```\nfn a()\n```');
  // an app that names none
  await p.click('#list p');
  await insert(p, '#list', 'codeBlock');
  expect(await p.isVisible('#list .language')).toBe(false);
  await check();
});

test('visual: a language picked while the page draws again is the block\'s', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const LANG = `${TEXT} .language`;
  await p.click(`${TEXT} p`);
  await insert(p, '#post', 'codeBlock');
  await p.waitForSelector(LANG);
  // a person's pick is an `input`, then a `change`, and what the page has to do comes between them (selectOption leaves no room for it)
  const pick = (value: string, between: string) => p.$eval(LANG, async (el, [value, between]) => {
    const select = el as HTMLSelectElement, option = select.options[1];
    select.value = value!;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLElement>(between!)!.click();
    await new Promise((r) => setTimeout(r, 50));
    // the list may be open: its options are the ones it had
    const same = select.options[1] === option;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return same;
  }, [value, between]);
  expect(await pick('python', '#mia')).toBe(true);
  expect(await draft(p)).toContain('```python\n');
  expect(await pick('javascript', '#other')).toBe(true);
  expect(await draft(p)).toContain('```javascript\n');
  expect(await p.$eval(LANG, (s) => (s as HTMLSelectElement).value)).toBe('javascript');
  await check();
});

test('visual: the same buttons work on the markdown', async ({ expect }) => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click('#post [data-rt-mode=markdown]');
  await p.waitForSelector('#post textarea');
  expect(await p.$$eval('#post [role=toolbar]', (l) => l.filter((e) => e.checkVisibility()).length)).toBe(1);
  const at = (word: string, to = word) => p.$eval('#post textarea', (t, [word, to]) => {
    const el = t as HTMLTextAreaElement, i = el.value.indexOf(word!);
    el.focus();
    el.setSelectionRange(i, i + to!.length);
  }, [word, to]);
  await at('history');
  await p.click('#post [data-rt-command=bold]');
  expect(await draft(p)).toContain('A *short* **history** of');
  await at('Fish');
  await expect.poll(() => p.$eval('#post select', (s) => (s as HTMLSelectElement).value)).toBe('1');
  await p.selectOption('#post select', '3');
  expect(await draft(p)).toMatch(/^### Fish & chips\n/);
  await p.selectOption('#post select', 'p');
  expect(await draft(p)).toMatch(/^Fish & chips\n/);
  await at('See');
  await insert(p, '#post', 'divider');
  expect(await draft(p)).toContain('---');
  await insert(p, '#post', 'page');
  expect(await p.textContent('#entry')).toBe('page');
  expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  await p.click('#post [data-rt-mode=visual]');
  await p.waitForSelector(`${TEXT} hr`);
  await check();
});

test('visual: the markdown and back, the choice sent to the page; nothing changes on the way', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click('#post [data-rt-mode=markdown]');
  expect(await value(p, '#post textarea')).toBe(POST);
  expect(await p.isVisible(TEXT)).toBe(false);
  expect(await p.textContent('#mode')).toBe('markdown');
  await p.waitForSelector('#post .preview h1');
  await p.fill('#post textarea', POST.replace('London', 'Leeds'));
  await p.click('#post [data-rt-mode=visual]');
  expect(await p.textContent('#mode')).toBe('visual');
  expect(await p.$$eval(`${TEXT} li`, (l) => l.map((e) => e.textContent))).toEqual(['Leeds', 'Lancashire']);
  expect(await draft(p)).toBe(POST.replace('London', 'Leeds'));
  await check();
});

test('visual: a value from the page replaces the blocks that differ, the cursor and the typing elsewhere kept', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'London');
  await p.keyboard.type('!');
  await p.$eval('#outside', (b) => (b as HTMLElement).click());
  await p.waitForSelector(`${TEXT} a[data-href="entry:1~potatoes"]`);
  await p.keyboard.type('?');
  expect(await draft(p)).toBe(POST.replace('London', 'London!?').replace('[[Potatoes]]', '[Potatoes](entry:1~potatoes)'));
  // an undo takes back the typing, not what the page set
  await p.keyboard.press(`${MOD}+z`);
  expect(await draft(p)).toBe(POST.replace('[[Potatoes]]', '[Potatoes](entry:1~potatoes)'));
  await check();
});

/** an edited paragraph has its bold in one way of writing it */
const EDITED = POST.replace('__chips__', '**chips**');
const press = (p: Page, id: string) => p.$eval(id, (b) => (b as HTMLElement).click());

test('visual: what somebody else writes in the same paragraph leaves the cursor, a new line and a space where they are', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'history');
  await press(p, '#other');
  await p.waitForSelector(`${TEXT} p:has-text("Here is a")`);
  await p.keyboard.type('!');
  expect(await draft(p)).toBe(EDITED.replace('A *short* history', 'Here is a *short* history!'));
  await p.keyboard.press(`${MOD}+z`);
  await put(p, 'London');
  await p.keyboard.press('Enter');
  await press(p, '#outside');
  await p.waitForSelector(`${TEXT} a[data-href="entry:1~potatoes"]`);
  await p.keyboard.type('York');
  expect(await draft(p)).toContain('* London\n* York\n* Lancashire');
  await check();
});

test('markdown: what somebody else writes leaves the cursor, and the text selected', async () => {
  const { page: p, check } = await open('visual.html');
  await p.click('#post [data-rt-mode=markdown]');
  await p.waitForSelector('#post textarea');
  const source = POST.replace('A *short*', 'Here is a *short*');
  await select(p, POST.replace('London', '«London»'));
  await press(p, '#other');
  await p.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#post textarea')!.value.includes('Here is'));
  expect(await selection(p)).toBe(source.replace('London', '«London»'));
  await p.keyboard.type('York');
  expect(await draft(p)).toBe(source.replace('London', 'York'));
  await check();
});

const place = (p: Page) => p.textContent('#place');

test('visual and markdown: tells where the writer is, and that they left', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  expect(await place(p)).toBe('none');
  await put(p, 'chips', true, `${TEXT} p`);
  expect(await place(p)).toBe('chips__|.\n\n* Lon');
  await put(p, 'Lon');
  expect(await place(p)).toBe('|don\n* La');
  await p.keyboard.type('g');
  expect(await place(p)).toBe('|don\n* La');
  // the bar is not away
  await p.focus(`#post [data-rt-command=style]`);
  expect(await place(p)).toBe('|don\n* La');
  await p.focus('#outside');
  expect(await place(p)).toBe('away');
  await p.click('#post [data-rt-mode=markdown]');
  await select(p, (await draft(p))!.replace('short', '«short»'));
  await p.waitForFunction(() => document.querySelector('#place')!.textContent!.startsWith('short|'));
  await p.focus('#outside');
  expect(await place(p)).toBe('away');
  await check();
});

/** The letters before each cursor on the screen, what is selected, and that the two are where the text has them. */
const shown = (p: Page, root: string) => p.$eval(root, (el) => [...el.querySelectorAll<HTMLElement>('.rt-cursor')].map((c) => {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEndBefore(c);
  return `${r.toString().slice(-6)}|${c.querySelector<HTMLElement>('.rt-name')!.dataset.name}`;
}).concat([...el.querySelectorAll('.rt-selected')].map((s) => s.textContent!)));

test('visual and markdown: shows others where they are, and they stay at their words', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await press(p, '#mia');
  await p.waitForSelector(`${TEXT} .rt-cursor`);
  expect(await shown(p, TEXT)).toEqual([expect.stringMatching(/A \|Mia$/), 'ashire|Ben', 'Lancashire']);
  expect(await p.$eval(`${TEXT} .rt-cursor`, (c) => getComputedStyle(c).borderInlineStartColor)).toBe('rgb(179, 38, 30)');
  expect(await p.$eval(`${TEXT} .rt-selected`, (c) => getComputedStyle(c).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  // typing before them, and beside them: the page is told, and they are no part of the text
  await put(p, 'Fish');
  await p.keyboard.type('es');
  expect(await shown(p, TEXT)).toContain('Lancashire');
  expect(await draft(p)).toBe(POST.replace('Fish &', 'Fishes &'));

  await p.click('#post [data-rt-mode=markdown]');
  await p.waitForSelector('.others .rt-cursor');
  expect(await shown(p, '.others > div')).toEqual([expect.stringMatching(/A \*\|Mia$/), 'ashire|Ben', 'Lancashire']);
  // the unseen text lies over the textarea's: as high, and as wide
  const size = await p.$eval('#post textarea', (t) => [t.scrollHeight, t.clientWidth, document.querySelector('.others > div')!.clientHeight, document.querySelector('.others > div')!.clientWidth]);
  expect(Math.abs(size[0]! - size[2]!)).toBeLessThanOrEqual(24);
  expect(size[1]).toBe(size[3]);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/markdown.png` });
  await p.click('#post [data-rt-mode=visual]');
  if (process.env.SHOTS) { await p.waitForTimeout(100); await p.screenshot({ path: `${process.env.SHOTS}/visual.png` }); }
  await check();
});

/** What is marked on the screen, and what of it stands out. */
const marked = (p: Page) => p.$$eval('#marks .ProseMirror .rt-mark', (all) => {
  const text = (of: Element[]) => of.map((el) => el.textContent).join('|');
  return { all: text(all), on: text(all.filter((el) => el.classList.contains('on'))) };
});

test('visual and markdown: marks passages, says which was clicked, and asks for a comment on what is selected', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector('.rt-mark');
  expect(await marked(p)).toEqual({ all: 'open on |Monday| at| nine|cake|Bring', on: '' });
  // the shorter of two at one place
  await p.click('#marks .rt-mark:text-is("Monday")');
  await p.waitForFunction(() => document.querySelector('#opened')!.textContent === 'day');
  expect((await marked(p)).on).toBe('Monday| at');
  await p.click('#marks .rt-mark >> text=cake');
  await p.waitForFunction(() => document.querySelector('#opened')!.textContent === 'list');
  // they stay at their words, and are no part of the text
  await p.click('#marks .ProseMirror h1');
  await p.keyboard.press('End');
  await p.keyboard.type('s for us');
  expect(await marked(p)).toEqual({ all: 'open on |Monday| at| nine|cake|Bring', on: 'cake|Bring' });
  expect(await p.textContent('#plan')).toBe('# Plans for us\n\nWe open on **Monday** at nine.\n\n- Bring cake\n- Bring tea\n');
  expect(await p.textContent('#opened')).toBe('list');

  const comment = '#marks [data-rt-command=comment]';
  expect(await p.getAttribute(comment, 'aria-disabled')).toBe('true');
  await p.dblclick('#marks .rt-mark:text-is("Monday")');
  await p.waitForSelector(`${comment}[aria-disabled=false]`);
  await p.click(comment);
  await p.waitForFunction(() => document.querySelector('#said')!.textContent === 'Monday');

  await p.click('#marks [data-rt-mode=markdown]');
  await p.waitForSelector('#marks .others .rt-mark.on');
  expect(await p.$$eval('#marks .others .rt-mark', (all) => all.map((el) => el.textContent))).toEqual(['open on ', '**Monday** at', ' nine', 'cake\n- Bring']);
  await p.$eval('#marks textarea', (t) => { const el = t as HTMLTextAreaElement, at = el.value.indexOf('tea'); el.focus(); el.setSelectionRange(at, at + 3); });
  await p.keyboard.press(`${MOD}+Alt+KeyM`);
  await p.waitForFunction(() => document.querySelector('#said')!.textContent === 'tea');
  await press(p, '#none');
  await p.waitForFunction(() => !document.querySelector('#marks .others .rt-mark'));
  await p.click('#marks [data-rt-mode=visual]');
  await p.waitForSelector('#marks .ProseMirror:visible');
  await p.waitForFunction(() => !document.querySelector('#marks .ProseMirror .rt-mark'));
  await check();
});

// (an IME is played with Chromium's own protocol: no other browser has one)
one.runIf(ENGINE === 'chromium')('a word being composed is not cut short by somebody else\'s edit, and both are kept', async () => {
  for (const mode of ['visual', 'markdown']) {
    const { page: p, check } = await open('visual.html');
    await p.waitForSelector(`${TEXT} h1`);
    if (mode === 'visual') await put(p, 'history');
    else {
      await p.click('#post [data-rt-mode=markdown]');
      await p.waitForSelector('#post textarea');
      await select(p, POST.replace('history', 'history«»'));
    }
    const post = mode === 'visual' ? EDITED : POST;
    const ime = await p.context().newCDPSession(p);
    await ime.send('Input.imeSetComposition', { text: 'k', selectionStart: 1, selectionEnd: 1 });
    await press(p, '#other');
    await p.waitForTimeout(50);
    await ime.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
    await p.waitForTimeout(50);
    // the page has both already
    expect(await draft(p), mode).toBe(post.replace('A *short* history', 'Here is a *short* historyかな'));
    await ime.send('Input.insertText', { text: '仮名' });
    await p.waitForTimeout(50);
    await p.keyboard.type('!');
    expect(await draft(p), mode).toBe(post.replace('A *short* history', 'Here is a *short* history仮名!'));
    if (mode === 'visual') expect(await p.textContent(`${TEXT} h1 + p`)).toContain('Here is a short history仮名!');
    else expect(await value(p, '#post textarea')).toBe(await draft(p));
    await check();
  }
});

test('visual and markdown: insertMarkdown puts a picture or a link in at the cursor', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const insert = (markdown: string, block: boolean) => p.evaluate(([m, b]) => {
    const all = document.querySelectorAll('#post [data-rt-editor], #post');
    return !all[all.length - 1]!.dispatchEvent(new CustomEvent('rt-insert', { detail: { markdown: m, block: b }, cancelable: true }));
  }, [markdown, block] as const);
  await put(p, 'chips', false, `${TEXT} p`);
  expect(await insert('[Page](entry:2)', false)).toBe(true);
  expect(await draft(p)).toContain('and **chips**[Page](entry:2).\n\n* London');
  await put(p, 'Fish');
  expect(await insert('![A fish](/fish.png)', true)).toBe(true);
  expect(await draft(p)).toMatch(/^# Fish\n\n!\[A fish\]\(\/fish\.png\)\n\n# {1,2}& chips\n\nA /);
  await p.click('#post [data-rt-mode=markdown]');
  await p.$eval('#post textarea', (t) => (t as HTMLTextAreaElement).setSelectionRange(6, 6));
  expect(await insert('![B](/b.png)', true)).toBe(true);
  expect(await draft(p)).toMatch(/^# Fish\n\n!\[B\]\(\/b\.png\)\n\n!\[A fish/);
  p.once('response', () => {});
  await p.close().catch(() => {}); // /fish.png is not there: its 404 is a console error
  void check;
});

test('visual: a required field with few formats, places to link to and a limit', async () => {
  const { page: p, check } = await open('visual.html');
  const FEW = '#few .ProseMirror';
  await p.waitForSelector(FEW);
  expect(await p.$('#few [data-rt-mode]')).toBeNull();
  await p.click('#send'); // empty: the form's own check, and the focus goes to the text
  expect(await p.textContent('#sent')).toBe('');
  expect(await p.evaluate(() => document.activeElement?.className)).toContain('ProseMirror');
  await p.keyboard.type('# no - ');
  await p.click('#few [data-rt-command=link]');
  await p.selectOption('#few [data-rt-link=to]', 'page:about');
  await p.click('#few [data-rt-link=set]');
  expect(await p.textContent('#few [role=status]')).toMatch(/Too long by \d+ characters/);
  await p.waitForFunction(() => document.querySelector('#few .ProseMirror')?.getAttribute('aria-invalid') === 'true');
  await p.click('#send');
  await p.waitForFunction(() => document.querySelector('#sent')?.textContent === '\\# no - [About us](page:about)');
  expect(await p.textContent(FEW)).toBe(''); // the page set its state, and the text followed
  await check();
});

test('visual: only the headings a text may have', async () => {
  const { page: p, check } = await open('visual.html');
  const LEVELS = '#levels .ProseMirror';
  await p.click(LEVELS);
  expect(await p.$$eval('#levels [data-rt-command=style] option', (all) => all.map((o) => (o as HTMLOptionElement).value))).toEqual(['p', '2', '3', 'code']);
  await p.keyboard.type('# One');
  expect(await p.inputValue('#levels [data-rt-command=style]')).toBe('2');
  await p.keyboard.press('Enter');
  await pasteInto(p, { 'text/html': '<h1>Two</h1><h6>Three</h6>', 'text/plain': 'x' }, LEVELS);
  await p.waitForFunction(() => document.querySelector('#levels output')?.textContent === '## One\n\n## Two\n\n### Three');
  await check();
});

test('text: every word of both editors is the one the page gives', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector('#visual .ProseMirror .box');
  /** what an element says: its text, and the names, tooltips and examples of what is in it */
  const words = (sel: string) => p.$eval(sel, (root) => {
    const said = new Set<string>();
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('.ProseMirror') && !el.matches('.box, .ProseMirror')) continue;
      for (const a of ['aria-label', 'title', 'placeholder']) if (el.getAttribute(a)) said.add(el.getAttribute(a)!);
      for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue!.trim() && !el.closest('.ProseMirror')) said.add(n.nodeValue!.trim());
    }
    return [...said].sort();
  });
  const BUTTONS = ['Aufgabenliste', 'Aufgabenliste (Strg+Umschalt+9)', 'Aufzählung', 'Aufzählung (Strg+Umschalt+8)', 'Durchgestrichen', 'Durchgestrichen (Strg+Umschalt+X)',
    'Fett', 'Fett (Strg+B)', 'Kursiv', 'Kursiv (Strg+I)', 'Nummerierte Liste', 'Nummerierte Liste (Strg+Umschalt+7)', 'Quelltext', 'Quelltext (Strg+E)', 'Verweis', 'Verweis (Strg+K)', 'Zitat'];
  const sorted = (...all: string[]) => all.sort();
  const VISUAL = [...BUTTONS, 'Einfügen', 'Text', 'Text: Formatierung', 'Art des Textes', 'Fließtext', 'Quelltextblock',
    'Überschrift 1', 'Überschrift 2', 'Überschrift 3', 'Überschrift 4', 'Als "Markdown"', 'Führt zu', 'Eine Adresse', 'Seite',
    'Adresse', 'beispiel.de oder name@beispiel.de', 'Verweis setzen', 'Abbrechen', 'Erledigt',
    'Rückgängig', 'Rückgängig (Strg+Z)', 'Wiederholen', 'Wiederholen (Strg+Y)', 'Einrücken', 'Ausrücken', 'Hinauf', 'Hinunter', 'Zeile', 'Spalte', 'Vorige Zelle', 'Nächste Zelle'];
  expect(await words('#visual')).toEqual(sorted(...VISUAL));
  expect(await p.$eval('#visual pre', (pre) => getComputedStyle(pre, '::before').content)).toBe('"Als \\"Markdown\\""');

  await p.click('#visual li');
  await p.click('#visual [data-rt-command=link]');
  await p.fill('#visual [data-rt-link=address]', 'keine Adresse');
  await p.click('#visual [data-rt-link=set]');
  expect(await p.textContent('#visual [role=alert]')).toBe('Das ist keine Adresse.');
  await p.fill('#visual [data-rt-link=address]', 'https://beispiel.de/ein-langer-weg');
  await p.click('#visual [data-rt-link=set]');
  await p.waitForFunction(() => /^\d+ Zeichen zu lang\.$/.test(document.querySelector('#visual [role=status]')?.textContent?.trim() ?? ''));
  await p.click('#visual .ProseMirror a');
  await p.click('#visual [data-rt-command=link]');
  expect(await p.textContent('#visual [data-rt-link=set]')).toBe('Verweis ändern');
  expect(await p.textContent('#visual [data-rt-link=remove]')).toBe('Verweis entfernen');
  await p.click('#visual [data-rt-link=cancel]');

  // the markdown's editor has them too
  await p.click('#visual [data-rt-command=insert]');
  expect(await words('#visual .pop')).toEqual(sorted('Tabelle', 'Trennlinie', 'Quelltextblock', 'Zitat'));
  await p.keyboard.press('Escape');
  await p.click('#visual [data-rt-mode=markdown]');
  await p.waitForSelector('#visual textarea');
  expect(await words('#visual .source')).toEqual(sorted('Formatierung', 'Text', 'Text: Vorschau', 'Nichts anzuzeigen.'));
  expect(await p.textContent('#visual .switch')).toBe('Als Text zeigen');
  expect(await words('#source')).toEqual(sorted('Einrücken', 'Ausrücken', ...BUTTONS, 'Überschrift', 'Formatierung', 'Kommentar', 'Schreiben', 'Vorschau'));

  // one word given: the others stay English
  expect(await p.getAttribute('#one [data-rt-command=bold]', 'title')).toBe('Strong (Ctrl+B)');
  expect(await p.getAttribute('#one [data-rt-command=italic]', 'title')).toBe('Italic (Ctrl+I)');
  await check();
});

const markdown = (p: Page) => p.textContent('#markdown');
const LIST = 'Who brings what\n\n| Dish | Who | How many |\n| --- | --- | --- |\n| Salad | Mia | 2 |\n| Bread | Ben | 4 |\n';
const cell = (row: number, col: number) => `#list tr:nth-child(${row}) > td:nth-child(${col})`;

test('table: a size, words into its cells, a column and a row moved by their menus, one undo each', async () => {
  const { page: p, check } = await open('visual.html');
  await p.click('#list p');
  await insert(p, '#list', 'table');
  await p.hover('#list [data-rt-size="2 2"]');
  expect((await p.textContent('#list .sizes p'))).toBe('2 × 2');
  await p.keyboard.press('Escape');
  expect(await p.isVisible('#list .pop')).toBe(false);
  await insert(p, '#list', 'table');
  await p.click('#list [data-rt-size="2 2"]');
  await p.keyboard.type('Day');
  await p.keyboard.press('Tab');
  await p.keyboard.type('Meal');
  for (let i = 0; i < 3; i++) await p.keyboard.press('Tab');
  await p.keyboard.type('Fri');
  await p.keyboard.press('Enter');
  await p.keyboard.type('late');
  expect(await markdown(p)).toBe(LIST.replace('what\n\n', 'what\n\n| Day | Meal |\n| --- | --- |\n|  |  |\n| Fri<br>late |  |\n\n'));
  await p.click('#list .rt-table [data-rt-handle=column]');
  await p.click('#list [data-rt-action=deleteTable]');
  expect(await markdown(p)).toBe(LIST);

  await p.click(cell(3, 2));
  await p.click('#list [data-rt-command=insert]');
  expect(await p.getAttribute('#list [data-rt-action="insert:table"]', 'aria-disabled')).toBe('true');
  await p.keyboard.press('Escape');
  expect(await p.isDisabled('#list [data-rt-command=bulletList]')).toBe(true);
  await p.click(`${cell(1, 2)} > [data-rt-handle=column]`);
  // the first choice has the focus, and the keys go through them
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-rt-action') === 'columnBefore');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  const moved = LIST.replace('Dish | Who', 'Who | Dish').replace('Salad | Mia', 'Mia | Salad').replace('Bread | Ben', 'Ben | Bread');
  expect(await markdown(p)).toBe(moved);
  await p.click(`${cell(3, 1)} > [data-rt-handle=row]`);
  expect(await p.getAttribute('#list [data-rt-action=rowDown]', 'aria-disabled')).toBe('true');
  await p.click('#list [data-rt-action=rowUp]');
  expect(await markdown(p)).toContain('| Ben | Bread | 4 |\n| Mia | Salad | 2 |');
  await p.keyboard.press(`${MOD}+z`);
  expect(await markdown(p)).toBe(moved);
  await p.click('#list .rt-add[data-rt-grow=row]');
  await p.keyboard.type('Zoe');
  expect(await markdown(p)).toBe(`${moved.trimEnd()}\n| Zoe |  |  |\n`);
  await check();
});

test('table: cells pasted from a spreadsheet, and text into one', async () => {
  const { page: p, check } = await open('visual.html');
  const paste = (d: Record<string, string>) => pasteInto(p, d, '#list .ProseMirror');
  await p.click(cell(3, 3));
  await paste({ 'text/html': '<table style="width: 9px"><tr><td colspan="2" style="text-align: right"><p>a</p><p>b</p></td></tr><tr><td>c</td><td>d</td></tr></table>', 'text/plain': 'x' });
  expect(await markdown(p)).toBe('Who brings what\n\n| Dish | Who | How many |  |\n| --- | --- | --- | --- |\n| Salad | Mia | 2 |  |\n| Bread | Ben | a<br>b |  |\n|  |  | c | d |\n');
  expect((await p.textContent('#list [role=status]'))!.trim()).toBe('A merged cell was split. Its text is in the first of its cells.');
  await p.keyboard.type('!');
  expect((await p.textContent('#list [role=status]'))!.trim()).toBe('');
  await p.click('#list p');
  await paste({ 'text/plain': 'A\tB\n1\t2' });
  expect(await markdown(p)).toContain('Who brings what\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n| Dish');
  await p.click(cell(2, 1));
  await p.keyboard.press('End');
  await paste({ 'text/plain': 'one\n\ntwo', 'text/html': '<p>one</p><h2>two</h2>' });
  expect(await markdown(p)).toContain('| 1one<br>two | 2 |');
  await check();
});

test('table: where somebody else writes nothing goes away, and one that came apart is put right', async () => {
  const { page: p, check } = await open('visual.html');
  await p.click('#alice');
  await p.waitForSelector(`${cell(2, 2)} .rt-cursor`);
  await p.click(`${cell(1, 2)} > [data-rt-handle=column]`);
  await p.waitForSelector('#list .busy');
  expect(await p.textContent('#list .busy')).toBe('Alice is writing in this column');
  expect(await p.getAttribute('#list [data-rt-action=deleteColumn]', 'aria-disabled')).toBe('true');
  expect(await p.getAttribute('#list [data-rt-action=columnAfter]', 'aria-disabled')).toBeNull();
  await p.click('#list [data-rt-action=deleteColumn]', { force: true });
  expect(await markdown(p)).toBe(LIST);
  await p.keyboard.press('Escape');
  await p.click('#apart');
  expect(await markdown(p)).toContain('| --- | --- |\n');
  expect(await p.$$eval('#list td', (l) => l.length)).toBe(9);
  await p.waitForFunction((want) => document.querySelector('#markdown')!.textContent === want, LIST);
  await check();
});

test('table: on a phone the menus are at the bottom', async () => {
  const { page: p, check } = await open('visual.html');
  await p.setViewportSize({ width: 380, height: 700 });
  await p.click(cell(2, 1));
  await p.waitForSelector('#list [data-rt-menu=column]');
  await p.click('#list [data-rt-cell="1"]');
  await p.keyboard.type('!');
  expect(await markdown(p)).toContain('| Salad | Mia! | 2 |');
  await p.click('#list [data-rt-menu=column]');
  await p.waitForSelector('#list .pop.sheet .item');
  expect(await p.$eval('#list .pop', (e) => Math.round(innerHeight - e.getBoundingClientRect().bottom))).toBe(0);
  await p.click('#list [data-rt-action=deleteColumn]');
  expect(await markdown(p)).toContain('| Salad | 2 |');
  await p.click('#list p');
  expect(await p.isVisible('#list [data-rt-menu=column]')).toBe(false);
  await insert(p, '#list', 'table');
  expect(await p.$$eval('#list .rt-table:first-of-type td', (l) => l.length)).toBeGreaterThan(8);
  expect(await markdown(p)).toContain('|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n');
  await check();
});

test('visual: a line and an item move up and down, and an undo takes it back', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'Lancashire');
  await p.keyboard.press('Alt+ArrowUp');
  expect(await draft(p)).toContain('* Lancashire\n* London\n');
  await p.keyboard.type('!');
  expect(await draft(p)).toContain('* Lancashire!\n* London\n');
  await put(p, 'chips');
  await p.keyboard.press('Alt+ArrowDown');
  expect(await draft(p)).toMatch(/^A \*short\*[^]*__chips__\.\n\n# Fish & chips\n/);
  await p.click('#post [data-rt-command=undo]');
  expect(await draft(p)).toMatch(/^# Fish & chips\n/);
  expect(await p.getAttribute('#post [data-rt-command=redo]', 'aria-disabled')).toBe('false');
  await check();
});

/** where the cursor is on the screen */
const caret = (p: Page) => p.evaluate(() => {
  const r = getSelection()!.getRangeAt(0), box = r.getClientRects()[0] ?? (r.startContainer as Element).getBoundingClientRect();
  return { top: box.top, bottom: box.bottom };
});
const DOCK = '#post .tools:popover-open';

test('phone: the buttons are above the keyboard while one writes, and never over the line one writes in', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  await p.waitForSelector(`${TEXT} h1`);
  expect(await p.isVisible('#post .tools')).toBe(false);
  await p.tap(`${TEXT} li:last-child`);
  await p.waitForSelector(DOCK);
  const row = await p.$eval(DOCK, (e) => ({ bottom: innerHeight - e.getBoundingClientRect().bottom, height: e.getBoundingClientRect().height, told: document.documentElement.style.getPropertyValue('--rt-dock') }));
  expect(row.bottom).toBe(0);
  expect(row.height).toBeLessThan(56);
  expect(row.told).toBe(`${row.height}px`);
  expect(await p.$$eval(`${DOCK} button`, (all) => all.filter((b) => b.checkVisibility()).every((b) => b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44))).toBe(true);
  await put(p, 'Lancashire');
  await p.tap(`${DOCK} [data-rt-touch=list] [data-rt-command=indent]`);
  expect(await draft(p)).toContain('* London\n  * Lancashire\n');
  await p.tap(`${DOCK} [data-rt-command=outdent]`);
  await p.tap(`${DOCK} [data-rt-command=moveUp]`);
  expect(await draft(p)).toContain('* Lancashire\n* London\n');
  for (let i = 0; i < 14; i++) { await p.keyboard.press('Enter'); await p.keyboard.type(`town ${i}`); }
  const top = () => p.$eval(DOCK, (e) => e.getBoundingClientRect().top);
  await expect.poll(async () => (await caret(p)).bottom <= await top()).toBe(true);
  // a smaller window, as with a keyboard that comes
  await p.setViewportSize({ width: 400, height: 300 });
  await expect.poll(async () => { const c = await caret(p); return c.bottom <= await top() && c.top >= 0; }).toBe(true);
  // the link's fields take the place of the buttons
  await p.tap(`${DOCK} [data-rt-command=link]`);
  await p.waitForSelector('#post .link:popover-open');
  expect(await p.isVisible('#post .tools')).toBe(false);
  await p.fill('#post [data-rt-link=address]', 'example.com');
  await p.tap('#post [data-rt-link=set]');
  expect(await draft(p)).toContain('example.com');
  await p.waitForSelector(DOCK);
  // in a table its buttons are the first ones
  await put(p, 'Mossley');
  await p.tap(`${DOCK} [data-rt-cell="1"]`);
  await p.keyboard.type('!');
  expect(await draft(p)).toContain('| Mossley | 1863! |');
  await p.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(() => p.isVisible('#post .tools')).toBe(false);
  expect(await p.evaluate(() => document.documentElement.style.getPropertyValue('--rt-dock'))).toBe('');
  await check();
});

const CARD = '#post .card:popover-open';
/** pastes or drops files, as the browser says it: a script cannot make a trusted event */
const give = (p: Page, sel: string, type: 'paste' | 'drop', files: [string, string][], data: Record<string, string> = {}) => p.$eval(sel, (el, [type, files, data]) => {
  const d = new DataTransfer(), box = el.getBoundingClientRect();
  for (const [name, mime] of files) d.items.add(new File(['x'], name, { type: mime }));
  for (const [k, v] of Object.entries(data)) d.setData(k, v);
  const e = type === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + box.height / 2 });
  el.dispatchEvent(e);
  return e.defaultPrevented;
}, [type, files, data] as const);
/** as placeFile */
const stand = (p: Page, sel: string, id: string, markdown: string | null, block = true) => p.$eval(`${sel} [data-rt-editor], ${sel}[data-rt-editor]`, (el, detail) => !el.dispatchEvent(new CustomEvent('rt-place', { detail, cancelable: true })), { id, markdown, block });
const ids = async (p: Page) => (await p.textContent('#files'))!.split(',').map((f) => f.split(' ')[0]!);

test('visual: a card at a link says where it leads, opens it, and leads to its fields; typing sends it away', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click(`${TEXT} a`);
  await p.waitForSelector(CARD);
  expect(await p.textContent(`${CARD} .says`)).toBe('https://example.com/fish');
  expect(await p.$eval(`${CARD} a`, (a) => [(a as HTMLAnchorElement).href, (a as HTMLAnchorElement).target, (a as HTMLAnchorElement).rel])).toEqual(['https://example.com/fish', '_blank', 'noopener noreferrer']);
  const [link, card] = [(await p.locator(`${TEXT} a`).first().boundingBox())!, (await p.locator(CARD).boundingBox())!];
  expect(card.y).toBeGreaterThanOrEqual(link.y + link.height);
  expect(card.y).toBeLessThan(link.y + link.height + 20);
  await p.keyboard.type('y');
  expect(await p.isVisible(CARD)).toBe(false);
  await p.keyboard.press('ArrowLeft');
  await p.waitForSelector(CARD);
  await p.keyboard.press('Escape');
  expect(await p.isVisible(CARD)).toBe(false);
  await p.click(`${TEXT} a`);
  await p.click(`${CARD} [data-rt-card=edit]`);
  await p.fill('#post [data-rt-link=text]', 'fried fish');
  await p.fill('#post [data-rt-link=address]', 'example.com/fried');
  await p.click('#post [data-rt-link=set]');
  expect(await draft(p)).toContain('history of [fried fish](https://example.com/fried)\nand');
  await p.click(`${TEXT} a`);
  await p.click(`${CARD} [data-rt-card=remove]`);
  expect(await draft(p)).toContain('history of fried fish\nand');
  await p.keyboard.press(`${MOD}+z`);
  expect(await draft(p)).toContain('[fried fish](https://example.com/fried)');
  // an address of the app's own: what the app says of it
  await p.click('#outside');
  await p.click(`${TEXT} p:last-child a`);
  await p.waitForSelector(CARD);
  expect(await p.textContent(`${CARD} .says`)).toBe('Page: Potatoes');
  expect(await p.getAttribute(`${CARD} a`, 'href')).toBe('/split.html');
  await p.click(`${CARD} [data-rt-card=edit]`);
  expect(await p.textContent('#post .link .hint')).toBe('Page: Potatoes');
  await p.click('#post [data-rt-link=cancel]');
  // elsewhere, there is none
  await p.click(`${TEXT} h1`);
  expect(await p.isVisible(CARD)).toBe(false);
  // one that is new, with its text
  await p.keyboard.press('End');
  await p.click('#post [data-rt-command=link]');
  await p.fill('#post [data-rt-link=address]', 'example.com');
  await p.fill('#post [data-rt-link=text]', ' here');
  await p.keyboard.press('Enter');
  expect(await draft(p)).toContain('# Fish & chips [here](https://example.com)');
  await check();
});

test('visual: files pasted and dropped go to the app, and what they become stands where they were put', async ({ expect }) => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'chips');
  const before = await draft(p);
  expect(await give(p, `${TEXT} h1`, 'paste', [['boat.png', 'image/png'], ['menu.pdf', 'application/pdf'], ['a.exe', 'application/x-msdownload']])).toBe(true);
  expect(await p.$$eval(`${TEXT} .rt-wait`, (l) => l.map((e) => (e as HTMLElement).dataset.name))).toEqual(['boat.png', 'menu.pdf']);
  expect(await p.textContent('#post [role=status]')).toMatch(/Uploading boat\.png, menu\.pdf…\s*a\.exe cannot be put in here\./);
  expect(await draft(p)).toBe(before);
  const [boat, menu] = await ids(p);
  // the writer goes on, somebody else too, and the second one is there first
  await p.click(`${TEXT} li:last-child`);
  await p.keyboard.press('End');
  await p.keyboard.type('!');
  await p.$eval('#other', (b) => (b as HTMLElement).click());
  expect(await stand(p, '#post', menu!, '[Menu](/menu.pdf)', false)).toBe(true);
  expect(await stand(p, '#post', boat!, '![Boat](/boat.png)')).toBe(true);
  expect(await draft(p)).toMatch(/^# Fish & chips\n\n!\[Boat\]\(\/boat\.png\)\n\n# \[Menu\]\(\/menu\.pdf\)\n\nHere is/);
  expect(await p.$(`${TEXT} .rt-wait`)).toBeNull();
  await p.keyboard.type('?');
  expect(await draft(p)).toContain('* Lancashire!?');
  // two pictures, in their order; one that fails leaves nothing
  await put(p, 'London');
  await give(p, `${TEXT} li p`, 'drop', [['1.png', 'image/png'], ['2.png', 'image/png'], ['3.png', 'image/png']]);
  const three = await ids(p);
  await stand(p, '#post', three[0]!, '![1](/1.png)', false);
  await stand(p, '#post', three[1]!, null);
  await stand(p, '#post', three[2]!, '![3](/3.png)', false);
  expect(await draft(p)).toContain('![1](/1.png)![3](/3.png)');
  expect(await p.$(`${TEXT} .rt-wait`)).toBeNull();
  // a spreadsheet's cells come with a picture of them, and stay cells
  await p.click(`${TEXT} li:last-child`);
  await give(p, `${TEXT} li:last-child p`, 'paste', [['image.png', 'image/png']], { 'text/plain': 'a\tb\nc\td', 'text/html': '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>' });
  expect(await draft(p)).toContain('| a | b |');
  // the markdown is shown before it is there
  await give(p, `${TEXT} h1`, 'paste', [['late.png', 'image/png']]);
  const [late] = await ids(p);
  await p.click('#post [data-rt-mode=markdown]');
  await p.waitForSelector('#post textarea');
  expect(await stand(p, '#post', late!, '![Late](/late.png)')).toBe(true);
  expect(await draft(p)).toContain('![Late](/late.png)');
  expect(await give(p, '#post textarea', 'paste', [['x.png', 'image/png']])).toBe(true);
  expect(await p.textContent('#post .source [role=status]')).toContain('Uploading x.png…');
  await stand(p, '#post', (await ids(p))[0]!, '![X](/x.png)');
  expect(await draft(p)).toContain('![X](/x.png)');
  expect(await p.textContent('#post .source [role=status]')).not.toContain('Uploading');
  // an editor that takes none says so
  expect(await give(p, '#list .ProseMirror p', 'paste', [['boat.png', 'image/png']])).toBe(true);
  await expect.poll(() => p.textContent('#list [role=status]')).toContain('boat.png cannot be put in here.');
  await check();
});

test('visual: a picture is described, replaced and removed from its card', async ({ expect }) => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click(`${TEXT} h1`);
  await p.keyboard.press('End');
  await give(p, `${TEXT} h1`, 'paste', [['boat.png', 'image/png']]);
  await stand(p, '#post', (await ids(p))[0]!, '![](/boat.png)');
  await p.locator(`${TEXT} img[src="/boat.png"]`).click({ force: true });
  await p.waitForSelector(CARD);
  expect(await p.textContent(`${CARD} .says`)).toBe('No description');
  await p.click(`${CARD} [data-rt-card=describe]`);
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-rt-link') === 'description');
  await p.keyboard.type('A boat [red]');
  await p.keyboard.press('Enter');
  expect(await draft(p)).toContain('![A boat \\[red\\]](/boat.png)');
  await p.waitForSelector(CARD);
  // its size stands after what it shows, and stays with it
  const pressed = () => p.$$eval(`${CARD} [aria-pressed=true]`, (all) => all.map((b) => b.textContent));
  expect(await pressed()).toEqual(['Original']);
  await p.click(`${CARD} [data-rt-wide="200"]`);
  expect(await draft(p)).toContain('![A boat \\[red\\]|200](/boat.png)');
  await expect.poll(pressed).toEqual(['Small']);
  expect(await p.textContent(`${CARD} .says`)).toBe('A boat [red]');
  expect(await p.$eval(`${TEXT} img[src="/boat.png"]`, (i) => [i.getAttribute('width'), i.getAttribute('alt')])).toEqual(['200', 'A boat [red]']);
  await p.click(`${CARD} [data-rt-card=describe]`);
  await p.waitForFunction(() => document.activeElement?.getAttribute('data-rt-link') === 'description');
  expect(await p.inputValue('#post [data-rt-link=description]')).toBe('A boat [red]');
  await p.keyboard.press('Enter');
  expect(await draft(p)).toContain('![A boat \\[red\\]|200](/boat.png)');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click(`${CARD} [data-rt-card=replace]`)]);
  expect(chooser.isMultiple()).toBe(false);
  await chooser.setFiles({ name: 'ship.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await p.waitForSelector(`${TEXT} img.rt-waiting`);
  await stand(p, '#post', (await ids(p))[0]!, '![ship](/ship.png)');
  expect(await draft(p)).toContain('![A boat \\[red\\]|200](/ship.png)');
  await p.locator(`${TEXT} img[src="/ship.png"]`).click({ force: true });
  await p.click(`${CARD} [data-rt-wide=""]`);
  expect(await draft(p)).toContain('![A boat \\[red\\]](/ship.png)');
  await p.click(`${CARD} [data-rt-card=remove]`);
  expect(await draft(p)).not.toContain('ship.png');
  // and from the toolbar
  const [more] = await Promise.all([p.waitForEvent('filechooser'), insert(p, '#post', 'file')]);
  await more.setFiles({ name: 'cat.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await stand(p, '#post', (await ids(p))[0]!, '![cat](/cat.png)');
  expect(await draft(p)).toContain('![cat](/cat.png)');
  await check();
});

test('phone: the card is above the buttons, and the line one is in above it', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  await p.waitForSelector(`${TEXT} h1`);
  await p.tap(`${TEXT} a`);
  await p.waitForSelector(CARD);
  const at = () => p.evaluate(([card, dock]) => {
    const c = document.querySelector(card!)!.getBoundingClientRect(), d = document.querySelector(dock!)!.getBoundingClientRect();
    return { gap: Math.round(d.top - c.bottom), top: c.top, told: parseFloat(document.documentElement.style.getPropertyValue('--rt-dock')), both: Math.round(c.height + d.height) };
  }, [CARD, DOCK]);
  await expect.poll(async () => { const a = await at(); return a.gap === 0 && Math.abs(a.told - a.both) <= 1 && (await caret(p)).bottom <= a.top; }).toBe(true);
  expect(await p.$$eval(`${CARD} :is(a, button)`, (all) => all.every((b) => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44))).toBe(true);
  await p.tap(`${CARD} [data-rt-card=edit]`);
  await p.waitForSelector('#post .link:popover-open');
  expect(await p.isVisible(CARD)).toBe(false);
  await p.tap('#post [data-rt-link=cancel]');
  await p.waitForSelector(CARD);
  await check();
});

test('phone: a button of the row stays where it is when others come and go', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  await p.tap(`${TEXT} p`);
  await p.waitForSelector(DOCK);
  await put(p, 'chips');
  const button = `${DOCK} [data-rt-command=bulletList]`;
  const left = () => p.$eval(button, (e) => e.getBoundingClientRect().left);
  await p.$eval(button, (e) => e.scrollIntoView({ inline: 'center' }));
  const before = await left();
  await p.tap(button);
  expect(await p.isVisible(`${DOCK} [data-rt-touch=list]`)).toBe(true);
  expect(Math.abs(await left() - before)).toBeLessThan(2);
  await p.tap(button);
  expect(await p.isVisible(`${DOCK} [data-rt-touch=list]`)).toBe(false);
  const after = await left();
  expect(after >= 0 && after + 44 <= 400).toBe(true);
  // another place: its own buttons are first
  await put(p, 'Lancashire');
  await expect.poll(() => p.$eval(DOCK, (e) => e.scrollLeft)).toBe(0);
  await check();
});

test('phone: the row begins with what one needs most, and fades where it goes on', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  await p.setViewportSize({ width: 360, height: 460 });
  await p.tap(`${TEXT} p`);
  await p.waitForSelector(DOCK);
  const row = () => p.$$eval(`${DOCK} :is(button, select)`, (all) => all.filter((e) => e.checkVisibility()).map((e) => ({ name: (e as HTMLElement).dataset.rtCommand, left: e.getBoundingClientRect().left, right: e.getBoundingClientRect().right })).sort((a, b) => a.left - b.left));
  const first = await row();
  expect(first.map((b) => b.name)).toEqual(['insert', 'bulletList', 'orderedList', 'taskList', 'link', 'bold', 'italic', 'style', 'undo', 'redo', 'strikethrough', 'code', 'quote', 'moveUp', 'moveDown']);
  expect(first.filter((b) => b.right <= 360).map((b) => b.name)).toEqual(['insert', 'bulletList', 'orderedList', 'taskList', 'link', 'bold', 'italic']);
  expect(first.every((b, i) => !i || b.left >= first[i - 1]!.right)).toBe(true);
  const fades = () => p.$eval(DOCK, (e) => [getComputedStyle(e, '::before').opacity, getComputedStyle(e, '::after').opacity]);
  expect(await fades()).toEqual(['0', '1']);
  await p.$eval(DOCK, (e) => { e.scrollLeft = 60; });
  await expect.poll(fades).toEqual(['1', '1']);
  await p.$eval(DOCK, (e) => { e.scrollLeft = 9999; });
  await expect.poll(fades).toEqual(['1', '0']);
  // the last one is all there
  expect((await row()).at(-1)!.right).toBeLessThanOrEqual(360);
  // the arrows go as the eye does
  await p.keyboard.press('Alt+F10');
  expect(await p.evaluate(() => (document.activeElement as HTMLElement).dataset.rtCommand)).toBe('insert');
  await p.keyboard.press('ArrowRight');
  expect(await p.evaluate(() => (document.activeElement as HTMLElement).dataset.rtCommand)).toBe('bulletList');
  // in a table: its buttons, and none that do nothing there before those that do
  await put(p, 'Mossley');
  const cell = (await p.$$eval(`${DOCK} button`, (all) => all.filter((e) => e.checkVisibility()).map((e) => ({ el: (e as HTMLElement).dataset.rtCommand ?? '', off: (e as HTMLButtonElement).disabled, left: e.getBoundingClientRect().left })).sort((a, b) => a.left - b.left)));
  expect(cell.slice(0, 8).map((b) => b.el)).toEqual(['', '', '', '', 'insert', 'link', 'bold', 'italic']);
  expect(cell.slice(cell.findIndex((b) => b.off)).every((b) => b.off)).toBe(true);
  // an app's own buttons stay as it has them
  await p.$eval('#few .ProseMirror', (e) => (e as HTMLElement).focus());
  await p.waitForSelector('#few .tools:popover-open');
  expect(await p.$$eval('#few .tools button', (all) => all.filter((e) => e.checkVisibility()).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((e) => (e as HTMLElement).dataset.rtCommand))).toEqual(['bold', 'link']);
  await check();
});

/** loads the page again with a `visualViewport` the test sets, as a phone's keyboard lies over the page */
const withKeyboard = async (p: Page) => {
  await p.addInitScript(() => Object.defineProperty(window, 'visualViewport', { value: Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 }) }));
  await p.reload();
  await p.waitForSelector('textarea, .ProseMirror');
};
/** where the line with the cursor of a textarea ends, counted in lines: the texts of these tests have none that wrap */
const lineEnd = (p: Page, sel: string) => p.$eval(sel, (e) => {
  const t = e as HTMLTextAreaElement, style = getComputedStyle(t);
  return t.getBoundingClientRect().top + parseFloat(style.paddingTop) + t.value.slice(0, t.selectionEnd).split('\n').length * parseFloat(style.lineHeight) - t.scrollTop;
});

test('phone: over the markdown the buttons are above the keyboard too, and the line one writes in above them', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  const AREA = '#post textarea', dock = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--rt-dock'));
  await p.tap('#post .switch');
  await p.waitForSelector(AREA);
  await p.waitForSelector(DOCK);
  expect(await dock()).toMatch(/^\d+px$/);
  const type = async (text: string, at: number) => { await p.fill(AREA, text); await p.$eval(AREA, (t, n) => (t as HTMLTextAreaElement).setSelectionRange(n, n), at); await p.waitForTimeout(60); };
  const long = Array.from({ length: 40 }, (_, i) => `- line ${i}`).join('\n') + '\n\ntext';
  await type(long, long.length);
  const top = () => p.$eval(DOCK, (e) => e.getBoundingClientRect().top);
  await expect.poll(async () => await lineEnd(p, AREA) <= await top()).toBe(true);
  // the steps of a list are there in one
  expect(await p.isVisible(`${DOCK} [data-rt-touch=list]`)).toBe(false);
  await type(long, 3);
  expect(await p.isVisible(`${DOCK} [data-rt-touch=list] [data-rt-command=indent]`)).toBe(true);
  await expect.poll(() => lineEnd(p, AREA)).toBeGreaterThan(20);
  await p.tap(`${DOCK} [data-rt-command=bold]`);
  expect(await p.$eval(AREA, (t) => (t as HTMLTextAreaElement).value.split('\n')[0])).toBe('- **line** 0');
  expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  await p.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(() => p.isVisible('#post .tools')).toBe(false);
  expect(await dock()).toBe('');
  await check();
});

test('phone: <rt-editor> has its buttons above the keyboard while one writes', async ({ expect }) => {
  const { page: p, check } = await open('index.html', true);
  const ROW = '.tools:popover-open';
  await withKeyboard(p);
  expect(await p.isVisible('.tools')).toBe(false);
  await p.tap('textarea');
  await p.waitForSelector(ROW);
  // the keyboard comes
  await p.evaluate(() => { Object.assign(window.visualViewport!, { height: innerHeight - 200 }); window.visualViewport!.dispatchEvent(new Event('resize')); });
  const row = () => p.$eval(ROW, (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  await expect.poll(async () => (await row()).bottom).toBe(260);
  const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  await p.fill('textarea', long);
  await p.keyboard.type('!');
  await expect.poll(async () => await lineEnd(p, 'textarea') <= (await row()).top).toBe(true);
  await p.tap(`${ROW} [data-rt-command=bulletList]`);
  expect(await value(p)).toBe(long.replace('line 39', '- line 39!'));
  await p.$eval('textarea', (t) => (t as HTMLTextAreaElement).setSelectionRange(0, 0));
  await expect.poll(() => lineEnd(p, 'textarea')).toBeGreaterThan(20);
  // nothing to write in the preview
  await p.$eval('.tabs button:last-child', (b) => (b as HTMLElement).click());
  await expect.poll(() => p.evaluate(() => document.documentElement.style.getPropertyValue('--rt-dock'))).toBe('');
  expect(await p.isVisible('.tools')).toBe(false);
  await check();
});

test('visual: what is copied is markdown where there are no formats, but a part of one line is its text', async () => {
  const { page: p, check } = await open('visual.html');
  await p.waitForSelector(`${TEXT} h1`);
  const copy = () => p.$eval(TEXT, (el) => {
    const d = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true }));
    return { text: d.getData('text/plain'), html: d.getData('text/html') };
  });
  const over = (from: string, to: string) => p.$eval(TEXT, (el, [from, to]) => {
    const find = (w: string): [globalThis.Node, number] => { const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { const i = n.textContent!.indexOf(w); if (i >= 0) return [n, i]; } throw new Error(w); };
    (el as HTMLElement).focus();
    const [a, i] = find(from!), [b, k] = find(to!);
    document.getSelection()!.setBaseAndExtent(a, i, b, k + to!.length);
  }, [from, to]).then(() => p.waitForTimeout(30));
  const before = await draft(p);
  await p.focus(TEXT);
  await p.keyboard.press(`${MOD}+a`);
  const all = await copy();
  expect(all.text).toBe(POST.trimEnd()); // as it was written
  expect(all.html).toContain('<h1');
  await over('short', '.');
  expect((await copy()).text).toBe('short history of fish and chips.');
  await over('ory of', 'Lon');
  expect((await copy()).text).toBe('ory of [fish](https://example.com/fish)\nand **chips**.\n\n* Lon');
  await over('London', 'Lancashire');
  const list = await copy();
  expect(list.text).toBe('* London\n* Lancashire');
  expect(await draft(p)).toBe(before);
  // without its formats: the words, not the signs
  await clear(p);
  await p.$eval(TEXT, (el, text) => { const d = new DataTransfer(); d.setData('text/plain', text); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', keyCode: 86, shiftKey: true, ctrlKey: true, bubbles: true })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, list.text);
  expect((await draft(p))!.trim()).toBe('London\n\nLancashire');
  await check();
});

const UNDO = `${MOD}+z`, REDO = `${MOD}+Shift+z`;
test('visual: an undo takes back what was written in the markdown, to the character, and goes on before it', async () => {
  const { page: p, check } = await open('visual.html');
  const AREA = '#post textarea';
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'Lancashire');
  await p.keyboard.type('!');
  const first = POST.replace('Lancashire', 'Lancashire!');
  await p.click('#post .switch');
  await p.waitForSelector(AREA);
  // what would be written in another way comes back as it was
  const second = first.replace('__chips__', 'peas').replace('|---|---|', '|:--|---|').replace('# Fish', 'Intro\n\n\n# Fish').trimEnd();
  await p.fill(AREA, second);
  await p.click('#post .switch');
  await p.waitForSelector(`${TEXT} h1`);
  expect(await draft(p)).toBe(second);
  await p.waitForFunction((s) => document.querySelector(s) === document.activeElement, TEXT);
  await put(p, 'Lancashire!');
  await p.keyboard.type('?');
  const third = second.replace('Lancashire!', 'Lancashire!?');
  expect(await draft(p)).toBe(third);
  for (const text of [second, first, POST]) { await p.keyboard.press(UNDO); expect(await draft(p)).toBe(text); }
  for (const text of [first, second, third]) { await p.keyboard.press(REDO); expect(await draft(p)).toBe(text); }
  await check();
});

test('visual: an undo in the markdown goes on to what was done in the text', async () => {
  const { page: p, check } = await open('visual.html');
  const AREA = '#post textarea';
  await p.waitForSelector(`${TEXT} h1`);
  await put(p, 'Lancashire');
  await p.keyboard.type('!');
  const first = POST.replace('Lancashire', 'Lancashire!');
  await p.click('#post .switch');
  await p.waitForSelector(AREA);
  await p.waitForFunction((s) => document.querySelector(s) === document.activeElement, AREA);
  await p.$eval(AREA, (t) => (t as HTMLTextAreaElement).setSelectionRange(0, 0));
  await p.keyboard.type('x');
  expect(await draft(p)).toBe('x' + first);
  await p.keyboard.press(UNDO);
  expect(await draft(p)).toBe(first);
  await p.keyboard.press(REDO);
  expect(await draft(p)).toBe('x' + first);
  await p.keyboard.press(UNDO);
  await p.keyboard.press(UNDO);
  expect(await draft(p)).toBe(POST);
  expect(await value(p, AREA)).toBe(POST);
  await p.keyboard.press(REDO);
  expect(await draft(p)).toBe(first);
  // by the button too
  await p.click('#post [data-rt-command=undo]');
  expect(await draft(p)).toBe(POST);
  expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  await p.click('#post .switch');
  await p.waitForSelector(`${TEXT} h1`);
  expect(await draft(p)).toBe(POST);
  await check();
});

test('visual: what somebody else wrote while one was in the markdown is not undone', async () => {
  const { page: p, check } = await open('visual.html');
  const AREA = '#post textarea', theirs = POST.replace('A *short*', 'Here is a *short*');
  await p.waitForSelector(`${TEXT} h1`);
  await p.click('#post .switch');
  await p.waitForSelector(AREA);
  await p.fill(AREA, POST.replace('Lancashire', 'Lancashire!'));
  await press(p, '#other');
  await p.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('#post textarea')!.value.includes('Here is'));
  await p.$eval(AREA, (t) => { const e = t as HTMLTextAreaElement; e.focus(); const at = e.value.indexOf('London') + 6; e.setSelectionRange(at, at); });
  await p.keyboard.type('?');
  const both = theirs.replace('Lancashire', 'Lancashire!').replace('London', 'London?');
  expect(await draft(p)).toBe(both);
  await p.click('#post .switch');
  await p.waitForFunction((s) => document.querySelector(s) === document.activeElement, TEXT);
  expect(await draft(p)).toBe(both);
  await p.keyboard.press(UNDO);
  expect(await draft(p)).toBe(theirs);
  await p.keyboard.press(UNDO); // nothing more
  expect(await draft(p)).toBe(theirs);
  await p.keyboard.press(REDO);
  expect(await draft(p)).toBe(both);
  await check();
});

test('phone: from one editor to the next the page knows of the buttons', async ({ expect }) => {
  const { page: p, check } = await open('visual.html', true);
  const dock = () => p.evaluate(() => document.documentElement.style.getPropertyValue('--rt-dock'));
  const focus = (sel: string) => p.$eval(sel, (e) => (e as HTMLElement).focus());
  await focus(TEXT);
  await p.waitForSelector(DOCK);
  const height = await dock();
  expect(height).toMatch(/^\d+px$/);
  await focus('#levels .ProseMirror');
  await p.waitForTimeout(300); // the first one's go a moment later
  expect(await dock()).toBe(height);
  // there and back before they went
  await focus(TEXT);
  await focus('#levels .ProseMirror');
  await focus(TEXT);
  await p.waitForTimeout(300);
  expect(await dock()).toBe(height);
  await p.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(dock).toBe('');
  await check();
});

test('phone: on its side the fields of a link, and a menu, are as high as what the keyboard leaves', async () => {
  const { page: p, check } = await open('visual.html', true);
  await p.setViewportSize({ width: 740, height: 340 });
  // a keyboard that lies over the page, as on an iPhone
  await p.evaluate(() => {
    const seen = Object.assign(new EventTarget(), { height: 150, width: 740, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: seen });
  });
  await put(p, 'fish');
  await p.tap('#post .card:popover-open [data-rt-card=edit]');
  await p.waitForSelector('#post .link:popover-open');
  const inSight = (sel: string) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 150; });
  // (the field has the cursor a frame later, and Escape is for it)
  await p.waitForSelector('#post .link input:focus');
  for (const sel of ['.link', '[data-rt-link=address]', '[data-rt-link=text]', '[data-rt-link=set]']) expect(await inSight(`#post ${sel}`), sel).toBe(true);
  await p.keyboard.press('Escape');
  await put(p, 'Mossley');
  await p.tap(`${DOCK} [data-rt-menu=column]`);
  await p.waitForSelector('#post .pop:popover-open');
  expect(await inSight('#post .pop')).toBe(true);
  await check();
});

test('phone: a box is ticked with a finger beside it, and no keyboard comes', async () => {
  const { page: p, check } = await open('visual.html', true);
  await p.locator('#visual .box').scrollIntoViewIfNeeded();
  const box = (await p.locator('#visual .box').boundingBox())!;
  await p.touchscreen.tap(box.x - 8, box.y + box.height / 2);
  expect(await p.isChecked('#visual .box')).toBe(true);
  // (WebKit may leave the focus on the box, which has no keyboard)
  expect(await p.evaluate(() => document.activeElement?.closest('.ProseMirror') === document.activeElement && document.activeElement?.className)).toBe(false);
  await check();
});

test('a page with <rt-editor> alone does not load the visual editor', async () => {
  const scripts = async (path: string) => {
    const p = await browser.newPage();
    const got: Promise<string>[] = [];
    p.on('response', (r) => { if (r.url().endsWith('.js')) got.push(r.text()); });
    await p.goto(base + path);
    await p.waitForLoadState('networkidle');
    const all = (await Promise.all(got)).join('');
    await p.close();
    return all;
  };
  const [editor, visual] = [await scripts(''), await scripts('visual.html')];
  expect(visual).toContain('ProseMirror');
  expect(editor).not.toContain('ProseMirror');
  expect(editor.length).toBeLessThan(visual.length / 2);
});
