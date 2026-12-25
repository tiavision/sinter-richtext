// The editors' words in German, as an app that shows another language gives them.
import type { RtCursor, RtText } from '@tiavision/sinter-richtext';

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
  ctrl: 'Strg',
  kind: 'Art des Textes',
  paragraph: 'Fließtext',
  headingOf: (level) => `Überschrift ${level}`,
  codeBlock: 'Quelltextblock',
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
  tooLong: (over) => `${over} Zeichen zu lang.`,
  done: 'Erledigt',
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
