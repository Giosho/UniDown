import { File, Paths } from 'expo-file-system';

import { sameName, type Album, type Artist, type Track } from '@/discography';
import type { Song } from '@/library';
import { shareFile, type Result } from '@/online';
import type { MyPlaylist } from '@/playlists';
import { itemArtist, itemKey, type Item } from '@/queue';
import { isSaved, type Saved } from '@/saved';
import { stepOut } from '@/quiet';

// Your playlists and saved music in one file, to take to another phone.
// shortcut: playlist pictures, the history and the listening time stay behind; add them here if someone misses them.

type Moved = { app: 'UniPlayer'; playlists: { name: string; items: Item[] }[]; saved: Saved };

/** Opens Android's share sheet with the file. `rows` are the playlists with their songs looked up. */
export function sendMusic(rows: { name: string; items: Item[] }[], saved: Saved, name = 'UniPlayer-music') {
  const file = new File(Paths.cache, `${name.replace(/[^\w -]+/g, '').trim() || 'UniPlayer-music'}.json`);
  if (!file.exists) file.create();
  file.write(JSON.stringify({ app: 'UniPlayer', playlists: rows, saved } satisfies Moved));
  shareFile(file.contentUri, 'application/json');
}

/** The text and name of the file the user picks, or null if they went back. */
export async function pickMusic(): Promise<{ text: string; name: string } | null> {
  stepOut();
  const picked = await File.pickFileAsync(); // any type: chat apps often rename a file's type
  if (picked.canceled) return null;
  if (picked.result.size > 20_000_000) throw new Error('This file is too big to be one from UniPlayer.');
  return { text: await picked.result.text(), name: picked.result.name };
}

/** What you have with the file's music added: nothing of yours is removed, and opening it twice adds nothing twice. */
export function addMusic(text: string, phone: Song[], mine: MyPlaylist[], saved: Saved): { mine: MyPlaylist[]; saved: Saved } {
  let data: Any;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (data?.app !== 'UniPlayer') throw new Error('This is not a music file from UniPlayer.');

  const next = [...mine];
  for (const p of list(data.playlists)) {
    const name = str(p?.name).trim();
    if (!name) continue;
    const at = next.findIndex((m) => m.name.toLowerCase() === name.toLowerCase());
    const into: MyPlaylist = at < 0 ? { name, ids: [] } : { ...next[at], ids: [...next[at].ids] };
    for (const item of items(p.items, phone)) {
      const key = itemKey(item);
      if (into.ids.includes(key)) continue;
      into.ids.push(key);
      if (item.kind !== 'song') into.online = { ...into.online, [key]: item };
    }
    if (at < 0) next.push(into);
    else next[at] = into;
  }
  const s = data.saved;
  return {
    mine: next,
    saved: {
      songs: join(saved.songs, items(s?.songs, phone)),
      albums: join(saved.albums, list(s?.albums).flatMap((a) => {
        const [by] = artist(a?.by);
        return by && idOk(a.id) ? [{ id: a.id, name: str(a.name), year: str(a.year), cover: picture(a.cover), by } satisfies Album & { by: Artist }] : [];
      })),
      artists: join(saved.artists, list(s?.artists).flatMap(artist)),
    },
  };
}

