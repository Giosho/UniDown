// An artist's albums and their songs, from Apple's free iTunes catalog (official releases). Same as the PC app.
import { getJson, getText } from '@/net';
import type { Result } from '@/online';

// An id that is text is YouTube's, for what only YouTube has (accounts.ts), or "deezer:" and Deezer's; Apple's are numbers.
export type Artist = { id: number | string; name: string; about: string; cover: string };
export type Album = { id: number | string; name: string; year: string; cover: string };
export type Track = { number: number; title: string; artist: string; duration: number; video?: Result }; // video: already known

const API = 'https://itunes.apple.com';
const DEEZER = 'https://api.deezer.com';
const simple = (s = '') => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const sameName = (a: string, b: string) => simple(a) === simple(b);

/** The artists with a name like this, those called exactly that first, with a genre and an album to tell them apart. */
export async function artistsLike(name: string): Promise<Artist[]> {
  const found = await getJson(`${API}/search?media=music&entity=musicArtist&limit=10&term=${encodeURIComponent(name)}`);
  const ids = (found.results ?? []).map((a: Row) => a.artistId).join();
  if (ids) return parseArtists(await getJson(`${API}/lookup?entity=album&limit=1&id=${ids}`), name);
  return / band$/i.test(name) ? artistsLike(name.replace(/ band$/i, '')) : []; // "In Flames band" finds nothing
}

/** The artist who recorded this song, which tells apart those with the same name; undefined if the catalog doesn't have it. */
export async function artistOfSong(name: string, title: string): Promise<Artist | undefined> {
  const term = encodeURIComponent(`${name} ${songName(title, name)}`);
  return parseArtistOfSong(await getJson(`${API}/search?media=music&entity=song&limit=50&term=${term}`), name, title);
}

