// A table on the screen: its cells, with the handles that open the menus of a column and a row, in a box of its own
// that scrolls when it is wide, and the buttons at its edges. What they do is said by `data-rt-*` (rt-visual.ts).
import type { Node } from 'prosemirror-model';
import type { NodeView } from 'prosemirror-view';

/** The words on its buttons. */
export interface TableWords { column: string; row: string; addColumn: string; addRow: string }

const button = (className: string, data: Record<string, string>, name: string, sign: string): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.tabIndex = -1;
  b.contentEditable = 'false';
  Object.assign(b.dataset, data);
  b.setAttribute('aria-label', name);
  b.title = name;
  // drawn by the stylesheet: it is no text of the editor's
  b.dataset.sign = sign;
  return b;
};
const own = (contentDOM: HTMLElement) => (m: { target: globalThis.Node; type: string }) => m.type !== 'selection' && !contentDOM.contains(m.target);

export class TableView implements NodeView {
  dom = document.createElement('div');
  contentDOM = document.createElement('tbody');
  ignoreMutation = own(this.contentDOM);
  #type: Node['type'];

  constructor(node: Node, words: TableWords) {
    this.#type = node.type;
    this.dom.className = 'rt-table';
    const scroll = document.createElement('div'), table = document.createElement('table');
    scroll.className = 'rt-scroll';
    table.append(this.contentDOM);
    scroll.append(table);
    const row = button('rt-add', { rtGrow: 'row' }, words.addRow, '+');
    row.dataset.label = words.addRow;
    this.dom.append(scroll, button('rt-add', { rtGrow: 'column' }, words.addColumn, '+'), row);
  }
  update = (node: Node): boolean => node.type === this.#type;
  stopEvent = (e: Event): boolean => !!(e.target as Element).closest?.('.rt-add');
}

export class CellView implements NodeView {
  dom = document.createElement('td');
  contentDOM = document.createElement('div');
  ignoreMutation = own(this.contentDOM);
  #type: Node['type'];

  constructor(node: Node, words: TableWords) {
    this.#type = node.type;
    this.dom.append(button('rt-handle', { rtHandle: 'column' }, words.column, '⋯'), button('rt-handle', { rtHandle: 'row' }, words.row, '⋮'), this.contentDOM);
    this.#align(node);
  }
  #align(node: Node) {
    if (node.attrs.align) this.dom.setAttribute('align', node.attrs.align as string);
    else this.dom.removeAttribute('align');
  }
  update(node: Node): boolean {
    if (node.type !== this.#type) return false;
    this.#align(node);
    return true;
  }
  stopEvent = (e: Event): boolean => !!(e.target as Element).closest?.('.rt-handle');
}
