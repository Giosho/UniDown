import * as MediaLibrary from 'expo-media-library/legacy';

export type Song = { id: string; uri: string; title: string; duration: number; headers?: Record<string, string> };
export type Playlist = { name: string; songs: Song[]; mine?: boolean; cover?: string };

/** "All songs" plus one playlist per folder (Android album), like the desktop app. */
export async function loadLibrary(): Promise<Playlist[]> {
  // shortcut: one page of up to 10,000 songs; page with `after` if someone has more.
  const [{ assets }, albums] = await Promise.all([
    MediaLibrary.getAssetsAsync({ mediaType: 'audio', first: 10000, sortBy: 'modificationTime' }),
    MediaLibrary.getAlbumsAsync(),
  ]);
  const names = new Map(albums.map((a) => [a.id, a.title]));
  const all: Song[] = [];
  const byFolder = new Map<string, Song[]>();
  for (const a of assets) {
    const song = { id: a.id, uri: a.uri, title: a.filename.replace(/\.[^.]+$/, ''), duration: a.duration };
    all.push(song);
    const folder = (a.albumId && names.get(a.albumId)) || 'Other';
    let list = byFolder.get(folder);
    if (!list) byFolder.set(folder, (list = []));
    list.push(song); // not [...old, song]: that copied the whole folder per song (O(n²))
  }
  const folders = [...byFolder]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([name, songs]) => ({ name, songs }));
  return [{ name: 'All songs', songs: all }, ...folders];
}

/** The songs to queue: in order, or shuffled with the tapped song first. */
export function makeQueue<T>(songs: T[], start: number, shuffle: boolean): T[] {
  if (!shuffle) return songs;
  const rest = songs.filter((_, i) => i !== start);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [songs[start], ...rest];
}

/** All the songs in random order, starting anywhere. */
export const shuffleAll = <T,>(songs: T[]) => makeQueue(songs, Math.floor(Math.random() * songs.length), true);

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

if (__DEV__) {
  const s = [1, 2, 3, 4, 5].map((n) => ({ id: `${n}`, uri: '', title: `${n}`, duration: 0 }));
  const q = makeQueue(s, 2, true);
  console.assert(q[0].id === '3' && q.length === 5 && new Set(q.map((x) => x.id)).size === 5, 'makeQueue');
  console.assert(makeQueue(s, 2, false) === s, 'makeQueue in order');
  console.assert(formatTime(125.9) === '2:05' && formatTime(NaN) === '0:00', 'formatTime');
}
