// The editors' words in German, as an app that shows another language gives them.
import type { RtCursor, RtLead, RtMark, RtText } from '@tiavision/sinter-richtext';

const GERMAN: RtText = {
  write: 'Schreiben',
  preview: 'Vorschau',
  previewOf: (label) => `${label}: Vorschau`,
  empty: 'Nichts anzuzeigen.',
  formatting: 'Formatierung',
  formattingOf: (label) => `${label}: Formatierung`,
  heading: 'Überschrift',
  bold: 'Fett',
  italic: 'Kursiv',
  strikethrough: 'Durchgestrichen',
  quote: 'Zitat',
  code: 'Quelltext',
  link: 'Verweis',
  bulletList: 'Aufzählung',
  orderedList: 'Nummerierte Liste',
  taskList: 'Aufgabenliste',
  divider: 'Trennlinie',
  undo: 'Rückgängig',
  redo: 'Wiederholen',
  indent: 'Einrücken',
  outdent: 'Ausrücken',
  moveUp: 'Hinauf',
  moveDown: 'Hinunter',
  comment: 'Kommentieren',
  ctrl: 'Strg',
  shift: 'Umschalt',
  insert: 'Einfügen',
  kind: 'Art des Textes',
  paragraph: 'Fließtext',
  headingOf: (level) => `Überschrift ${level}`,
  codeBlock: 'Quelltextblock',
  language: 'Sprache',
  noLanguage: 'Keine Sprache',
  markdown: 'Als "Markdown"',
  visual: 'Als Text zeigen',
  leadsTo: 'Führt zu',
  anAddress: 'Eine Adresse',
  address: 'Adresse',
  addressExample: 'beispiel.de oder name@beispiel.de',
  noAddress: 'Das ist keine Adresse.',
  setLink: 'Verweis setzen',
  changeLink: 'Verweis ändern',
  removeLink: 'Verweis entfernen',
  cancel: 'Abbrechen',
  linkText: 'Text',
  open: 'Öffnen',
  edit: 'Bearbeiten',
  remove: 'Entfernen',
  picture: 'Bild',
  noDescription: 'Ohne Beschreibung',
  describe: 'Beschreiben',
  replace: 'Ersetzen',
  description: 'Beschreibung',
  descriptionHint: 'Was das Bild zeigt, für alle, die es nicht sehen.',
  saveDescription: 'Speichern',
  file: 'Datei',
  uploading: (name) => `${name} wird hochgeladen …`,
  noFile: (name) => `${name} geht hier nicht.`,
  tooLong: (over) => `${over} Zeichen zu lang.`,
  done: 'Erledigt',
  table: 'Tabelle',
  tableSize: (columns, rows) => `${columns} mal ${rows}`,
  tableSizeOf: (columns, rows) => `${columns} Spalten, ${rows} Zeilen`,
  column: 'Spalte',
  row: 'Zeile',
  columnBefore: 'Spalte links einfügen',
  columnAfter: 'Spalte rechts einfügen',
  columnLeft: 'Nach links',
  columnRight: 'Nach rechts',
  alignLeft: 'Linksbündig',
  alignCenter: 'Zentriert',
  alignRight: 'Rechtsbündig',
  rowBefore: 'Zeile darüber einfügen',
  rowAfter: 'Zeile darunter einfügen',
  rowUp: 'Nach oben',
  rowDown: 'Nach unten',
  deleteColumn: 'Spalte löschen',
  deleteRow: 'Zeile löschen',
  deleteTable: 'Tabelle löschen',
  addColumn: 'Neue Spalte',
  addRow: 'Neue Zeile',
  previousCell: 'Vorige Zelle',
  nextCell: 'Nächste Zelle',
  writingInColumn: (name) => `${name} schreibt in dieser Spalte`,
  writingInRow: (name) => `${name} schreibt in dieser Zeile`,
  writingInTable: (name) => `${name} schreibt in dieser Tabelle`,
  mergedCell: 'Eine verbundene Zelle wurde geteilt.',
};

/** The words for a language. A function: with an exported constant, sinter 0.26 draws the defaults instead. */
export function editor(locale: string): Partial<RtText> {
  return locale === 'de' ? GERMAN : {};
}

/** Mia in front of `word`, and Ben with `selected` selected. */
export const mia = (text: string, word: string, selected: string): RtCursor[] => {
  const at = text.indexOf(word), from = text.indexOf(selected);
  return [{ id: 'mia', name: 'Mia', color: '#b3261e', from: at, to: at }, { id: 'ben', name: 'Ben', color: '#0b57d0', from, to: from + selected.length }];
};

/** Alice at the end of `word`. */
export const alice = (text: string, word: string): RtCursor[] => {
  const at = text.indexOf(word) + word.length;
  return [{ id: 'alice', name: 'Alice', color: '#146c2e', from: at, to: at }];
};

/** Where the page's own addresses lead: a page kept by its id. */
export const lead = (href: string): RtLead | null => (href.startsWith('entry:') ? { name: 'Page: Potatoes', href: '/split.html' } : null);

/** The passages of `text` that are `words`, by their ids; `open` is the one that stands out. */
export const marked = (text: string, words: Record<string, string>, open: string): RtMark[] =>
  Object.entries(words).map(([id, w]) => ({ id, from: text.indexOf(w), to: text.indexOf(w) + w.length, on: id === open })).filter((m) => m.from >= 0);
