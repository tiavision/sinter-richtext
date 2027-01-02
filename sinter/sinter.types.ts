// The types the library's components name.
export type { RtFormat } from './visual/schema.js';
export type { RtFile, RtFiles } from './files.js';

/** A place a link can lead to, picked from a list: the address that is saved, and what the list says. */
export interface RtLink {
  value: string;
  label: string;
}

/** Where a link leads, for the card that is shown at one: what the app says of an address of its own. */
export interface RtLead {
  /** the place, in words, instead of the address */
  name?: string;
  /** the address to open; without one it cannot be opened from the editor */
  href?: string | null;
}

/** What an app adds to the menu that puts something in: what the event `entry` says when it is chosen, and its name there. */
export interface RtEntry {
  id: string;
  label: string;
}

/** A language of code: what stands after the ``` of its block, other words for it (`js` for `javascript`), and its name. */
export interface RtLanguage {
  value: string;
  label: string;
  also?: string[];
}

/** A size a picture can be shown in: its name, and how wide that is in pixels; without a width the picture's own. */
export interface RtSize {
  label: string;
  width?: number | null;
}

/** A place in the markdown: the letters before it. `from` is where a selection began, `to` where the cursor is. */
export interface RtPlace { from: number; to: number }

/** Someone else who writes in the text, to be shown there. */
export interface RtCursor extends RtPlace {
  /** tells them from the others */
  id: string;
  name: string;
  /** a CSS color, dark enough for white letters on it */
  color: string;
}

/** A passage the app marks, such as one somebody has commented on. */
export interface RtMark extends RtPlace {
  /** what the event `mark` says when it is clicked */
  id: string;
  /** the one that is open now: it stands out from the others */
  on?: boolean;
}

/** The words of both editors, for another language. Each has its English default, so a page gives the ones it needs. */
export interface RtText {
  /** <rt-editor>'s tabs: "Write", "Preview" */
  write: string;
  preview: string;
  /** the name of the preview beside the source: "Comment: preview" */
  previewOf: (label: string) => string;
  /** what the preview says without one: "Nothing to preview." */
  empty: string;
  /** the name of the buttons: "Formatting" in <rt-editor>, "Text: formatting" in <rt-visual> */
  formatting: string;
  formattingOf: (label: string) => string;
  /** the buttons' names and tooltips */
  heading: string;
  bold: string;
  italic: string;
  strikethrough: string;
  quote: string;
  code: string;
  link: string;
  bulletList: string;
  orderedList: string;
  taskList: string;
  divider: string;
  /** "Undo", "Redo"; in a list "Move in", "Move out"; an item or a line "Move up", "Move down" */
  undo: string;
  redo: string;
  indent: string;
  outdent: string;
  moveUp: string;
  moveDown: string;
  /** the button for a comment on what is selected (`comments`): "Comment" */
  comment: string;
  /** the keys in the tooltips: "Ctrl", "Shift" */
  ctrl: string;
  shift: string;
  /** the button "+", and the name of its menu, which a typed `/` opens too: "Insert" */
  insert: string;
  /** what a line is: the list's name, "Kind of text", and its choices: "Text", "Heading 2", "Code" */
  kind: string;
  paragraph: string;
  headingOf: (level: number) => string;
  codeBlock: string;
  /** the languages of a block of code (`languages`) */
  language: string;
  /** … none of them */
  noLanguage: string;
  /** the button to the markdown, and the heading of a block shown as its markdown: "Markdown" */
  markdown: string;
  /** the button back: "Show as text" */
  visual: string;
  /** the link's fields: "Leads to", "An address", "Address", the example in the empty field */
  leadsTo: string;
  anAddress: string;
  address: string;
  addressExample: string;
  /** what was typed is no address */
  noAddress: string;
  /** the link's buttons: "Make it a link", "Change the link", "Remove the link", "Cancel" */
  setLink: string;
  changeLink: string;
  removeLink: string;
  cancel: string;
  /** the text of the link, in its fields: "Text" */
  linkText: string;
  /** the card at a link: "Open", "Edit", "Remove" */
  open: string;
  edit: string;
  remove: string;
  /** the card at a picture, and its buttons: "Picture", "No description", "Describe", "Replace" */
  picture: string;
  noDescription: string;
  describe: string;
  replace: string;
  /** the sizes there (`sizes`): "Size" */
  size: string;
  /** the field for what a picture shows, what that is for, and its button: "Description", "What the picture shows, for whoever cannot see it", "Save" */
  description: string;
  descriptionHint: string;
  saveDescription: string;
  /** the button to put a file in: "File" */
  file: string;
  /** a file on its way: "Uploading boat.jpg…"; and one that is not taken: "boat.tiff cannot be put in here." */
  uploading: (name: string) => string;
  noFile: (name: string) => string;
  /** past `maxlength`, by so many characters: "Too long by 3 characters, counted as markdown." */
  tooLong: (over: number) => string;
  /** the box of a task: "Done" */
  done: string;
  /** the button that makes a table, and the size of one, its heading counted: "Table", "4 × 3", "4 columns, 3 rows" */
  table: string;
  tableSize: (columns: number, rows: number) => string;
  tableSizeOf: (columns: number, rows: number) => string;
  /** the menus of a table's column and row: "Column", "Row" */
  column: string;
  row: string;
  /** what they do: "Add column left", "Add column right", "Move left", "Move right" */
  columnBefore: string;
  columnAfter: string;
  columnLeft: string;
  columnRight: string;
  /** "Align left", "Align center", "Align right" */
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  /** "Add row above", "Add row below", "Move up", "Move down" */
  rowBefore: string;
  rowAfter: string;
  rowUp: string;
  rowDown: string;
  /** "Delete column", "Delete row", "Delete table" */
  deleteColumn: string;
  deleteRow: string;
  deleteTable: string;
  /** the buttons at the edges of a table: "Add a column", "Add a row" */
  addColumn: string;
  addRow: string;
  /** the buttons for a table on a phone: "Previous cell", "Next cell" */
  previousCell: string;
  nextCell: string;
  /** why a column, a row or the table cannot be moved or deleted now: "Alice is writing in this column" */
  writingInColumn: (name: string) => string;
  writingInRow: (name: string) => string;
  writingInTable: (name: string) => string;
  /** after a paste: "A merged cell was split. Its text is in the first of its cells." */
  mergedCell: string;
}
