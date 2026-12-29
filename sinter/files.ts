// Files put into a text (pasted, dropped, chosen): the editor hands them to the app, which uploads them and says with
// `placeFile` what stands in the text for each. What both editors share.

/** A file to put into the text, and what `placeFile` calls it. */
export interface RtFile {
  id: string;
  file: File;
}

/** The files that came in at once: the event `files`. */
export interface RtFiles { files: RtFile[] }

/** What `placeFile` sends an editor, as the `detail` of an `rt-place` event on its root. */
export interface RtPlaced {
  id: string;
  /** null: the file does not go in after all */
  markdown: string | null;
  block?: boolean;
}

/**
 * Puts `markdown` in where the file `id` was pasted or dropped, in the editor in `within` (the editor's element, or one
 * around it), wherever the writer is by now; `null` takes its placeholder away, as when the upload failed. A picture chosen
 * to replace another takes its place, and its description. False when there is no editor.
 */
export function placeFile(within: Element | null | undefined, id: string, markdown: string | null, options: { block?: boolean } = {}): boolean {
  // the outer one: <rt-visual> hands on what the <rt-editor> in it asked for
  const editor = within?.closest('[data-rt-editor]') ?? within?.querySelector('[data-rt-editor]');
  return !!editor && !editor.dispatchEvent(new CustomEvent<RtPlaced>('rt-place', { detail: { id, markdown, ...options }, cancelable: true }));
}

/** The files of a paste or a drop; none when it has a text too, as a spreadsheet's cells do, which come with a picture of them. */
export function filesOf(data: DataTransfer | null | undefined): File[] {
  if (!data?.files.length || data.getData('text/plain').trim()) return [];
  const html = data.getData('text/html');
  return !html || /<img\b/i.test(html) && !html.replace(/<!--[^]*?-->|<style\b[^]*?<\/style>|<[^>]*>/gi, '').trim() ? [...data.files] : [];
}

/** Whether `accept` (as an `<input type="file">`'s) takes the file. */
export function takes(accept: string, file: File): boolean {
  return accept.split(',').map((a) => a.trim().toLowerCase()).some((a) => a === '*' || a === '*/*' || (a.startsWith('.') ? file.name.toLowerCase().endsWith(a) : a.endsWith('/*') ? file.type.startsWith(a.slice(0, -1)) : !!a && a === file.type));
}

let last = 0;
/** The files the app takes, each with an id, and the first one it does not. */
export function sort(accept: string, files: readonly File[]): { files: RtFile[]; refused: string } {
  return {
    files: files.filter((f) => takes(accept, f)).map((file) => ({ id: `file-${++last}`, file })),
    refused: files.find((f) => !takes(accept, f))?.name ?? '',
  };
}

let input: HTMLInputElement | undefined;
/** Asks for files. The field is on no page: its `change` is not the editor's. */
export function choose(accept: string, multiple: boolean, then: (files: File[]) => void) {
  // (kept in a variable of the module's, as a browser may drop a field nobody holds while its dialog is open)
  input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.addEventListener('change', (e) => then([...(e.target as HTMLInputElement).files ?? []]));
  input.click();
}
