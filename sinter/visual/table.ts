// Tables: where the cursor is in one, what its menus do, what a paste brings, and what keeps one a table. A table is
// always as wide in each row, its first row is the heading, and no cell is merged with another (schema.ts).
import { Fragment, Slice, type Node, type Schema } from 'prosemirror-model';
import { Plugin, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state';
import { CellSelection, TableMap } from 'prosemirror-tables';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { writers } from './others.js';

/** A cell: its table, where that is, and its row and column. */
export interface CellAt { table: Node; pos: number; row: number; col: number; rows: number; cols: number }

/** The cell a position is in, the cursor's by default. */
export function cellAt(state: EditorState, pos = state.selection.$head.pos): CellAt | undefined {
  const at = state.doc.resolve(pos);
  const table = at.depth > 2 ? at.node(1) : undefined;
  return table?.type.name === 'table' ? { table, pos: at.before(1), row: at.index(1), col: at.index(2), rows: table.childCount, cols: table.firstChild!.childCount } : undefined;
}

/** Where a cell starts; past the last of its row, where that ends. */
export function cellPos(table: Node, pos: number, row: number, col: number): number {
  let at = pos + 1;
  for (let r = 0; r < row; r++) at += table.child(r).nodeSize;
  at++;
  for (let c = 0; c < col && c < table.child(row).childCount; c++) at += table.child(row).child(c).nodeSize;
  return at;
}

/** Puts the cursor at the end of a cell. */
function enter(tr: Transaction, pos: number, row: number, col: number): Transaction {
  const table = tr.doc.nodeAt(pos)!, start = cellPos(table, pos, row, col);
  return tr.setSelection(TextSelection.create(tr.doc, start + 1 + table.child(row).child(col).content.size));
}

/** What the menus of a column and a row do, as named there. */
export type TableAction =
  | 'columnBefore' | 'columnAfter' | 'columnLeft' | 'columnRight' | 'alignLeft' | 'alignCenter' | 'alignRight' | 'deleteColumn'
  | 'rowBefore' | 'rowAfter' | 'rowUp' | 'rowDown' | 'deleteRow' | 'deleteTable';

/** Whether the table lets it: the heading stays where it is, and one column is left. */
export function can({ row, col, rows, cols }: CellAt, action: TableAction): boolean {
  switch (action) {
    case 'columnLeft': return col > 0;
    case 'columnRight': return col < cols - 1;
    case 'deleteColumn': return cols > 1;
    case 'rowBefore': case 'deleteRow': return row > 0;
    case 'rowUp': return row > 1;
    case 'rowDown': return row > 0 && row < rows - 1;
    default: return true;
  }
}

/**
 * Who else writes in what `action` would move or delete. What they type meanwhile would end up in another cell, as the
 * text is brought together as markdown.
 */
export function busy(state: EditorState, at: CellAt, action: TableAction): string | undefined {
  const cols = { columnLeft: [at.col - 1, at.col], columnRight: [at.col, at.col + 1], deleteColumn: [at.col] }[action as string];
  const rows = { rowUp: [at.row - 1, at.row], rowDown: [at.row, at.row + 1], deleteRow: [at.row] }[action as string];
  if (!cols && !rows && action !== 'deleteTable') return undefined;
  return writers(state).find((o) => {
    const there = cellAt(state, Math.min(o.to, state.doc.content.size));
    return there?.pos === at.pos && (cols ? cols.includes(there.col) : rows ? rows.includes(there.row) : true);
  })?.name;
}

const cell = (s: Schema, align: unknown) => s.nodes.table_cell!.create({ align });
const aligns = (table: Node) => table.firstChild!.children.map((c) => c.attrs.align as unknown);
const newRow = (table: Node) => table.type.schema.nodes.table_row!.create(null, aligns(table).map((a) => cell(table.type.schema, a)));

/** Does it to the row or the column the cursor is in. */
export function change(action: TableAction): Command {
  return (state, dispatch) => {
    const at = cellAt(state);
    if (!at || !can(at, action) || busy(state, at, action)) return false;
    const { table, pos, row, col, rows, cols } = at;
    const tr = state.tr;
    // from the last row, so that the positions before it hold
    const eachRow = (what: (r: number) => void) => { for (let r = rows - 1; r >= 0; r--) what(r); };
    let [y, x] = [row, col];
    switch (action) {
      case 'columnBefore': case 'columnAfter':
        x = action === 'columnBefore' ? col : col + 1;
        eachRow((r) => tr.insert(cellPos(table, pos, r, x), cell(state.schema, null)));
        break;
      case 'columnLeft': case 'columnRight': {
        x = action === 'columnLeft' ? col - 1 : col + 1;
        const first = Math.min(col, x);
        eachRow((r) => {
          // the neighbor goes to the other side: the cursor's own cell stays as it is
          const other = table.child(r).child(x), from = cellPos(table, pos, r, x);
          const to = cellPos(table, pos, r, x < col ? col + 1 : first);
          if (to > from) tr.insert(to, other).delete(from, from + other.nodeSize);
          else tr.delete(from, from + other.nodeSize).insert(to, other);
        });
        break;
      }
      case 'alignLeft': case 'alignCenter': case 'alignRight': {
        const align = { alignLeft: null, alignCenter: 'center', alignRight: 'right' }[action];
        eachRow((r) => tr.setNodeAttribute(cellPos(table, pos, r, col), 'align', align));
        break;
      }
      case 'deleteColumn':
        eachRow((r) => { const from = cellPos(table, pos, r, col); tr.delete(from, from + table.child(r).child(col).nodeSize); });
        x = Math.min(col, cols - 2);
        break;
      case 'rowBefore': case 'rowAfter':
        y = action === 'rowBefore' ? row : row + 1;
        tr.insert(cellPos(table, pos, y - 1, 0) - 1 + table.child(y - 1).nodeSize, newRow(table));
        break;
      case 'rowUp': case 'rowDown': {
        y = action === 'rowUp' ? row - 1 : row + 1;
        const other = table.child(y), from = cellPos(table, pos, y, 0) - 1, own = cellPos(table, pos, row, 0) - 1;
        if (y < row) tr.insert(own + table.child(row).nodeSize, other).delete(from, from + other.nodeSize);
        else tr.delete(from, from + other.nodeSize).insert(own, other);
        break;
      }
      case 'deleteRow': {
        const from = cellPos(table, pos, row, 0) - 1;
        tr.delete(from, from + table.child(row).nodeSize);
        y = Math.min(row, rows - 2);
        break;
      }
      case 'deleteTable':
        tr.delete(pos, pos + table.nodeSize);
        if (!tr.doc.childCount || tr.doc.resolve(pos).nodeAfter === null) tr.insert(pos, state.schema.nodes.paragraph!.create());
        dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView());
        return true;
    }
    dispatch?.(enter(tr, pos, y, x).scrollIntoView());
    return true;
  };
}

