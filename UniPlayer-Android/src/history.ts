import { File, Paths } from 'expo-file-system';

import { itemKey, type Item } from '@/queue';

/** Every item you played, how often and when last; for "Recently played" and "Most played". */
type Played = { item: Item; count: number; last: number };

const store = () => new File(Paths.document, 'history.json');

export function loadHistory(): Played[] {
  try {
    const f = store();
    return f.exists ? JSON.parse(f.textSync()) : [];
  } catch {
    return []; // a broken file shouldn't stop the app; the next play rewrites it
  }
}

/** Adds one play; keeps the 500 most recent so the file stays small. */
export function played(history: Played[], item: Item, now = Date.now()): Played[] {
  const key = itemKey(item);
  const old = history.find((h) => itemKey(h.item) === key);
  const next = [{ item, count: (old?.count ?? 0) + 1, last: now }, ...history.filter((h) => h !== old)].slice(0, 500);
  try {
    const f = store();
    if (!f.exists) f.create();
    f.write(JSON.stringify(next));
  } catch {
    // history is a nicety: never let it stop a song
  }
  return next;
}

export const recent = (h: Played[]) => [...h].sort((a, b) => b.last - a.last).slice(0, 50).map((p) => p.item);
export const most = (h: Played[]) => [...h].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 50).map((p) => p.item);
