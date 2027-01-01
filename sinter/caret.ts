// Where the cursor of a textarea is on the screen, which no browser says: the text is laid out once more, unseen.
import { reveal } from './reveal.js';

const LOOK = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size', 'text-align', 'direction', 'text-indent', 'padding', 'overflow-wrap', 'word-break'];
/** Lays the text of `el` out as the textarea does its own. */
export function asIn(input: HTMLTextAreaElement, el: HTMLElement) {
  const from = getComputedStyle(input);
  for (const p of LOOK) el.style.setProperty(p, from.getPropertyValue(p));
  // without the scrollbar
  el.style.width = `${input.clientWidth}px`;
}

/** How far down in its text the cursor is, and how high its line. */
function caret(input: HTMLTextAreaElement): { top: number; height: number } {
  const all = document.createElement('div'), at = document.createElement('span');
  asIn(input, all);
  for (const [p, v] of [['position', 'fixed'], ['top', '0'], ['left', '0'], ['visibility', 'hidden'], ['box-sizing', 'border-box'], ['white-space', 'pre-wrap']] as const) all.style.setProperty(p, v);
  const to = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
  // the rest of its word, which goes to the next line with it
  all.append(input.value.slice(0, to), at, /^\S*/.exec(input.value.slice(to))![0] || '\u200b');
  document.body.append(all);
  const top = at.offsetTop, { height } = at.getBoundingClientRect();
  all.remove();
  return { top, height };
}

/** Scrolls to the line the cursor of `input` is in, clear of the `dock` pixels of buttons at the end of what is seen. */
export function revealCaret(input: HTMLTextAreaElement, bar: HTMLElement, host: HTMLElement, dock: number) {
  const { top, height } = caret(input);
  reveal(input, () => {
    const box = input.getBoundingClientRect(), y = box.top + input.clientTop + top - input.scrollTop;
    return { top: y, bottom: y + height, left: box.left + 20, right: box.left + 20 };
  }, bar, host, dock);
}
