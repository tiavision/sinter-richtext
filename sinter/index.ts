// The package's entry: the commands on the markdown source, for an app's own scripts (a button outside the editor, a
// test), `insertMarkdown`, for a picker outside either editor, `placeFile`, for a file that was pasted, and `mergeText` and what it is made of, for a text that
// several people edit.
// The editors themselves are components, <rt-editor> and <rt-visual>: named in `sinter({ libraries })`, nothing to import.
export * from './commands.js';
export * from './insert.js';
export { placeFile, type RtPlaced } from './files.js';
export { mergeText, movePosition, textChanges, type TextChange } from './text.js';
export type { RtCursor, RtEntry, RtFile, RtFiles, RtFormat, RtLanguage, RtLead, RtLink, RtMark, RtPlace, RtSize, RtText } from './sinter.types.js';
