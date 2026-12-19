import { File, Paths } from 'expo-file-system';

/** How long you listened in one year: in total, per month, and per song. Seconds. */
export type Year = { s: number; months: number[]; songs: Record<string, { title: string; artist: string; s: number }> };
type Data = Record<string, Year>; // by year, "2026"

const store = () => new File(Paths.document, 'listening.json');

function load(): Data {
  try {
    const f = store();
    return f.exists ? JSON.parse(f.textSync()) : {};
  } catch {
    return {}; // a broken file shouldn't stop the app; listening goes on from zero
  }
}

const data = load();
let unsaved = 0;

/** Adds `seconds` of listening to a song, in its year's and month's totals. */
export function add(d: Data, song: { key: string; title: string; artist: string }, seconds: number, at = new Date()) {
  const y = (d[at.getFullYear()] ??= { s: 0, months: Array(12).fill(0), songs: {} });
  y.s += seconds;
  y.months[at.getMonth()] += seconds;
  (y.songs[song.key] ??= { title: song.title, artist: song.artist, s: 0 }).s += seconds;
}

/** Counts music that played; saved every 30 s of it, so closing the app loses at most that. */
export function listen(song: { key: string; title: string; artist: string }, seconds: number) {
  add(data, song, seconds);
  if ((unsaved += seconds) < 30) return;
  unsaved = 0;
  try {
    const f = store();
    if (!f.exists) f.create();
    f.write(JSON.stringify(data));
  } catch {
    // the recap is a nicety: never let it stop a song
  }
}

/** Years with listening, newest first. */
export const years = (d = data) => Object.keys(d).sort().reverse();

export const minutesIn = (year: string, d = data) => Math.floor((d[year]?.s ?? 0) / 60);

/** A year's recap: top songs, top artists (by time) and the month you listened most. */
export function recap(year: string, d = data) {
  const y = d[year] ?? { s: 0, months: Array(12).fill(0), songs: {} };
  const songs = Object.values(y.songs).sort((a, b) => b.s - a.s);
  // One artist however the name is written ("LINKIN PARK", "Linkin Park"); shown as first met.
  const artists = new Map<string, { name: string; s: number }>();
  for (const s of songs) {
    if (!s.artist) continue;
    const a = artists.get(s.artist.toLowerCase()) ?? { name: s.artist, s: 0 };
    a.s += s.s;
    artists.set(s.artist.toLowerCase(), a);
  }
  const byTime = [...artists.values()].sort((a, b) => b.s - a.s);
  const top = Math.max(...y.months);
  return {
    minutes: Math.floor(y.s / 60),
    songCount: songs.length,
    artistCount: byTime.length,
    songs: songs.slice(0, 10),
    artists: byTime.slice(0, 5),
    month: top > 0 ? { index: y.months.indexOf(top), minutes: Math.floor(top / 60) } : null,
  };
}