/** A column or a row more at the end of the table at `pos`, with the cursor in it. */
export function grow(pos: number, what: 'column' | 'row'): Command {
  return (state, dispatch) => {
    const table = state.doc.nodeAt(pos);
    if (table?.type.name !== 'table') return false;
    const tr = state.tr, cols = table.firstChild!.childCount, rows = table.childCount;
    if (what === 'row') enter(tr.insert(pos + table.nodeSize - 1, newRow(table)), pos, rows, 0);
    else {
      const row = Math.min(cellAt(state)?.pos === pos ? cellAt(state)!.row : 0, rows - 1);
      for (let r = rows - 1; r >= 0; r--) tr.insert(cellPos(table, pos, r, cols), cell(state.schema, null));
      enter(tr, pos, row, cols);
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Tab, and back: the next cell, in a new row after the last. */
export function nextCell(by: 1 | -1): Command {
  return (state, dispatch) => {
    const at = cellAt(state);
    if (!at) return false;
    const n = at.row * at.cols + at.col + by;
    if (n >= at.rows * at.cols) return grow(at.pos, 'row')(state, dispatch);
    if (n >= 0) dispatch?.(enter(state.tr, at.pos, Math.floor(n / at.cols), n % at.cols).scrollIntoView());
    return true;
  };
}

/** Enter in a cell: a new line in it. */
export const breakCell: Command = (state, dispatch) => {
  if (!cellAt(state)) return false;
  if (!(state.selection instanceof CellSelection)) dispatch?.(state.tr.replaceSelectionWith(state.schema.nodes.hard_break!.create()).scrollIntoView());
  return true;
};

/** Where a block that is not within others goes: in place of the empty line the cursor is in, else after its block. */
export function topPlace(state: EditorState): [from: number, to: number] {
  const { $from, $to } = state.selection;
  if (!$to.depth) return [$to.pos, $to.pos];
  return $from.depth === 1 && $from.parent.type.name === 'paragraph' && !$from.parent.content.size ? [$from.before(1), $from.after(1)] : [$to.after(1), $to.after(1)];
}

/** An empty table of `cols` columns and `rows` rows, the heading among them, with the cursor in its first cell. */
export function insertTable(cols: number, rows: number): Command {
  return (state, dispatch) => {
    const { table, table_row: row } = state.schema.nodes;
    if (!table) return false;
    const [from, to] = topPlace(state);
    const line = () => row!.create(null, Array.from({ length: cols }, () => cell(state.schema, null)));
    const tr = state.tr.replaceWith(from, to, table.create(null, Array.from({ length: rows }, line)));
    dispatch?.(enter(tr, from, 0, 0).scrollIntoView());
    return true;
  };
}

// What a paste brings ----------------------------------------------------------------------------------------------

/** The only table in `slice`, if that is all there is. */
export const onlyTable = (slice: Slice): Node | undefined => (slice.content.childCount === 1 && slice.content.firstChild!.type.name === 'table' ? slice.content.firstChild! : undefined);

/** Its tables without merged cells: the text of one is in the first of its cells, and `split` says there was one. */
export function unmerge(slice: Slice): { slice: Slice; split: boolean } {
  let split = false;
  const nodes = slice.content.content.map((n) => {
    if (n.type.name !== 'table' || !n.children.some((r) => r.children.some((c) => c.attrs.colspan > 1 || c.attrs.rowspan > 1))) return n;
    split = true;
    const { map, width, height } = TableMap.get(n), seen = new Set<number>([0]);
    return n.type.create(n.attrs, Array.from({ length: height }, (_, r) => n.type.schema.nodes.table_row!.create(null, Array.from({ length: width }, (_, c) => {
      const at = map[r * width + c]!, own = seen.has(at) ? null : n.nodeAt(at);
      seen.add(at);
      return n.type.schema.nodes.table_cell!.create(own && { align: own.attrs.align as unknown }, own?.content);
    }))));
  });
  return { slice: split ? new Slice(Fragment.from(nodes), slice.openStart, slice.openEnd) : slice, split };
}

/** What a paste puts into a cell: rows and cells as they are, anything else as the lines of one text. */
export function intoCell(slice: Slice, s: Schema): Slice {
  if (onlyTable(slice) || ['table_row', 'table_cell'].includes(slice.content.firstChild?.type.name ?? '')) return slice;
  const out: Node[] = [];
  let started = false;
  const line = () => { if (started) out.push(s.nodes.hard_break!.create()); started = true; };
  const text = (n: Node) => {
    if (!n.isText || !n.text!.includes('\n')) { out.push(n); return; }
    n.text!.split('\n').forEach((t, i) => { if (i) line(); if (t) out.push(s.text(t, n.marks)); });
  };
  const walk = (n: Node) => {
    if (n.isInline) { started = true; text(n); }
    else if (n.isTextblock) { line(); n.forEach(text); }
    else n.forEach(walk);
  };
  slice.content.forEach(walk);
  return new Slice(Fragment.from(out), 0, 0);
}

/** The cells of a text copied from a spreadsheet: between tabs, those with a line's end in them in quotes. */
export function readCells(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const m of text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').matchAll(/(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))(\t|\n|$)/g)) {
    rows.at(-1)!.push(m[1]?.replace(/""/g, '"') ?? m[2]!);
    if (m[3] === '\n') rows.push([]);
    if (!m[3]) break;
  }
  return rows;
}

/** A table of `rows` of text. */
export function tableOf(s: Schema, rows: readonly string[][]): Node {
  const cols = Math.max(...rows.map((r) => r.length));
  const content = (t: string) => t.split('\n').flatMap((l, i) => [...(i ? [s.nodes.hard_break!.create()] : []), ...(l ? [s.text(l)] : [])]);
  return s.nodes.table!.create(null, rows.map((r) => s.nodes.table_row!.create(null, Array.from({ length: cols }, (_, i) => s.nodes.table_cell!.create(null, content(r[i] ?? ''))))));
}

/** The text a copy of cells is where only text is wanted: with tabs, as a spreadsheet reads it. */
export function cellText(slice: Slice): string | null {
  const only = onlyTable(slice), rows = only ? only.children : slice.content.content;
  if (!rows.length || rows[0]!.type.name !== 'table_row') return null;
  return rows.map((r) => r.children.map((c) => {
    const t = c.textBetween(0, c.content.size, '\n', (n) => (n.type.name === 'hard_break' ? '\n' : ''));
    return /[\n\t]|^"/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }).join('\t')).join('\n');
}

// Keeping them -----------------------------------------------------------------------------------------------------

/** A column is aligned as its heading is, there is a line to write in after a table, and the cell written in is marked. */
export const tables = (): Plugin => {
  /** what was last drawn, and for what: the view asks again whenever anything of it changes */
  let last: { doc: Node; at: string; set: DecorationSet | null } | null = null;
  const draw = (doc: Node, here: CellAt | undefined): DecorationSet | null => {
    const marked: Decoration[] = [];
    doc.forEach((table, pos) => {
      if (table.type.name !== 'table') return;
      const at = here?.pos === pos ? here : undefined;
      table.firstChild!.forEach((c, offset, col) => {
        const from = pos + 2 + offset;
        marked.push(Decoration.node(from, from + c.nodeSize, { role: 'columnheader', ...(at?.col === col ? { class: 'rt-col' } : {}) }));
      });
      if (!at) return;
      const [row, own] = [cellPos(table, pos, at.row, 0), cellPos(table, pos, at.row, at.col)];
      marked.push(Decoration.node(row, row + table.child(at.row).firstChild!.nodeSize, { class: 'rt-row' }), Decoration.node(own, own + table.child(at.row).child(at.col).nodeSize, { class: 'rt-here' }));
    });
    return marked.length ? DecorationSet.create(doc, marked) : null;
  };
  return new Plugin({
    appendTransaction: (all, _, state) => (all.some((t) => t.docChanged) ? kept(state) : null),
    props: {
      decorations: (state) => {
        const here = cellAt(state), at = here ? [here.pos, here.row, here.col].join() : '';
        if (last?.doc !== state.doc || last.at !== at) last = { doc: state.doc, at, set: draw(state.doc, here) };
        return last.set;
      },
    },
  });
};

/** The state with its tables as they are kept, or null when they are. */
export function kept(state: EditorState): Transaction | null {
  const tr = state.tr;
  state.doc.forEach((table, pos) => {
    if (table.type.name !== 'table') return;
    const own = aligns(table);
    table.forEach((row, inTable) => row.forEach((c, inRow, i) => {
      const align = i < own.length ? own[i] : null;
      if (c.attrs.align !== align) tr.setNodeAttribute(pos + 1 + inTable + 1 + inRow, 'align', align);
    }));
  });
  if (state.doc.lastChild!.type.name === 'table') tr.insert(state.doc.content.size, state.schema.nodes.paragraph!.create());
  return tr.docChanged ? tr : null;
}
