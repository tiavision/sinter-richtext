// How wide a picture is shown stands after what it shows, as Obsidian writes it: `![A boat|300](boat.png)`, in pixels.
// A picture's `alt` keeps the two together, so that nothing is lost of a text that has them.

/** What a picture shows, and what follows: `300`, or `300x200`, whose height is kept and not used. */
export function pictureOf(alt: string): { says: string; size: string; width: number | null } {
  const found = /^([^]*)\|([1-9]\d{0,3})((?:x\d{1,4})?)$/.exec(alt);
  return found ? { says: found[1]!, size: found[2]! + found[3]!, width: Number(found[2]) } : { says: alt, size: '', width: null };
}

export const sized = (says: string, size: string | number | null): string => (size ? `${says}|${size}` : says);
