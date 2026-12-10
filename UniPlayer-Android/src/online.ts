import { requireNativeModule } from 'expo';

import type { Song } from '@/library';

const Ytdlp = requireNativeModule<{
  search(query: string): Promise<string>;
  play(url: string, id: string): Promise<string>;
  save(url: string): Promise<string>;
  warmUp(): Promise<void>;
}>('Ytdlp');

export type Result = { id: string; url: string; title: string; artist: string; duration: number };

type Entry = { id?: string; url?: string; title?: string; channel?: string; uploader?: string; duration?: number };

export function parseResults(json: string): Result[] {
  const entries: (Entry | null)[] = JSON.parse(json).entries ?? [];
  return entries
    .filter((e): e is Entry & { id: string } => !!e?.id)
    .map((e) => ({
      id: e.id,
      url: e.url ?? `https://www.youtube.com/watch?v=${e.id}`,
      title: e.title ?? e.id,
      artist: e.channel ?? e.uploader ?? '',
      duration: e.duration ?? 0,
    }));
}

/** Searches straight through YouTube's own search (about half a second); yt-dlp, which needs
 *  several seconds to start on a phone, only if that fails. */
export function search(query: string): Promise<Result[]> {
  const key = query.toLowerCase();
  let found = searches.get(key);
  if (!found) {
    found = searchOnce(query);
    searches.set(key, found); // the same search again (or an album song looked up twice) is instant
    found.catch(() => searches.delete(key));
  }
  return found;
}
const searches = new Map<string, Promise<Result[]>>();

async function searchOnce(query: string): Promise<Result[]> {
  try {
    const found = await quickSearch(query);
    if (found.length) return found;
  } catch {
    // YouTube changed something, or answered too slowly: fall back to yt-dlp
  }
  return parseResults(await Ytdlp.search(query));
}

async function quickSearch(query: string): Promise<Result[]> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 5000); // a hung request would otherwise wait a minute
  const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    signal: stop.signal,
    headers: { 'Content-Type': 'application/json' },
    // params: videos only (no channels, playlists or shorts shelves)
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en' } }, query, params: 'EgIQAQ==' }),
  });
  try {
    if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
    return parseQuick(await r.json());
  } finally {
    clearTimeout(timer);
  }
}

type Text = { simpleText?: string; runs?: { text: string }[] };
type Video = { videoId?: string; title?: Text; ownerText?: Text; longBylineText?: Text; lengthText?: Text };
const text = (t?: Text) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';
const seconds = (t: string) => t.split(':').reduce((a, p) => a * 60 + Number(p), 0) || 0;

/** Every video in YouTube's search answer, wherever it sits in the page layout. */
export function parseQuick(json: unknown): Result[] {
  const found: Video[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      if (o.videoRenderer) found.push(o.videoRenderer as Video);
      else Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return found
    .filter((v) => v.videoId && v.lengthText) // no length: a live stream
    .map((v) => ({
      id: v.videoId!,
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      title: text(v.title),
      artist: text(v.ownerText ?? v.longBylineText),
      duration: seconds(text(v.lengthText)),
    }));
}

// Start yt-dlp as soon as the app opens instead of on the first search.
Ytdlp.warmUp().catch(() => {});

const fetching = new Map<string, Promise<Song>>();
const ready = new Map<string, Song>();

/** True once the song is downloaded, so the app's own player can play it with no wait. */
export const isReady = (id: string) => ready.has(id);
/** The downloaded song, or undefined while it isn't. */
export const readySong = (id: string) => ready.get(id);

/** Gets the song into the cache and returns it as something the player can play.
 *  A tap on a song that is being pre-loaded joins that download instead of starting a second one. */
export function toSong(r: Result): Promise<Song> {
  let song = fetching.get(r.id);
  if (!song) {
    song = Ytdlp.play(r.url, r.id).then((path) => {
      const s = { id: r.id, uri: `file://${path}`, title: r.title, duration: r.duration };
      ready.set(r.id, s);
      return s;
    });
    fetching.set(r.id, song);
    song.catch(() => fetching.delete(r.id)); // let a later tap try again
  }
  return song;
}

export function save(r: Result) {
  return Ytdlp.save(r.url);
}

if (__DEV__) {
  const r = parseResults('{"entries":[{"id":"a","title":"T","channel":"C","duration":61},null,{"title":"no id"}]}');
  const q = parseQuick({ a: [{ videoRenderer: { videoId: 'x', title: { runs: [{ text: 'Song' }] }, ownerText: { runs: [{ text: 'Band' }] }, lengthText: { simpleText: '1:02:03' } } }, { videoRenderer: { videoId: 'live' } }] });
  console.assert(q.length === 1 && q[0].title === 'Song' && q[0].artist === 'Band' && q[0].duration === 3723, 'parseQuick');
  console.assert(r.length === 1 && r[0].url === 'https://www.youtube.com/watch?v=a' && r[0].artist === 'C', 'parseResults');
}