// The file can come from anywhere, so each thing is rebuilt from the parts that look right and the rest is left out.
type Any = any;
const list = (x: Any): Any[] => (Array.isArray(x) ? x : []);
const str = (x: Any): string => (typeof x === 'string' ? x : '');
const num = (x: Any): number => (Number.isFinite(x) && x > 0 ? x : 0);
const idOk = (x: Any) => Number.isFinite(x) || (typeof x === 'string' && /^[\w:-]{1,64}$/.test(x));
const picture = (x: Any) => (/^https:\/\//.test(str(x)) ? x : '');
const artist = (a: Any): Artist[] => (idOk(a?.id) && str(a.name) ? [{ id: a.id, name: a.name, about: str(a.about), cover: picture(a.cover) }] : []);
const join = <T extends Parameters<typeof isSaved>[1]>(have: T[], add: T[]) => add.reduce((all, x) => (isSaved(all, x) ? all : [...all, x]), have);

function video(r: Any): Result | undefined {
  if (!/^[\w-]{11}$/.test(str(r?.id)) || !str(r.title)) return undefined;
  return {
    id: r.id,
    url: `https://www.youtube.com/watch?v=${r.id}`,
    title: r.title,
    artist: str(r.artist),
    duration: num(r.duration),
    ...(str(r.channel) && { channel: r.channel }),
  };
}

function items(from: Any, phone: Song[]): Item[] {
  return list(from).flatMap((i): Item[] => {
    if (i?.kind === 'online') {
      const r = video(i.r);
      return r ? [{ kind: 'online', r }] : [];
    }
    if (i?.kind === 'track' && str(i.t?.title)) {
      const t: Track = { number: num(i.t.number), title: i.t.title, artist: str(i.t.artist), duration: num(i.t.duration) };
      const v = video(i.t.video);
      return [{ kind: 'track', t: v ? { ...t, video: v } : t }];
    }
    if (i?.kind === 'song' && str(i.song?.title)) {
      // A song file isn't in here. If this phone has it too, that one is used; if not, it is found on YouTube like an album song.
      const title = str(i.song.title);
      const duration = num(i.song.duration);
      const own = phone.find((s) => sameName(s.title, title) && Math.abs(s.duration - duration) <= 2);
      if (own) return [{ kind: 'song', song: own }];
      const by = itemArtist({ kind: 'song', song: { id: '', uri: '', title, duration } });
      return [{ kind: 'track', t: { number: 0, title: by ? title.slice(by.length).replace(/^\s+[-–—]\s+/, '') : title, artist: by, duration } }];
    }
    return [];
  });
}

if (__DEV__) {
  const r = (id: string, more = {}) => ({ kind: 'online', r: { id, url: '--exec evil', title: 'T', artist: 'A', duration: 10, ...more } });
  const song = (id: string, title: string) => ({ kind: 'song', song: { id, uri: 'file:///old', title, duration: 100 } });
  const file = JSON.stringify({
    app: 'UniPlayer',
    playlists: [{ name: 'gym', items: [r('aaaaaaaaaaa'), r('../../../bad'), song('5', 'X - Here'), song('6', 'X - Gone'), null] }, { name: 'New', items: [] }, 7],
    saved: { songs: [r('bbbbbbbbbbb')], albums: [{ id: 1, name: 'Al', by: { id: 2, name: 'Ar' } }, { id: 3, name: 'no artist' }], artists: [{ id: 2, name: 'Ar', cover: 'file:///x' }] },
  });
  const phone = [{ id: '77', uri: 'file:///new', title: 'X - Here', duration: 101 }];
  const none: Saved = { songs: [], albums: [], artists: [] };
  const a = addMusic(file, phone, [{ name: 'Gym', ids: ['1'] }], none);
  console.assert(a.mine.length === 2 && a.mine[0].ids.join() === '1,yt:aaaaaaaaaaa,77,t:X|Gone', 'move: playlists join, bad parts are left out');
  console.assert(JSON.stringify(a).includes('watch?v=aaaaaaaaaaa') && !JSON.stringify(a).includes('evil'), 'move: links are made here, not taken from the file');
  console.assert(a.saved.songs.length === 1 && a.saved.albums.length === 1 && a.saved.artists[0].cover === '', 'move: saved');
  const b = addMusic(file, phone, a.mine, a.saved);
  console.assert(JSON.stringify(b) === JSON.stringify(a), 'move: twice adds nothing');
  let said = '';
  try {
    addMusic('{"app":"other"}', [], [], none);
  } catch (e) {
    said = String(e);
  }
  console.assert(said.includes('not a music file'), 'move: another file is refused');
}
