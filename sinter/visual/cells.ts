// The rows of a markdown table as text: where its cells are, and one that came apart put together again.

/** Where a cell's text is in its line, without the spaces around it. */
export interface Cell { from: number; to: number }

/** The cells of a table's line: what is between `|`, but for `\|`. */
export function cellsOf(line: string): Cell[] {
  const out: Cell[] = [];
  let from = /^[ \t]*\|?/.exec(line)![0].length;
  const add = (to: number) => {
    const text = line.slice(from, to), start = from + (text.length - text.trimStart().length);
    // an empty cell: after the space it starts with
    out.push(text.trim() ? { from: start, to: start + text.trim().length } : { from: Math.min(from + 1, to), to: Math.min(from + 1, to) });
  };
  for (let i = from; i < line.length; i++) {
    if (line[i] !== '|' || line[i - 1] === '\\') continue;
    add(i);
    from = i + 1;
  }
  if (line.slice(from).trim()) add(line.length);
  return out;
}

/** The line under a table's heading. */
export const DELIMITER = /^[ \t]*\|?(?:[ \t]*:?-+:?[ \t]*\|)*[ \t]*:?-+:?[ \t]*\|?[ \t]*$/;

/**
 * A table whose rows do not fit together, with all of its text in cells: `source` anew, or null where nothing is wrong
 * with it. Two who change its columns at once can leave a line under the heading with more or fewer columns than that
 * has, which is no table any more; and a row's cells past the last column are on no page.
 */
export function mend(source: string): string | null {
  const lines = source.split('\n');
  if (lines.length < 2 || !/^ {0,3}\|/.test(lines[0]!) || !lines[1]!.includes('|') || !DELIMITER.test(lines[1]!)) return null;
  const rows = lines.map((l) => cellsOf(l).map((c) => l.slice(c.from, c.to)));
  const [head, under, ...body] = rows as [string[], string[], ...string[][]];
  const used = (row: string[]) => row.findLastIndex((c) => c) + 1;
  const width = Math.max(1, head.length, ...body.map(used));
  if (head.length === width && under.length === width) return null;
  const line = (row: string[], empty: string) => `| ${Array.from({ length: width }, (_, i) => row[i] || empty).join(' | ')} |`;
  return [line(head, ''), line(under, '---'), ...body.map((r) => line(r, ''))].join('\n');
}
