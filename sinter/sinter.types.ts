// The types the library's components name.
export type { RtFormat } from './visual/schema.js';

/** A place a link can lead to, picked from a list: the address that is saved, and what the list says. */
export interface RtLink {
  value: string;
  label: string;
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
  /** the key in the tooltips: "Ctrl" */
  ctrl: string;
  /** what a line is: the list's name, "Kind of text", and its choices: "Text", "Heading 2", "Code" */
  kind: string;
  paragraph: string;
  headingOf: (level: number) => string;
  codeBlock: string;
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
  /** past `maxlength`, by so many characters: "Too long by 3 characters, counted as markdown." */
  tooLong: (over: number) => string;
  /** the box of a task: "Done" */
  done: string;
}