/** "Pacha - Dream (Official Video)" by Pacha is called "Dream". */
function songName(title: string, artist: string) {
  const [, by, rest] = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title) ?? [];
  return (by && simple(by).includes(simple(artist)) ? rest : title).replace(/\s*[([].*$/, '').trim() || title;
}

export function parseArtistOfSong(json: { results?: Row[] }, name: string, title: string): Artist | undefined {
  const wanted = simple(songName(title, name));
  const r = (json.results ?? []).find((x) => {
    const song = simple(songName(String(x.trackName ?? ''), name));
    return sameName(String(x.artistName ?? ''), name) && (song === wanted || (song.length > 3 && wanted.includes(song)));
  });
  return r && { id: Number(r.artistId), name: String(r.artistName), about: String(r.primaryGenreName ?? ''), cover: coverOf(r) };
}

const pictures = new Map<number, Promise<string>>();
/** The artist's own picture, from their Apple Music page because the catalog has none; '' if they have none there either. */
export function pictureOf(artistId: number): Promise<string> {
  let p = pictures.get(artistId);
  if (!p) {
    p = getText(`https://music.apple.com/us/artist/${artistId}`).then(parsePicture, () => '');
    pictures.set(artistId, p);
    p.then((found) => found || pictures.delete(artistId)); // maybe the connection: look again next time
  }
  return p;
}

export function parsePicture(page: string): string {
  const url = /<meta[^>]+og:image"[^>]+content="([^"]+)"/.exec(page)?.[1] ?? '';
  return url.includes('mzstatic.com') ? url.replace(/[^/]+$/, '300x300cc.jpg') : ''; // else it is Apple's own logo
}

/** The artist a song search is about: the one called that, or (a typing mistake) one whose songs came up. */
export const artistIn = (artists: Artist[], query: string, found: Result[]) =>
  artists.find((a) => sameName(a.name, query)) ?? artists.find((a) => found.slice(0, 5).some((r) => sameName(cleanArtist(r.artist), a.name)));

/** An artist's albums, newest first: Apple's, and those only Deezer has. */
export async function albumsOf(artistId: number, name: string): Promise<Album[]> {
  const deezer = onDeezer(name).catch((): Album[][] => []);
  const albums = parseAlbums(await getJson(`${API}/lookup?entity=album&limit=200&id=${artistId}`));
  const late = new Promise<Album[][]>((done) => setTimeout(done, 4000, [])); // Apple's alone will do
  return withMissing(albums, await Promise.race([deezer, late]));
}

/** The albums of each artist on Deezer called this. */
async function onDeezer(name: string): Promise<Album[][]> {
  const found = await getJson(`${DEEZER}/search/artist?limit=10&q=${encodeURIComponent(name)}`);
  const same = (found.data ?? []).filter((a: Row) => sameName(String(a.name), name)).slice(0, 5);
  return Promise.all(same.map(async (a: Row) => parseDeezer(await getJson(`${DEEZER}/artist/${a.id}/albums?limit=200`))));
}

export const parseDeezer = (json: { data?: Row[] }): Album[] =>
  (json.data ?? []).map((r) => ({ id: `deezer:${r.id}`, name: String(r.title ?? ''), year: String(r.release_date ?? '').slice(0, 4), cover: String(r.cover_big ?? '') }));

/** Apple's albums and what they lack from the Deezer artist who is the same one: at least half of that artist's albums are here too. */
export function withMissing(albums: Album[], others: Album[][]): Album[] {
  const bare = (a: Album) => simple(a.name.replace(/\s*[([].*?[)\]]| - (Single|EP)$/g, '')) || simple(a.name);
  const have = new Set(albums.map(bare));
  const shared = (list: Album[]) => list.filter((a) => have.has(bare(a))).length;
  const [same] = others.filter((list) => list.length > 0 && shared(list) * 2 >= list.length).sort((a, b) => shared(b) - shared(a));
  const missing = (same ?? []).filter((a) => !have.has(bare(a)) && !!have.add(bare(a)));
  return [...albums, ...missing].sort((a, b) => b.year.localeCompare(a.year));
}

export async function deezerTracks(albumId: string): Promise<Track[]> {
  const { data = [] } = await getJson(`${DEEZER}/album/${albumId.slice('deezer:'.length)}/tracks?limit=200`);
  return data.map((r: Row & { artist?: Row }, i: number) => ({ number: i + 1, title: String(r.title ?? ''), artist: String(r.artist?.name ?? ''), duration: Number(r.duration ?? 0) }));
}

export async function tracksOf(albumId: number): Promise<Track[]> {
  return parseTracks(await getJson(`${API}/lookup?entity=song&limit=200&id=${albumId}`));
}

type Row = Record<string, string | number | undefined>;
const coverOf = (r: Row) => String(r.artworkUrl100 ?? '').replace('100x100', '300x300');

/** Each artist's row is followed by an album of theirs; artists without one have nothing to open, so they are left out. */
export function parseArtists(json: { results?: Row[] }, name: string): Artist[] {
  const list: Artist[] = [];
  for (const r of json.results ?? []) {
    const a = list[list.length - 1];
    if (r.wrapperType === 'artist') list.push({ id: Number(r.artistId), name: String(r.artistName ?? ''), about: String(r.primaryGenreName ?? ''), cover: '' });
    else if (a && r.wrapperType === 'collection') {
      const [album] = parseAlbums({ results: [r] });
      a.cover = album.cover;
      a.about = [a.about, `${album.name} (${album.year})`].filter(Boolean).join(' · ');
    }
  }
  return list.filter((a) => a.cover).sort((a, b) => Number(sameName(b.name, name)) - Number(sameName(a.name, name)));
}

export function parseAlbums(json: { results?: Row[] }): Album[] {
  const seen = new Set<string>();
  return (json.results ?? [])
    .filter((r) => r.wrapperType === 'collection')
    .map((r) => ({
      id: Number(r.collectionId),
      name: String(r.collectionName ?? ''),
      year: String(r.releaseDate ?? '').slice(0, 4),
      cover: coverOf(r),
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
export function pickVideo(found: Result[], artist: string, length: number, title = ''): Result | undefined {
  const own = (r: Result) => simple(r.artist.replace(/ - Topic$|VEVO$/i, '')).includes(simple(artist));
  // Videos named after the song come first: otherwise another song by the band with the same length could win.
  // "(Remastered)" and the like are left out of the name, as videos often don't have them.
  const name = simple(title.replace(/\s*[([].*?[)\]]/g, ''));
  const named = found.filter((r) => name && simple(r.title).includes(name));
  const sorted = [...(named.length ? named : found)].sort((a, b) => Number(own(b)) - Number(own(a)));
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
  const al = (...names: string[]) => names.map((name, id): Album => ({ id, name, year: '', cover: '' }));
  const names = (list: Album[]) => list.map((a) => a.name).join();
  console.assert(names(withMissing(al('Fairview', 'Stolen - Single'), [al('Other', 'Fairview', 'X'), al('Stolen', 'Fairview', 'Fear (Demo)')])) === 'Fairview,Stolen - Single,Fear (Demo)', 'the same artist on Deezer fills in');
  console.assert(names(withMissing(al('A'), [al('B', 'C')])) === 'A', 'another artist with that name does not');
  const band = (artistId: number, artistName: string) => ({ wrapperType: 'artist', artistId, artistName, primaryGenreName: 'Metal' });
  const record = { wrapperType: 'collection', collectionName: 'Kite', releaseDate: '1994-08-08', artworkUrl100: 'k/100x100bb.jpg' };
  const bands = parseArtists({ results: [band(1, 'Acid Baths'), record, band(2, 'Acid Bath'), record, band(3, 'Acid Bath')] }, 'acid bath');
  console.assert(bands.map((b) => b.id).join() === '2,1' && bands[0].about === 'Metal · Kite (1994)', 'parseArtists');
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
  console.assert(pickVideo([v('Band - Other Song', 300, 'Band'), v('Band - Dead Eternity (Official)', 340, 'Band')], 'Band', 301, 'Dead Eternity (Remastered)')?.id === 'Band - Dead Eternity (Official)', 'pickVideo name');
  console.assert(artistsIn(['Deicide - A', 'deicide - B', 'Queen – C', 'no artist']).join() === 'Deicide,Queen', 'artistsIn');
  const songs = { results: [{ artistId: 1, artistName: 'Pacha', trackName: 'Pacha Mama' }, { artistId: 2, artistName: 'Other', trackName: 'Dream' }, { artistId: 3, artistName: 'Pacha', trackName: 'Dream' }] };
  console.assert(parseArtistOfSong(songs, 'PACHA', 'Pacha - Dream (Official Video)')?.id === 3, 'the Pacha who has that song');
  console.assert(!parseArtistOfSong(songs, 'Pacha', 'Pacha - Something else'), 'none of them has that song');
  console.assert(parsePicture('<meta property="og:image" content="https://is1-ssl.mzstatic.com/a/b.png/1200x630cw.png">') === 'https://is1-ssl.mzstatic.com/a/b.png/300x300cc.jpg', 'parsePicture');
  const named = [{ id: 1, name: 'Inflamed' }, { id: 2, name: 'In Flames' }] as Artist[];
  console.assert(artistIn(named, 'inflames', [])?.id === 2 && artistIn(named, 'in flams', [v('a', 1, 'In Flames - Topic')])?.id === 2 && !artistIn(named, 'x', []), 'artistIn');
  console.assert(cleanArtist('Queen - Topic') === 'Queen' && cleanArtist('DaftPunkVEVO') === 'DaftPunk', 'cleanArtist');
}
