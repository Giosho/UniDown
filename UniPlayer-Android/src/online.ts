import { requireNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import type { AudioPlaylist } from 'expo-audio';

import type { Song } from '@/library';
import { getJson, Offline } from '@/net';
import { stepOut, working } from '@/quiet';

const Ytdlp = requireNativeModule<{
  search(query: string): Promise<string>;
  streamInfo(url: string): Promise<string>;
  save(url: string, name: string): Promise<string>;
  warmUp(): Promise<void>;
  addStream(player: AudioPlaylist, url: string, headers: Record<string, string>): void;
  removeAt(player: AudioPlaylist, index: number): void;
  prepare(player: AudioPlaylist): void;
  installUpdate(uri: string): Promise<void>;
  shareFile(uri: string, type: string): void;
  makeStory(out: string, cover: string | null, tint: string, title: string, artist: string): Promise<void>;
  makeRecap(out: string, title: string, minutes: string, about: string, lists: string[][]): Promise<void>;
}>('Ytdlp');

// channel: the account's id; music: from YouTube Music, whose titles are the song's name alone
export type Result = { id: string; url: string; title: string; artist: string; duration: number; channel?: string; music?: boolean };

type Entry = { id?: string; url?: string; title?: string; channel?: string; channel_id?: string; uploader?: string; duration?: number };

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
      channel: e.channel_id,
    }));
}

/** Searches straight through YouTube's own search (about half a second); yt-dlp, which needs
 *  several seconds to start on a phone, only if that fails. */
export function search(query: string, music = false): Promise<Result[]> {
  const key = `${music ? 'music:' : ''}${query.toLowerCase()}`;
  let found = searches.get(key);
  if (!found) {
    found = music ? musicSearch(query) : searchOnce(query);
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
  } catch (e) {
    if (e instanceof Offline) throw e; // yt-dlp needs the same connection
    // YouTube changed something: fall back to yt-dlp
  }
  return parseResults(await Ytdlp.search(query));
}

/** Asks YouTube's website for its data: "search", or "browse" for an account's or a playlist's page. */
export const askYouTube = (what: 'search' | 'browse', ask: Record<string, string>): Promise<unknown> =>
  getJson(`https://www.youtube.com/youtubei/v1/${what}?prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en' } }, ...ask }),
  });

/** Songs only, from YouTube Music: no tutorials, recipes or reviews. If it doesn't answer, YouTube's own videos
 *  without the obvious ones that aren't music. */
async function musicSearch(query: string): Promise<Result[]> {
  try {
    const j = await getJson('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://music.youtube.com/' },
      // params: the "Songs" filter
      body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20250101.01.00', hl: 'en' } }, query, params: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==' }),
    });
    const found = parseMusic(j);
    if (found.length) return found;
  } catch (e) {
    if (e instanceof Offline) throw e;
  }
  return (await searchOnce(query)).filter((r) => !notMusic(r.title));
}

// shortcut: English words only; YouTube Music is the real filter, this is for when it fails.
export const notMusic = (title: string) => /\b(how to|tutorial|recipe|cooking|review|reaction|unboxing|gameplay|explained|vlog|asmr|diy|lesson)\b/i.test(title);

type Run = { text: string; navigationEndpoint?: { browseEndpoint?: { browseEndpointContextSupportedConfigs?: { browseEndpointContextMusicConfig?: { pageType?: string } } } } };
type MusicItem = { playlistItemData?: { videoId?: string }; flexColumns?: { musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Run[] } } }[] };

/** The songs in YouTube Music's answer: the name in the first column, "Artist • Album • 3:45" in the second. */
export function parseMusic(json: unknown): Result[] {
  return findAll<MusicItem>(json, 'musicResponsiveListItemRenderer').flatMap((m) => {
    const id = m.playlistItemData?.videoId;
    const [name, by] = (m.flexColumns ?? []).map((c) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? []);
    const parts = (by ?? []).map((r) => r.text).join('').split(' • ').map((p) => p.trim());
    const time = parts.find((p) => /^\d+(:\d\d)+$/.test(p));
    if (!id || !name?.length || !time) return [];
    const artists = (by ?? []).filter((r) => r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_ARTIST');
    const artist = artists.length ? artists.map((r) => r.text).join(', ') : parts[0] === 'Song' ? parts[1] : parts[0];
    return [{ id, url: `https://www.youtube.com/watch?v=${id}`, title: name.map((r) => r.text).join(''), artist, duration: seconds(time), music: true }];
  });
}

