import { Directory, File, Paths } from 'expo-file-system';

import type { Item } from '@/queue';

/** A playlist you made: the songs in order (a phone song by its media library id, an online one by its
 *  item key with the details in `online`) and an optional picture copied into the app. */
export type MyPlaylist = { name: string; ids: string[]; cover?: string; online?: Record<string, Item> };

const store = () => new File(Paths.document, 'playlists.json');
const covers = () => new Directory(Paths.document, 'covers');

export function loadMine(): MyPlaylist[] {
  try {
    const f = store();
    return f.exists ? withCovers(JSON.parse(f.textSync())) : [];
  } catch {
    return []; // a broken file shouldn't stop the app; the next save rewrites it
  }
}

export function saveMine(lists: MyPlaylist[]) {
  const f = store();
  if (!f.exists) f.create();
  f.write(JSON.stringify(lists));
}

/** The app's own playlist covers are kept as "scene:1" to "scene:6" instead of a file. */
export const SCENES = ['scene:1', 'scene:2', 'scene:3', 'scene:4', 'scene:5', 'scene:6'];
/** The one your playlists use least, so they don't all look the same. */
export function freeScene(lists: MyPlaylist[]): string {
  const used = SCENES.map((s) => lists.filter((p) => p.cover === s).length);
  return SCENES[used.indexOf(Math.min(...used))];
}
/** Every playlist without a picture gets one of the app's covers, and keeps it from then on. */
export function withCovers(lists: MyPlaylist[]): MyPlaylist[] {
  const out = [...lists];
  out.forEach((p, i) => p.cover || (out[i] = { ...p, cover: freeScene(out) }));
  return out;
}

/** Copies a picked picture into the app (the picker's copy can be cleaned up). A new name each time, so no stale image cache. */
export async function keepCover(picked: string): Promise<string> {
  if (SCENES.includes(picked)) return picked;
  const dir = covers();
  if (!dir.exists) dir.create({ intermediates: true });
  const dest = new File(dir, `${Date.now()}.jpg`);
  await new File(picked).copy(dest);
  return dest.uri;
}

export function dropCover(uri?: string) {
  try {
    if (uri && !SCENES.includes(uri)) new File(uri).delete();
  } catch {
    // already gone
  }
}

/** Why the name can't be used, or null. `except` is the playlist's own name while editing. */
export function nameProblem(name: string, mine: MyPlaylist[], except?: string): string | null {
  const n = name.trim();
  if (!n) return 'Type a name.';
  const taken = mine.some(
    (p) => p.name.toLowerCase() === n.toLowerCase() && p.name.toLowerCase() !== except?.toLowerCase(),
  );
  return taken ? `You already have a playlist called "${n}".` : null;
}

// A colour picked from the name, so playlists without a picture still look their own (same colours as on PC).
const TINTS = ['#7C5CFF', '#FF5C8A', '#2FB8FF', '#3DD68C', '#FFB02E', '#5C5CFF'];
export function tintOf(name: string): string {
  let h = 17;
  for (const c of name.toLowerCase()) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return TINTS[(h >>> 0) % TINTS.length];
}

export function summary(durations: number[]): string {
  if (durations.length === 0) return 'No songs yet';
  const total = durations.reduce((a, b) => a + (b || 0), 0);
  const songs = durations.length === 1 ? '1 song' : `${durations.length} songs`;
  const time = total >= 3600 ? `${Math.floor(total / 3600)} h ${Math.floor((total % 3600) / 60)} min` : `${Math.max(1, Math.round(total / 60))} min`;
  return `${songs} · ${time}`;
}

if (__DEV__) {
  const mine = [{ name: 'Gym', ids: [] }];
  console.assert(nameProblem(' ', mine) !== null, 'empty name');
  const covered = withCovers([{ name: 'a', ids: [] }, { name: 'b', ids: [], cover: 'scene:1' }, { name: 'c', ids: [], cover: 'file:///c.jpg' }, { name: 'd', ids: [] }]);
  console.assert(covered.map((p) => p.cover).join() === 'scene:2,scene:1,file:///c.jpg,scene:3', 'covers: free ones only, yours stays');
  console.assert(nameProblem('gym', mine) !== null, 'duplicate name');
  console.assert(nameProblem('GYM', mine, 'Gym') === null, 'own name while editing');
  console.assert(summary([200]) === '1 song · 3 min' && summary(Array(20).fill(250)) === '20 songs · 1 h 23 min', 'summary');
  console.assert(tintOf('Metal workout') === tintOf('metal workout'), 'tint');
}
