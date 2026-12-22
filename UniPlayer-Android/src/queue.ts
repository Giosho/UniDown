import { pickVideo, type Track } from '@/discography';
import type { Song } from '@/library';
import { readySong, search, type Result } from '@/online';

/** Anything that can be played: a song on the phone, a YouTube result, or an album song still to be found. */
export type Item =
  | { kind: 'song'; song: Song }
  | { kind: 'online'; r: Result }
  | { kind: 'track'; t: Track };

/** Stable id; a phone song keeps its plain media id so older saved playlists still match. */
export function itemKey(i: Item): string {
  return i.kind === 'song' ? i.song.id : i.kind === 'online' ? `yt:${i.r.id}` : `t:${i.t.artist}|${i.t.title}`;
}

export const itemTitle = (i: Item) => (i.kind === 'song' ? i.song.title : i.kind === 'online' ? i.r.title : i.t.title);
export const itemDuration = (i: Item) => (i.kind === 'song' ? i.song.duration : i.kind === 'online' ? i.r.duration : i.t.duration);
export function itemArtist(i: Item): string {
  if (i.kind === 'online') return i.r.artist;
  if (i.kind === 'track') return i.t.artist;
  return /^(.{1,60}?)\s+[-–—]\s+\S/.exec(i.song.title)?.[1] ?? ''; // a phone song's name often is "Artist - Song"
}

const lookups = new Map<string, Promise<Result | undefined>>();
const found = new Map<string, Result>();

/** The YouTube video for an album song; one search per song, shared by a tap and the look-ahead. */
export function findVideo(t: Track): Promise<Result | undefined> {
  if (t.video) return Promise.resolve(t.video);
  const key = `${t.artist}|${t.title}`;
  let p = lookups.get(key);
  if (!p) {
    p = search(`${t.artist} - ${t.title}`, true).then((r) => {
      const v = pickVideo(r, t.artist, t.duration, t.title);
      const named = v && { ...v, title: t.title, artist: t.artist, music: true }; // music: saved as "Artist - Song"
      if (named) found.set(key, named);
      return named;
    });
    lookups.set(key, p);
    p.catch(() => lookups.delete(key));
  }
  return p;
}

/** The YouTube result behind an item, if known yet. */
export function resultOf(i: Item): Result | undefined {
  return i.kind === 'online' ? i.r : i.kind === 'track' ? (i.t.video ?? found.get(`${i.t.artist}|${i.t.title}`)) : undefined;
}

/** The file the app's own player can play right now, or undefined if it still has to be found or downloaded. */
export function playable(i: Item): Song | undefined {
  if (i.kind === 'song') return i.song;
  const r = resultOf(i);
  return r && readySong(r.id);
}

/** The run of playable items around `at`, which the app's own player can hold at once: so the next song
 *  starts with no gap, and the lock screen's next and previous buttons work without the app. */
export function runAround<T>(items: T[], at: number, get: (x: T) => Song | undefined): { start: number; songs: Song[] } {
  let start = at;
  while (start > 0 && get(items[start - 1])) start--;
  const songs: Song[] = [];
  for (let k = start; k < items.length; k++) {
    const s = get(items[k]);
    if (!s) break;
    songs.push(s);
  }
  return { start, songs };
}

/** Puts items right after `at` ("Play next") or at the end ("Add to queue"). */
export function insertAfter<T>(items: T[], at: number, add: T[], next: boolean): T[] {
  return next ? [...items.slice(0, at + 1), ...add, ...items.slice(at + 1)] : [...items, ...add];
}

/** What to play after a song failed with `left` seconds to go: the broken one again with a new link, or the one
 *  after it if that was `tried` already; `count` when nothing is left. The player reports a broken next song while
 *  the current one plays out, so near the end it is the next one that broke. */
export function afterFailure(count: number, index: number, left: number, repeat: string, tried: (k: number) => boolean): number {
  const wrap = (k: number) => (k === count && repeat === 'all' ? 0 : k);
  const broken = wrap(left < 10 && repeat !== 'single' ? index + 1 : index);
  return broken < count && tried(broken) ? wrap(broken + 1) : broken;
}

if (__DEV__) {
  const no = () => false;
  console.assert(afterFailure(3, 0, 2, 'none', no) === 1, 'near the end: the next song broke');
  console.assert(afterFailure(3, 1, Infinity, 'none', no) === 1, 'at the start: this song broke');
  console.assert(afterFailure(3, 1, Infinity, 'none', (k) => k === 1) === 2, 'a new link did not help: the next song');
  console.assert(afterFailure(3, 2, 2, 'none', no) === 3 && afterFailure(3, 2, 2, 'all', no) === 0, 'the end of the queue');
  console.assert(afterFailure(3, 1, 2, 'single', no) === 1, 'repeat one stays');
  const ok = (x: number) => (x === 3 ? undefined : { id: `${x}`, uri: '', title: '', duration: 0 });
  const r = runAround([0, 1, 2, 3, 4, 5], 1, ok);
  console.assert(r.start === 0 && r.songs.length === 3, 'runAround stops at an unready item');
  const r2 = runAround([0, 1, 2, 3, 4, 5], 4, ok);
  console.assert(r2.start === 4 && r2.songs.length === 2, 'runAround starts after an unready item');
  console.assert(insertAfter([1, 2, 3], 0, [9], true).join() === '1,9,2,3', 'play next');
  console.assert(insertAfter([1, 2, 3], 0, [9], false).join() === '1,2,3,9', 'add to queue');
  console.assert(itemArtist({ kind: 'song', song: { id: '1', uri: '', title: 'Deicide - Dead by Dawn', duration: 0 } }) === 'Deicide', 'artist');
}