async function quickSearch(query: string): Promise<Result[]> {
  // params: videos only (no channels, playlists or shorts shelves)
  const j = (await askYouTube('search', { query, params: 'EgIQAQ==' })) as { responseContext?: { visitorData?: string } };
  visitorData ||= j.responseContext?.visitorData ?? '';
  return parseQuick(j);
}

export type Text = { simpleText?: string; runs?: { text: string; navigationEndpoint?: { browseEndpoint?: { browseId?: string } } }[] };
type Video = { videoId?: string; title?: Text; ownerText?: Text; longBylineText?: Text; shortBylineText?: Text; lengthText?: Text };
export const text = (t?: Text) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';
export const seconds = (t: string) => t.split(':').reduce((a, p) => a * 60 + Number(p), 0) || 0;

/** Everything called one of these names in YouTube's answer, wherever it sits in the page layout. */
export function findAll<T>(json: unknown, ...names: string[]): T[] {
  const found: T[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object')
      for (const [name, value] of Object.entries(node)) {
        if (names.includes(name)) found.push(value as T);
        else walk(value);
      }
  };
  walk(json);
  return found;
}

/** Every video in YouTube's answer to a search, or on a playlist's page. */
export function parseQuick(json: unknown): Result[] {
  return findAll<Video>(json, 'videoRenderer', 'playlistVideoRenderer')
    .filter((v) => v.videoId && v.lengthText) // no length: a live stream
    .map((v) => {
      const by = v.ownerText ?? v.longBylineText ?? v.shortBylineText;
      return {
        id: v.videoId!,
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        title: text(v.title),
        artist: text(by),
        duration: seconds(text(v.lengthText)),
        channel: by?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId,
      };
    });
}

// Start yt-dlp as soon as the app opens instead of on the first search.
Ytdlp.warmUp().catch(() => {});

const fetching = new Map<string, Promise<Song>>();
const ready = new Map<string, Song>();

/** True once the song is downloaded, so the app's own player can play it with no wait. */
export const isReady = (id: string) => ready.has(id);
/** The downloaded song, or undefined while it isn't. */
export const readySong = (id: string) => keptSong(id) ?? ready.get(id);

// Songs downloaded to Download/UniPlayer, by video id: they play from the file, also offline.
// shortcut: after the app is reinstalled Android may not let it read its old downloads; those then just stream again.
const keptFile = () => new File(Paths.document, 'downloads.json');
let kept: Record<string, Song> = (() => {
  try {
    const f = keptFile();
    return f.exists ? JSON.parse(f.textSync()) : {};
  } catch {
    return {};
  }
})();
/** The downloaded file for a video, if it is still there (you may have deleted it). */
function keptSong(id: string): Song | undefined {
  const k = kept[id];
  try {
    return k && new File(k.uri).exists ? k : undefined;
  } catch {
    return undefined;
  }
}
export const isKept = (id: string) => !!keptSong(id);
/** Drops every link, so songs get a new one: they expire after a few hours and stop working on another network.
 *  The anonymous id goes too: YouTube can stop accepting one, and new links made with it are refused as well. */
export function forgetLinks() {
  fetching.clear();
  ready.clear();
  visitorData = '';
}
/** Adds a song to the player; online ones through our own native code, which can reconnect and jump (StreamSource.kt). */
export function addSong(player: AudioPlaylist, s: Song) {
  if (s.headers) Ytdlp.addStream(player, s.uri, s.headers);
  else player.add({ uri: s.uri });
}
/** Takes song `index` out of the player. */
export const removeAt = (player: AudioPlaylist, index: number) => Ytdlp.removeAt(player, index);
/** Installs a downloaded update, without Android's "Install?" window when Android allows that. */
export const installUpdate = (uri: string) => Ytdlp.installUpdate(uri);
/** Opens Android's share sheet with a file. */
export function shareFile(uri: string, type: string) {
  stepOut();
  Ytdlp.shareFile(uri, type);
}
/** Draws the song's story picture into the file at `out` (see Story.kt). */
export const makeStory = (out: string, cover: string | undefined, tint: string, title: string, artist: string) =>
  Ytdlp.makeStory(out, cover ?? null, tint, title, artist);
export const makeRecap = (out: string, title: string, minutes: string, about: string, lists: string[][]) => Ytdlp.makeRecap(out, title, minutes, about, lists);
/** Makes the player usable again after an error. */
export const prepare = (player: AudioPlaylist) => Ytdlp.prepare(player);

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

type Stream = { url: string; headers: Record<string, string> };

/** The stream, or why the player API couldn't give one. Asked again as a new visitor if YouTube refuses this one. */
async function playerInfo(id: string): Promise<Stream | string> {
  const usedBefore = visitorData !== '';
  const info = await askPlayer(id);
  if (typeof info !== 'string' || !usedBefore) return info;
  visitorData = '';
  return askPlayer(id);
}

