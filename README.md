# @tiavision/sinter-richtext

Two markdown editors for [sinter](https://github.com/tiaforge/sinter):

- **`<rt-visual>`** shows the finished text, for writers who should not have to know markdown. Bold is bold, a
  heading is large, a picture is there. A button switches to the markdown, under the same toolbar.
- **`<rt-editor>`** is the markdown in a `<textarea>`, with a toolbar, keys and a preview, for writers who know it.

The value of both is markdown, and what nobody touched is saved as it was written, to the character. The preview is
drawn by [sinter-markdown](https://github.com/tiaforge/sinter/tree/main/packages/sinter-markdown)'s `<md-doc>` with
the app's own fills, so it shows what the page will.

```html
<main data-sn-state="{ draft: '' }">
  <rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text' }">
    <md-doc slot="preview" data-sn-with="{ doc: md.parse(draft) }"></md-doc>
  </rt-visual>
</main>
```

## Using it

```sh
npm install @tiavision/sinter-richtext @tiaforge-ui/sinter-markdown
```

```js
// vite.config.js: both packages are component libraries
sinter({ libraries: ['@tiaforge-ui/sinter-markdown', '@tiavision/sinter-richtext'] })
```

```ts
// src/sinter.helpers.ts: md.parse for the preview
export * as md from '@tiaforge-ui/sinter-markdown';
```

The editors need no helpers of their own. For `<rt-editor>` alone `sinter-markdown` is an optional peer: the preview is
a slot, so any display can fill it. `<rt-visual>` reads the text with sinter-markdown's parser, so it needs that
package. Both need sinter 0.26.0 or later.

A page that uses only `<rt-editor>` needs nothing of the visual one. But in an app where several pages use `<rt-visual>`,
sinter's build puts it in the `vendor` chunk that every page loads. A chunk of its own keeps it from the others:

```js
// vite.config.js, in `plugins` after sinter()
{
  name: 'editor-chunk',
  config: () => ({ build: { rollupOptions: { output: { codeSplitting: { groups: [{
    name: 'editor', priority: 5, includeDependenciesRecursively: false,
    test: /[\\/]node_modules[\\/](?:prosemirror-|orderedmap|w3c-keyname|rope-sequence|@tiaforge-ui[\\/]sinter-markdown|@tiavision[\\/]sinter-richtext[\\/]sinter[\\/](?:components|visual))/,
  }] } } } } }),
}
```

## `<rt-visual>`

| | |
| --- | --- |
| `value` / `change` | The markdown, bound with `data-sn-model`. A value set by the page changes only what differs in it, so the cursor stays at its words ([below](#several-writers)). |
| `label` | The accessible name of the text. Required. |
| `mode` / `mode` | `'visual'` (the default) or `'markdown'`: what it starts with. The event of the same name says what the writer switched to, for an app that remembers it. |
| `fixed` | No button for the markdown. |
| `allow` | The formats a text may have, of `heading`, `bold`, `italic`, `strikethrough`, `code`, `link`, `bulletList`, `orderedList`, `taskList`, `quote`, `codeBlock`, `divider`, `image`, `table` (the type `RtFormat`). Buttons, keys and pastes know no others. All of them without it. |
| `levels` | The headings a writer can make, such as `[2, 3]`: the ones offered, and what `# ` and a paste become. A text that has others keeps them. Without it 1 to 4 are offered. |
| `links` | Places a link can lead to (`{ value, label }[]`, the type `RtLink`), offered beside an address of one's own. |
| `languages` | The languages a block of code can have (`{ value, label, also }[]`, the type `RtLanguage`; [below](#the-language-of-code)). |
| `sizes` | How wide a picture can be shown (`{ label, width }[]`, the type `RtSize`; [below](#links-and-pictures)). |
| `complete` | Links lead to complete addresses only (`https:`, `mailto:`, `tel:`; `example.com` becomes `https://example.com`) or to one of `links`. |
| `lead` | What the card at a link says of its address ([below](#links-and-pictures)). |
| `files` / `files` | The files the app takes, and the ones that came in ([below](#files)). |
| `entries` / `entry` | The app's own things to put in, `{ id, label }[]` (the type `RtEntry`), and the id of the one chosen ([below](#putting-something-in)). |
| `layout`, `rows` | `<rt-editor>`'s, for the markdown. |
| `placeholder`, `required`, `disabled`, `maxlength`, `describedby`, `invalid` | As `<rt-editor>`'s. `maxlength` counts the markdown; past it a message says by how much, and nothing is cut. |
| `marks` / `mark` | Passages the app marks (`RtMark[]`), and the id of one that was clicked ([below](#marked-passages-and-comments)). |
| `comments` / `comment` | A button for a comment on what is selected, and where that is ([below](#marked-passages-and-comments)). |
| `text` | The words, for another language ([below](#another-language)). |
| slot `preview` | `<rt-editor>`'s, for the markdown. |
| slot `toolbar` | Replaces the buttons, over the text and over its markdown. An element with `data-rt-command="…"` runs that command and gets `aria-pressed`. A `<select data-rt-command="style">` with the values `p`, `1` to `6` and `code` says what the line is, and changes it. A button (or a group of them) with `data-rt-touch` is there on a touch screen only, with `data-rt-touch="list"` only in a list, with `"text"` only outside of lists and tables; write it `hidden`. |

The commands are `bold`, `italic`, `strikethrough`, `code`, `link`, `bulletList`, `orderedList`, `taskList`, `quote`,
`codeBlock`, `divider`, `table`, `file` (with `files`), `insert` (the menu of what can be put in), `style`, and the steps `undo`,
`redo`, `indent` and `outdent` (an item of a list), `moveUp` and `moveDown` (the items, the lines or the table's row one is in). A
step that cannot be done now has `aria-disabled`.

| Key | |
| --- | --- |
| Ctrl/⌘+B, I, E, K | Bold, italic, code, a link |
| Ctrl/⌘+Shift+X, 7, 8, 9 | Strikethrough, a numbered list, a bulleted one, a task list |
| Ctrl/⌘+Alt+1 to 6, and 0 | A heading of that level, and text again (also Ctrl+Shift, but on a Mac) |
| Ctrl/⌘+Alt+M | With `comments`: a comment on what is selected |
| Ctrl/⌘+Z, Shift+Z or Y | Undo, redo, also of what was done in the other view: all that was written in the markdown is one step in the text |
| Alt+↑, ↓ | Move the line or the item |
| Enter, Tab, Shift+Tab | In a list: the next item, further in, further out; Tab does not leave a list or a table |
| Escape, then Tab | Out of the editor from anywhere |
| Alt+F10 | To the toolbar, which is one stop of Tab: ← and → go through its buttons, Escape goes back to the text |

Typing `# `, `- `, `1. `, `[ ] `, `> ` or three backticks at the start of a line makes what it says, and so does the last sign of
`**bold**`, `*italic*`, `_italic_`, `~~struck~~` or `` `code` ``. Backspace right after it gives back
what was typed ("24. " stays a date).
An address becomes a link after a space, with Enter, or when it is pasted on its own; pasted over selected words, it links them. The right
arrow at the end of a line leaves inline code.

Pasted text that clearly is markdown, such as an answer copied from a chat, comes in as what it says, as far as `allow` goes; HTML beside
it is preferred when it says how the text looks. With Ctrl/⌘+Shift+V any text comes in as it is.

What is copied keeps its formats where the other side takes them, and is markdown where it takes text alone, such as a chat or a
code editor. A part of one line is its words, and cells are those of a spreadsheet.

Its look follows the page's font and colors. `--rt-link`, set on the page or around the editor, is the color of links in the
text (the browser's without it). The library's styles are in the layer `sinter-lib`: with a stylesheet that styles bare
elements in a layer of its own (temper), put that layer first (`@layer tm, sinter-lib;` before any other CSS).
On a page with temper, the small gaps in both editors are its `--tm-space-xs` and `--tm-space-sm`.

### Putting something in

The button "+" (`data-rt-command="insert"`) opens a menu of what is put into a text: a file (with `files`), a table, a quote, code and a
divider, as far as `allow` goes. On a computer, `/` typed at the start of a line or after a space opens it where one writes, with the headings and lists
too; what is typed next narrows it, ↑, ↓ and Enter choose, and Escape leaves the `/` as it is.

An app adds its own with `entries`, which come first, and learns with the event `entry` which one was chosen. It then asks for what it needs,
and puts it in at the cursor with [`insertMarkdown`](#inserting-from-outside):

```html
<rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text', entries: [{ id: 'page', label: 'Link to a page…' }] }"
           data-sn-on-entry="openDialog('pages')"></rt-visual>
```

In code there is nothing of the app's to put in, as markdown would be code there. An entry with the id `file`, `table`, `quote`, `codeBlock` or `divider` stands in the place of the editor's own.

### The language of code

With `languages` a block of code has a list of them over it, to choose its language from, which is the word after the three backticks:

```html
<rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text', languages: [{ value: 'javascript', label: 'JavaScript', also: ['js'] }, { value: 'sql', label: 'SQL' }] }"></rt-visual>
```

`also` are other words for the same language: a block that has one keeps it as written. A language that is not in the list stays and is
shown by its word. Typing ` ```js ` and Enter gives the block its language too, and code pasted from a page keeps the one it had there. The
editor does not color code; the preview and the page do. Without `languages` there is no list, and a block keeps what its markdown says.

### Links and pictures

With the cursor in a link, a card at it says where it leads, with buttons to open, edit and remove it. The fields for a link have
its text beside its address. At a picture that is selected the card shows its description (the `alt`), and it can be
described, replaced (with `files`) and removed. The card goes away while one types, and with Escape; Tab leads into it.

With `sizes` the card also offers how wide the picture is shown, such as
`[{ label: 'Small', width: 200 }, { label: 'Large', width: 600 }, { label: 'Original' }]`. The width stands after the description, as
Obsidian writes it, in pixels: `![A boat|300](/boat.png)`. The editor shows a picture that has one in that width without `sizes`,
too. In your pages, take the `|300` out of the description and give it to the picture as its `width`.

An app that keeps addresses of its own in the text says where they lead with `lead`, a function of the address that gives an
`RtLead`, or `null` for one that speaks for itself:

```ts
import type { RtLead } from '@tiavision/sinter-richtext';
export const lead = (pages: Page[]) => (href: string): RtLead | null => {
  const page = pages.find((p) => href === `entry:${p.id}`);
  return page ? { name: page.title, href: `/pages/${page.path}` } : null;
};
```

`name` stands in the card instead of the address, and `href` is what "Open" opens, in a new tab. Without a `href` there is no
"Open", nor for an address that no browser opens.

### On a phone

With a finger (`pointer: coarse`) the toolbar is there while one writes: one row above the keyboard, which scrolls sideways. It
begins with what is for the place one is in: the steps of a list, or a table's menus. Then come "+", the lists, the link, bold and italic, and
what is needed less after them; an edge that fades says that there is more. Buttons of the app's own (`toolbar`) keep their order. The link's fields come in its place.
The text is as high as it is long, without a box of its own to scroll. Over the markdown, and in `<rt-editor>` on its own, the
buttons are there too; only with `layout: 'split'` the source keeps a box of its own, so that the preview stays near.

The line one writes in is kept clear of the toolbar and the keyboard, and on a computer of a toolbar the app made
`position: sticky`. For bars of its own the app says so as for any page, with `scroll-padding` on the box that scrolls (or on
`html`). `--rt-dock` on the document is the height of the row above the keyboard while it is there, for an app that has
something else at the bottom of the screen: `padding-bottom: var(--rt-dock, 0px)`. The row is in the top layer, so it is
over a dialog too. The card at a link or a picture is a second row on it, and counts in `--rt-dock`.

With `interactive-widget=resizes-content` in the viewport's `meta`, Chrome on Android makes the page smaller for its keyboard.
Without it, and in Safari, the keyboard lies over the page, and the editor asks `visualViewport` where it begins.

The row is a popover inside the editor: a `toggle` handler around the editor that sinter delegates (such as one on a
`<dialog>`) sees its events too, so it looks at `$event.target`.

### Tables

A table is put in from the menu, which asks for its size (on a phone it makes one of three by three), and the cells are typed into. Tab goes to
the next cell, in a new row after the last, and Enter starts a new line in the cell, which is a `<br>` in the markdown. The
handles over the columns and beside the rows open menus to add, move, align and delete them; the buttons at the edges add
one more. Where there is little room, or a finger, the menus are opened from the toolbar, which has buttons to the next cell and the
one before, too. (`data-rt-command="table"` is a button for one in a toolbar of one's own.)

- A table is what markdown says of one: its first row is the heading, each cell is one text with its formats, links and
  pictures, and a column is aligned as a whole. It stands on its own in the text, not in a list or a quote.
- Cells pasted from a spreadsheet fill the ones from the cursor on, and the table grows as needed; outside a table they make
  a new one. A merged cell is split, its text in the first of its cells, and a message says so.
- While somebody else's cursor (`cursors`) is in a column or a row, that cannot be moved or deleted, and its menu says who
  is there.
- Two who change the columns of one table at the same moment can leave a table whose rows no longer fit together, which is
  none in markdown. It is shown with all of its text in cells, and written so a moment later.

`--rt-accent` and `--rt-on-accent` are the color of the cell one writes in and its handles, and of what is on it;
`--rt-surface` is the background of the menus.

### What is saved

- Each block of the text (a paragraph, a list, a table) keeps the markdown it came from. Only an edited one is written
  anew, in the markers it had; every other stays as it is, with the blank lines between them. Opening a text and
  leaving it changes nothing.
- A block is shown as it looks only when writing it and reading it back gives the same. One that would not come
  back (HTML, a table in a list, a link to a definition elsewhere in the text) is shown as its markdown in a box, and edited there.
- `[[Page]]`, `![[file]]` and a callout's `> [!NOTE]` are saved as they are typed, for apps that give them a meaning.
- YAML at the top of a file (`key: value` lines between two `---`) is shown as its markdown in a box, and saved as it is written there.
- Marks that overlap in a way markdown cannot say lose one of them, never a letter.

### Inserting from outside

A picker of the app's own (a page to link to, a file) puts markdown in at the cursor, in either editor:

```ts
import { insertMarkdown } from '@tiavision/sinter-richtext';
insertMarkdown(field, '![A boat](/media/boat.jpg)', { block: true }); // field: the editor, or an element around it
```

It returns `false` when there is no editor in `field`.

### Files

With `files`, an `<input type="file">`'s `accept` such as `'image/*,application/pdf'`, either editor takes files that are pasted
or dropped, and has a way to choose some (in `<rt-visual>`'s menu, a button in `<rt-editor>`). The editor uploads nothing itself: the event `files` hands them to the app
(`{ files: { id, file }[] }`, the type `RtFiles`), and `placeFile` says what stands in the text for each:

```ts
import { placeFile, type RtFiles } from '@tiavision/sinter-richtext';
export async function put(field: Element, { files }: RtFiles) {
  for (const { id, file } of files) {
    try {
      const { url } = await upload(file);
      placeFile(field, id, `![](${url})`, { block: true }); // field: the editor, or an element around it
    } catch (e) {
      placeFile(field, id, null); // its place goes
      throw e;
    }
  }
}
```

Every id needs its `placeFile`. Until then `<rt-visual>` shows the file's name where it will stand, which is not in the
markdown, and the place moves along with the text around it, whoever writes there; `<rt-editor>` puts it in at the cursor.
A file `files` does not name is refused with a message. Without `files`, pastes and drops of files are left to the app's
own handlers around the editor, and when none of them calls `preventDefault()` the message says that the file cannot be put in here.
Cells of a spreadsheet, which come with a picture of themselves, are pasted as cells.

### Several writers

When somebody else changes the text while it is open, the page sets the new value, and either editor takes it in around
the writer: the cursor and the selection stay at their words, also in a paragraph the other person edits,
and in front of what is put in right at the cursor, so that two who write at one place do not mix their letters. In
`<rt-visual>` an empty line or a space at the end of one that the writer has just made stays, though markdown has
neither, and an undo takes back only the writer's own edits. (In a textarea the browser forgets what can be undone when
its text is set.) A word being composed, with an IME or on a phone, is finished first; what the other person wrote is
in the `change` events meanwhile.

`mergeText` puts two edits of one text together, for a page that has unsaved edits when somebody else saves:

```ts
import { mergeText } from '@tiavision/sinter-richtext';
mergeText('one two', 'one 2', 'one two three'); // { text: 'one 2 three', conflict: false }
```

The arguments are the text both began with, this writer's and the other's. `conflict` is `true` when both changed the
same words: the text then has the two, the other's first, for a person to look at. `textChanges(a, b)` gives the
changes that make `b` of `a`, and `movePosition` where a position is after them.

Both editors show where the others are. The event `cursor` says where the writer is, as places in the markdown
(`{ from, to }`, `to` being the cursor; `null` when they leave), and `cursors` takes those of the others, each with an
`id`, a `name` and a `color`:

```html
<rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text', cursors: others }"
           data-sn-on-cursor="app.tell($event.detail)"></rt-visual>
```

A cursor is a line in its color; the name shows for a few seconds after a move, and when pointed at. How the places
get to the others is the app's part. They count in the text of that moment, so an app whose texts change meanwhile sends
them relative to the letters around them (Yjs has relative positions for this).

### Marked passages and comments

Both editors can mark passages, such as those somebody has commented on. `marks` has their places in the markdown, as
`cursors` has those of people, and the event `mark` says which one was clicked (the shortest, where several overlap):

```html
<rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text', comments: true, marks: [{ id: 'a', from: 10, to: 24, on: open === 'a' }] }"
           data-sn-on-mark="open = $event.detail" data-sn-on-comment="app.ask($event.detail)"></rt-visual>
```

The one with `on` stands out. With `comments` there is a button, and Ctrl/⌘+Alt+M, that asks for a comment on what is
selected: the event `comment` says where that is (`{ from, to }`). The editor keeps no comments and changes nothing in the text. While
one writes, a mark stays at its words; the app moves the places along in the text it keeps, with `textChanges` and
`movePosition`. `--rt-mark`, set on the page or around the editor, is their color.

### Another language

The names of the buttons, the link's fields and every other word of the editors are English. `text` replaces them, in
both editors (`<rt-visual>` hands them on to the markdown's). It takes any part of the type `RtText`, which lists them all;
what it leaves out stays English:

```ts
// src/words.ts, exported from src/sinter.helpers.ts: export * as words from './words';
import type { RtText } from '@tiavision/sinter-richtext';
const GERMAN: Partial<RtText> = {
  bold: 'Fett', link: 'Verweis', ctrl: 'Strg', shift: 'Umschalt', // names and tooltips: "Fett (Strg+B)"
  address: 'Adresse', setLink: 'Verweis setzen',
  headingOf: (level) => `Überschrift ${level}`,
};
export const editor = (locale: string): Partial<RtText> => (locale === 'de' ? GERMAN : {});
```

```html
<rt-visual data-sn-model="draft" data-sn-with="{ label: 'Text', text: words.editor($locale) }"></rt-visual>
```

Export a function, as here, or write the words in the page. With an exported constant (`text: words.GERMAN`) sinter up to 0.26
draws the English ones.

## `<rt-editor>`

```html
<rt-editor data-sn-model="draft" data-sn-with="{ label: 'Comment' }">
  <md-doc slot="preview" data-sn-with="{ doc: md.parse(draft) }"></md-doc>
</rt-editor>
```

### Props, events, slots

| | |
| --- | --- |
| `value` / `change` | The source. `data-sn-model="draft"` binds it, and every edit sends a `change`: typing, a button, a key, an undo. When the page sets the state (to clear it after sending, say), the textarea follows, the cursor at the words it was in. |
| `label` | The accessible name of the textarea and the tabs. Required: the editor has no visible label of its own. |
| `layout` | `'tabs'` (the default): Write and Preview in one place. `'split'`: side by side, stacked when narrow, the preview live. The source grows with its text from `rows` lines up to most of the window's height; the preview scrolls in its own pane and follows the source. |
| `placeholder`, `rows` (default 8), `required`, `disabled`, `maxlength` | The textarea's own attributes. |
| `describedby`, `invalid` | The textarea's `aria-describedby` (the ids of the page's help and error text, space-separated) and `aria-invalid`, for a form field whose help and errors the page draws itself. |
| `text` | The words, for another language ([below](#another-language)). |
| `files` / `files` | The files the app takes, and the ones that came in ([above](#files)). |
| slot `preview` | What Preview shows. It is rendered only while it is shown, so with tabs the markdown is parsed when Preview opens, not on every keystroke. |
| slot `toolbar` | Replaces the buttons. Any element in it with `data-rt-command="…"` runs that command (below), with the same focus handling and undo as the built-in buttons. |

The source is a plain field with no `name`: a sinter form posts state (`data-sn-body="{ body: draft }"`),
not field names.

### Commands and keys

| Command (`data-rt-command`) | Button | Key | What it does |
| --- | --- | --- | --- |
| `bold`, `italic`, `strikethrough` | yes | Ctrl/⌘+B, I, Shift+X | Toggles `**`, `_`, `~~` around the selection, without the spaces at its ends. With no selection it wraps the word under the cursor, or inserts an empty pair. Over several lines, each line is wrapped after its list marker or quote. |
| `code` | yes | Ctrl/⌘+E | Inline `` ` `` on one line of text. A fenced block over several lines or on a blank line, its fence longer than any backticks inside. |
| `link` | yes | Ctrl/⌘+K | `[selection](url)` with `url` selected to type over. A selected URL becomes the destination, with `text` selected. |
| `heading` (`h1` to `h6`) | yes | Ctrl/⌘+Alt+1 to 6 | Toggles `## ` (or that level) on the lines. |
| `paragraph` | | Ctrl/⌘+Alt+0 | Takes the headings off the lines. |
| `quote` | yes | | Toggles `> ` on the lines. |
| `bulletList`, `orderedList`, `taskList` | yes | Ctrl/⌘+Shift+8, 7, 9 | Toggles `- `, `1. ` (numbered per indentation), `- [ ] ` on the lines. A list of another kind is converted. |
| `codeBlock` | | | Fences the lines, or unfences them. |
| `moveUp`, `moveDown` | | Alt+↑, ↓ | Moves the lines. |
| `divider` | | | A line across the text, in a paragraph of its own. |
| `indent`, `outdent` | on a touch screen | Tab, Shift+Tab | As the keys (below). |
| | | Enter | In a list item, starts the next one: the next number, or an unchecked box for a task. In an empty item, ends the list. In a quote, continues it; on an empty quoted line, ends it. |
| | | Tab, Shift+Tab | On list items: nests the item under the one before it, or moves it back out. Anywhere else Tab moves the focus as in any field. |
| | | Alt+F10 | To the toolbar, one stop of Tab with the arrows inside. |
| | | Paste | A URL pasted over selected text links that text. |

Each command reaches the textarea as one edit through the browser's own `insertText`, so a single
Ctrl/⌘+Z undoes it, and the undo history mixes typing and commands correctly. The keys leave IME
composition alone. The commands are pure functions of `{ text, start, end }`, exported from the package
for an app's own scripts:

```ts
import { bold, type TextState } from '@tiavision/sinter-richtext';
bold({ text: 'a b c', start: 2, end: 3 }); // { text: 'a **b** c', start: 4, end: 5 }
```

### A comment form

```html
<form data-sn-state="{ body: '' }" data-sn-post="/api/comments" data-sn-body="{ body }" data-sn-then="body = ''">
  <rt-editor data-sn-model="body" data-sn-with="{ label: 'Comment', required: true, rows: 4 }">
    <span slot="toolbar">
      <button type="button" data-rt-command="bold" aria-label="Bold">B</button>
      <button type="button" data-rt-command="link" aria-label="Link">Link</button>
    </span>
    <md-doc slot="preview" data-sn-with="{ doc: md.parse(body, { headings: 'strong', images: 'link', html: 'text' }) }">
      <a slot="link" rel="nofollow ugc" data-sn-attr="{ href: $slot.node.url }"><slot></slot></a>
    </md-doc>
  </rt-editor>
  <button>Send</button>
</form>
```

The preview uses the same `md.parse` options and fills as the page that shows the comments, so the
preview and the published comment match.

## Which one

`<rt-editor>` is small and exact: the value is the text that was typed, and the browser handles the cursor, IME,
spellcheck, undo and accessibility as for any textarea. It suits comments, and people who write markdown.

`<rt-visual>` suits everyone else. It is built on [ProseMirror](https://prosemirror.net) and costs a page about
85 KB (gzip) more. Such an editor usually rewrites a whole text on the way back to markdown; this one keeps
the source of every block it did not change (above).

## The package

```
sinter/
  components/
    rt-editor.html/.ts   the textarea: markup, contract (props, events, slots), styles; keys, toolbar and pastes as commands
    rt-visual.html/.ts   the visual editor: its toolbar, menus and link panel, around a ProseMirror view
    rt-icon.html         the toolbar's icons (Lucide's)
  commands.ts            the commands on the markdown source: pure functions of the text and selection
  insert.ts              insertMarkdown, for either editor
  dock.ts                the row of buttons above a phone's keyboard, for either editor
  caret.ts, reveal.ts    the line one writes in, kept in sight
  roving.ts              a toolbar as one stop of the Tab key
  files.ts               files pasted, dropped and chosen, and placeFile, for either editor
  text.ts                two texts compared, and two edits of one merged: pure functions
  visual/
    schema.ts            what a text can hold, by the formats allowed
    document.ts          a markdown text as a document and back, each block with its source
    patch.ts             a document made into another by the smallest steps
    read.ts, write.ts    a block from markdown, and to markdown
    commands.ts          the buttons, keys and typing rules
    address.ts           the addresses a link takes
    paste.ts             pasted text that is markdown
    waiting.ts           the places of files on their way
    marks.ts             passages the app marks
  index.ts               the entry: the commands, insertMarkdown and placeFile
  sinter.types.ts        the components' types
fixtures/                pages using the editors: tabs, split, a form with its own toolbar, the visual editor
test/
  commands.test.ts       every command, on text written with its selection («»)
  visual.test.ts         reading, writing and saving, also with random texts and random edits
  shared.test.ts         a text somebody else changes while it is open, and merging, also at random
  check.test.ts          `sinter check` over the fixture pages: no error, no warning
  browser.test.ts        the fixtures built as an app, in Chromium under a strict CSP and Trusted Types; in CI also in WebKit
```

## Developing

```sh
npm ci
npx sinter check     # the fixture pages; also writes sinter/sinter.components.d.ts
npm run typecheck
npx playwright install chromium   # once, for the browser tests
npm test
BROWSER=webkit npx vitest run test/browser.test.ts   # Safari's engine (npx playwright install webkit)
```

`rolldown` is pinned to the version sinter's Vite uses, so that the two copies of Vite's types match
(`plugins: [sinter()]` in the browser test). To try an unreleased sinter, `npm install ../sinter` (a checkout
beside this folder, built) and put the version back before committing.

## Releasing

From GitHub: Actions → Release → Run workflow on `main`, with a version such as `0.2.0` (`0.2.0-rc.1` is a
pre-release, published under npm's `next` tag). The workflow (`.github/workflows/release.yml`) runs CI, commits
"Release v<version>" on `main` with the version in `package.json` and its lockfile, tags it, publishes to npm (with a
provenance statement only while the repository is public: npm makes none for a private one) and makes the GitHub
release. Pull `main` afterwards. When the publish fails after the tag was pushed
(npm refused it), run it again with the same version: it publishes the tagged commit.

It publishes through npm's trusted publishing (OIDC, no token stored in GitHub), which npm lets a package set up only
once the package exists. So the first version (`0.1.0`, already in `package.json`) is published by hand, once, by an
npm account that may publish to the `@tiavision` scope (the npm user tiavision, which publishes sinter-alloy):

```sh
git checkout main && git pull && npm ci && npx sinter check && npm test
npm login
npm publish --access public
git tag v0.1.0 && git push origin v0.1.0
```

then on npmjs.com, the package's Settings → Trusted publishing → GitHub Actions: organization `tiavision`, repository
`sinter-richtext`, workflow `release.yml`, environment `release`, and `npm publish` allowed (npm allows only staged
publishing by default). npm drops this setting when nothing was published with it within 2 days, so make it just before
the second version. Every later version goes through the workflow.

## License

MIT
