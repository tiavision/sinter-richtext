/** What a table's menu offers. */
export interface RtMenuItem {
  action: string;
  name: string;
  /** whether it is chosen; null for what is done and not chosen */
  on: boolean | null;
  off: boolean;
  /** something is gone after it */
  gone: boolean;
}
/** A size a table can be made in. */
export interface RtSquare { key: string; column: number; row: number; name: string }
