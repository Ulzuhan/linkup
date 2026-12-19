import type { Link, State, View } from "./model";

// For a cross-page selection, remember either the checked rows or exceptions to "all".
export type Selection = { marked: Record<string, State | "blocked">; all: boolean };
export type Batch = {
  count: number;
  paused: number;
  active: number;
  pageCount: number;
  payload: { ids?: string[]; except?: string[]; all: boolean };
};
export const selected = (sel: Selection, id: string) => sel.all !== Object.hasOwn(sel.marked, id);
export function toggle(sel: Selection, rows: Link[], value: boolean): Selection {
  const marked = { ...sel.marked };
  for (const item of rows) {
    if (sel.all === value) delete marked[item.id];
    else marked[item.id] = item.status === "paused" && !item.resumable ? "blocked" : item.status;
  }
  return { all: sel.all, marked };
}
export function batchOf(sel: Selection, v: View): Batch {
  const keys = Object.keys(sel.marked);
  const countOf = (state: State) => {
    const count = keys.filter((id) => sel.marked[id] === state).length;
    return sel.all ? (state === "paused" ? v.resumable : v.matching[state]) - count : count;
  };
  return {
    count: sel.all ? v.found - keys.length : keys.length,
    active: countOf("active"),
    paused: countOf("paused"),
    pageCount: v.items.filter((r) => selected(sel, r.id)).length,
    payload: sel.all ? { all: true, except: keys } : { all: false, ids: keys },
  };
}
export const noSelection: Selection = { marked: {}, all: false };
