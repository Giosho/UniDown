// An artist's albums and their songs, from Apple's free iTunes catalog (official releases). Same as the PC app.
import type { Result } from '@/online';

export type Album = { id: number; name: string; year: string; cover: string };
export type Track = { number: number; title: string; artist: string; duration: number };

const API = 'https://itunes.apple.com';
const simple = (s = '') => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

async function get(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The music catalog answered ${r.status}.`);
  return r.json();
}

/** The artist's name as the catalog spells it, and their albums, newest first. */
export async function albumsOf(name: string): Promise<{ artist: string; albums: Album[] }> {
  const found = await get(`${API}/search?media=music&entity=musicArtist&limit=5&term=${encodeURIComponent(name)}`);
  const artists: { artistName: string; artistId: number }[] = found.results ?? [];
  if (!artists.length) throw new Error(`No artist called "${name}" was found.`);
  // Prefer the exact name: "Deicide" over a band whose name only contains it.
  const artist = artists.find((a) => simple(a.artistName) === simple(name)) ?? artists[0];
  return { artist: artist.artistName, albums: parseAlbums(await get(`${API}/lookup?entity=album&limit=200&id=${artist.artistId}`)) };
}

export async function tracksOf(albumId: number): Promise<Track[]> {
  return parseTracks(await get(`${API}/lookup?entity=song&limit=200&id=${albumId}`));
}

type Row = Record<string, string | number | undefined>;

export function parseAlbums(json: { results?: Row[] }): Album[] {
  const seen = new Set<string>();
  return (json.results ?? [])
    .filter((r) => r.wrapperType === 'collection')
    .map((r) => ({
      id: Number(r.collectionId),
      name: String(r.collectionName ?? ''),
      year: String(r.releaseDate ?? '').slice(0, 4),
      cover: String(r.artworkUrl100 ?? '').replace('100x100', '300x300'),
    }))
    .filter((a) => !seen.has(simple(a.name)) && !!seen.add(simple(a.name))) // explicit and clean editions are one album
    .sort((a, b) => b.year.localeCompare(a.year));
}

export function parseTracks(json: { results?: Row[] }): Track[] {
  return (json.results ?? [])
    .filter((r) => r.wrapperType === 'track')
    .sort((a, b) => Number(a.discNumber ?? 0) - Number(b.discNumber ?? 0) || Number(a.trackNumber ?? 0) - Number(b.trackNumber ?? 0))
    .map((r) => ({
      number: Number(r.trackNumber ?? 0),
      title: String(r.trackName ?? ''),
      artist: String(r.artistName ?? ''),
      duration: Number(r.trackTimeMillis ?? 0) / 1000,
    }));
}

/** The video as long as the song (within 15 s), so a title song doesn't pick the full album video; the artist's own channel first. */
export function pickVideo(found: Result[], artist: string, length: number): Result | undefined {
  const own = (r: Result) => simple(r.artist.replace(/ - Topic$|VEVO$/i, '')).includes(simple(artist));
  const sorted = [...found].sort((a, b) => Number(own(b)) - Number(own(a)));
  return (
    sorted.find((r) => length > 0 && Math.abs(r.duration - length) <= 15) ??
    sorted.find((r) => !length || r.duration < length * 2) ??
    sorted[0]
  );
}

/** Artists guessed from your songs' names ("Deicide - Dead by Dawn"), most songs first. */
export function artistsIn(titles: string[]): string[] {
  const count = new Map<string, { name: string; n: number }>();
  for (const t of titles) {
    const m = /^(.{1,60}?)\s+[-–—]\s+\S/.exec(t);
    if (!m) continue;
    const name = m[1].trim();
    const c = count.get(simple(name)) ?? { name, n: 0 };
    c.n++;
    count.set(simple(name), c);
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((c) => c.name);
}

/** A channel name as an artist: "Queen - Topic" and "DaftPunkVEVO" become "Queen" and "DaftPunk". */
export const cleanArtist = (s: string) => s.replace(/VEVO$| - Topic$|Official$/i, '').trim();

if (__DEV__) {
  const albums = parseAlbums({
    results: [
      { wrapperType: 'artist' },
      { wrapperType: 'collection', collectionId: 1, collectionName: 'Old', releaseDate: '1990-01-01', artworkUrl100: 'a/100x100bb.jpg' },
      { wrapperType: 'collection', collectionId: 2, collectionName: 'New', releaseDate: '2008-01-01', artworkUrl100: 'b/100x100bb.jpg' },
      { wrapperType: 'collection', collectionId: 3, collectionName: 'New', releaseDate: '2008-01-01', artworkUrl100: 'c/100x100bb.jpg' },
    ],
  });
  console.assert(albums.length === 2 && albums[0].name === 'New' && albums[1].cover === 'a/300x300bb.jpg', 'parseAlbums');
  const tracks = parseTracks({
    results: [
      { wrapperType: 'track', trackNumber: 2, discNumber: 1, trackName: 'B', trackTimeMillis: 61000 },
      { wrapperType: 'track', trackNumber: 1, discNumber: 1, trackName: 'A', trackTimeMillis: 1000 },
    ],
  });
  console.assert(tracks[0].title === 'A' && tracks[1].duration === 61, 'parseTracks');
  const v = (id: string, duration: number, artist = 'x') => ({ id, url: '', title: id, artist, duration });
  console.assert(pickVideo([v('album', 2100), v('live', 230), v('song', 190)], 'X', 184)?.id === 'song', 'pickVideo length');
  console.assert(pickVideo([v('other', 185), v('own', 186, 'Deicide - Topic')], 'Deicide', 184)?.id === 'own', 'pickVideo own');
  console.assert(artistsIn(['Deicide - A', 'deicide - B', 'Queen – C', 'no artist']).join() === 'Deicide,Queen', 'artistsIn');
  console.assert(cleanArtist('Queen - Topic') === 'Queen' && cleanArtist('DaftPunkVEVO') === 'DaftPunk', 'cleanArtist');
}
