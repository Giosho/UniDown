import { requireNativeModule } from 'expo';

import type { Song } from '@/library';

const Ytdlp = requireNativeModule<{
  search(query: string): Promise<string>;
  streamInfo(url: string): Promise<string>;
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
    const j = (await r.json()) as { responseContext?: { visitorData?: string } };
    visitorData ||= j.responseContext?.visitorData ?? '';
    return parseQuick(j);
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
// The player API hands back a playable audio URL in a few tenths of a second, instead of starting yt-dlp's Python
// engine, which takes several seconds on a phone (far longer if it first has to update itself). The visionOS
// client is the one yt-dlp itself uses on a device with no JS engine: it needs no JS player and no anti-bot token.
// shortcut: YouTube retires clients every few months; when online songs start slowly again (playerInfo returns a
// reason and yt-dlp takes over), copy the current visionos entry from yt-dlp's INNERTUBE_CLIENTS
// (yt_dlp/extractor/youtube/_base.py).
const CLIENT = { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471', hl: 'en' };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
// YouTube answers LOGIN_REQUIRED ("confirm you're not a bot") to a player request without a visitor ID — the
// anonymous id a browser gets on its first visit. Search hands one back, so it is kept here and sent along.
let visitorData = '';
type Fmt = { url?: string; signatureCipher?: string; mimeType?: string; bitrate?: number };

/** The stream, or why the player API couldn't give one. */
async function playerInfo(id: string): Promise<{ url: string; headers: Record<string, string> } | string> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 5000);
  try {
    const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      signal: stop.signal,
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'X-YouTube-Client-Name': '101', 'X-YouTube-Client-Version': CLIENT.clientVersion, ...(visitorData && { 'X-Goog-Visitor-Id': visitorData }) },
      body: JSON.stringify({ videoId: id, context: { client: { ...CLIENT, ...(visitorData && { visitorData }) } }, contentCheckOk: true, racyCheckOk: true }),
    });
    if (!r.ok) return `HTTP ${r.status}`;
    const j = (await r.json()) as { playabilityStatus?: { status?: string; reason?: string }; streamingData?: { adaptiveFormats?: Fmt[] } };
    if (j.playabilityStatus?.status !== 'OK') return `${j.playabilityStatus?.status} ${j.playabilityStatus?.reason ?? ''}`.trim();
    const all = (j.streamingData?.adaptiveFormats ?? []).filter((f) => f.mimeType?.startsWith('audio/'));
    // m4a first (plays everywhere), then any other audio (webm/opus also plays on Android); best bitrate first.
    const audio = all
      .filter((f) => typeof f.url === 'string')
      .sort((a, b) => Number(b.mimeType?.startsWith('audio/mp4')) - Number(a.mimeType?.startsWith('audio/mp4')) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
    if (audio?.url) return { url: audio.url, headers: { 'User-Agent': UA } };
    return `no plain audio URL (${all.length} audio, ${all.filter((f) => f.signatureCipher).length} ciphered)`;
  } catch (e) {
    return e instanceof Error ? e.message : 'failed'; // fall back to yt-dlp
  } finally {
    clearTimeout(timer);
  }
}

export function toSong(r: Result): Promise<Song> {
  let song = fetching.get(r.id);
  if (!song) {
    // Stream like the desktop app so a tap starts at once. The player API (above) is tried first; yt-dlp, slow
    // to start, is the fallback for videos it can't resolve. The app plays the URL through its own player with
    // the right headers, so it holds a media session through a screen lock.
    // shortcut: the URL expires after a few hours — fine within a session; a stale one fails and the error
    // clears the cache entry, so the next tap re-extracts. No offline cache for online songs now.
    song = (async () => {
      const api = await playerInfo(r.id);
      const info = typeof api === 'string' ? (JSON.parse(await Ytdlp.streamInfo(r.url)) as { url: string; headers: Record<string, string> }) : api;
      const s: Song = { id: r.id, uri: info.url, headers: info.headers, title: r.title, duration: r.duration };
      ready.set(r.id, s);
      return s;
    })();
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
