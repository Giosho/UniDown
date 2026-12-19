import { File, Paths } from 'expo-file-system';

import type { Album, Artist } from '@/discography';
import { itemKey, type Item } from '@/queue';

export type SavedAlbum = Album & { by: Artist };
/** Songs, albums and artists you keep to come back to, newest first. Nothing of them is downloaded. */
export type Saved = { songs: Item[]; albums: SavedAlbum[]; artists: Artist[] };

const store = () => new File(Paths.document, 'saved.json');

export function loadSaved(): Saved {
  const none = { songs: [], albums: [], artists: [] };
  try {
    const f = store();
    return f.exists ? { ...none, ...JSON.parse(f.textSync()) } : none;
  } catch {
    return none; // a broken file shouldn't stop the app; the next save rewrites it
  }
}

export function keepSaved(saved: Saved) {
  const f = store();
  if (!f.exists) f.create();
  f.write(JSON.stringify(saved));
}

type Kept = Item | { id: number | string };
const keyOf = (x: Kept) => ('kind' in x ? itemKey(x) : x.id);

export const isSaved = (list: Kept[], x: Kept) => list.some((y) => keyOf(y) === keyOf(x));

/** The list with `x` in front, or without it if it was in there. */
export const flip = <T extends Kept>(list: T[], x: T) => (isSaved(list, x) ? list.filter((y) => keyOf(y) !== keyOf(x)) : [x, ...list]);

if (__DEV__) {
  const [a, b] = [{ id: 1 }, { id: 2 }];
  console.assert(flip([a], b).map((x) => x.id).join() === '2,1', 'saving puts it first');
  console.assert(flip([b, a], { id: 2 }).map((x) => x.id).join() === '1', 'saving again takes it out');
  const t = (title: string): Item => ({ kind: 'track', t: { number: 1, title, artist: 'X', duration: 1 } });
  console.assert(flip([t('A'), t('B')], t('A')).map(itemKey).join() === 't:X|B', 'songs go by their own key');
}