async function askPlayer(id: string): Promise<Stream | string> {
  try {
    if (!visitorData) await quickSearch(id); // nothing searched yet (a song from Home or a playlist): gets the id
    const j = (await getJson('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'X-YouTube-Client-Name': '101', 'X-YouTube-Client-Version': CLIENT.clientVersion, ...(visitorData && { 'X-Goog-Visitor-Id': visitorData }) },
      body: JSON.stringify({ videoId: id, context: { client: { ...CLIENT, ...(visitorData && { visitorData }) } }, contentCheckOk: true, racyCheckOk: true }),
    })) as { playabilityStatus?: { status?: string; reason?: string }; streamingData?: { adaptiveFormats?: Fmt[] } };
    if (j.playabilityStatus?.status !== 'OK') return `${j.playabilityStatus?.status} ${j.playabilityStatus?.reason ?? ''}`.trim();
    const all = (j.streamingData?.adaptiveFormats ?? []).filter((f) => f.mimeType?.startsWith('audio/'));
    // m4a first (plays everywhere), then any other audio (webm/opus also plays on Android); best bitrate first.
    const audio = all
      .filter((f) => typeof f.url === 'string')
      .sort((a, b) => Number(b.mimeType?.startsWith('audio/mp4')) - Number(a.mimeType?.startsWith('audio/mp4')) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
    if (audio?.url) return { url: audio.url, headers: { 'User-Agent': UA } };
    return `no plain audio URL (${all.length} audio, ${all.filter((f) => f.signatureCipher).length} ciphered)`;
  } catch (e) {
    if (e instanceof Offline) throw e; // yt-dlp needs the same connection
    return e instanceof Error ? e.message : 'failed'; // fall back to yt-dlp
  }
}

export function toSong(r: Result): Promise<Song> {
  const file = keptSong(r.id);
  if (file) return Promise.resolve(file);
  let song = fetching.get(r.id);
  if (!song) {
    // Stream like the desktop app so a tap starts at once. The player API (above) is tried first; yt-dlp, slow
    // to start, is the fallback for videos it can't resolve. The app plays the URL through its own player with
    // the right headers, so it holds a media session through a screen lock.
    // shortcut: the URL expires after a few hours; a stale one fails to play, and the app then drops all links
    // and gets a new one (the `failure` effect in index.tsx). No offline cache for online songs now.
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

/** Downloads the song to Download/UniPlayer; from then on it plays from that file. */
export async function save(r: Result) {
  const done = working();
  const path = await Ytdlp.save(r.url, r.music ? `${r.artist} - ${r.title}` : '').finally(done); // the artist is in the file's name, as in the library
  kept = { ...kept, [r.id]: { id: r.id, uri: `file://${encodeURI(path)}`, title: r.title, duration: r.duration } };
  const f = keptFile();
  if (!f.exists) f.create();
  f.write(JSON.stringify(kept));
  return path;
}

if (__DEV__) {
  const r = parseResults('{"entries":[{"id":"a","title":"T","channel":"C","duration":61},null,{"title":"no id"}]}');
  const q = parseQuick({ a: [{ videoRenderer: { videoId: 'x', title: { runs: [{ text: 'Song' }] }, ownerText: { runs: [{ text: 'Band', navigationEndpoint: { browseEndpoint: { browseId: 'UCb' } } }] }, lengthText: { simpleText: '1:02:03' } } }, { videoRenderer: { videoId: 'live' } }] });
  console.assert(q.length === 1 && q[0].title === 'Song' && q[0].artist === 'Band' && q[0].duration === 3723 && q[0].channel === 'UCb', 'parseQuick');
  const artistRun = { text: 'Band', navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } };
  const col = (...runs: object[]) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } });
  const m = parseMusic({ x: [{ musicResponsiveListItemRenderer: { playlistItemData: { videoId: 'v' }, flexColumns: [col({ text: 'Dead Eternity' }), col(artistRun, { text: ' • ' }, { text: 'Album' }, { text: ' • ' }, { text: '4:05' })] } }, { musicResponsiveListItemRenderer: { flexColumns: [] } }] });
  console.assert(m.length === 1 && m[0].title === 'Dead Eternity' && m[0].artist === 'Band' && m[0].duration === 245 && m[0].music, 'parseMusic');
  console.assert(notMusic('How to make Pacha') && !notMusic('Pacha - Dream'), 'notMusic');
  console.assert(r.length === 1 && r[0].url === 'https://www.youtube.com/watch?v=a' && r[0].artist === 'C', 'parseResults');
}
