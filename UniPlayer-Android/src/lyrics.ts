/** Lyrics from LRCLIB (free, no key), timed line by line when it has them. */
export type Line = { time: number; text: string };
export type Lyrics = { lines: Line[]; synced: boolean };

const cache = new Map<string, Promise<Lyrics | null>>();

export function lyricsFor(artist: string, title: string, duration: number): Promise<Lyrics | null> {
  const song = cleanTitle(title, artist);
  const key = `${artist}|${song}`.toLowerCase();
  let p = cache.get(key);
  if (!p) {
    p = fetchLyrics(artist, song, duration);
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

async function fetchLyrics(artist: string, song: string, duration: number): Promise<Lyrics | null> {
  const q = new URLSearchParams(artist ? { track_name: song, artist_name: artist } : { q: song });
  const r = await fetch(`https://lrclib.net/api/search?${q}`);
  if (!r.ok) throw new Error(`Lyrics site answered ${r.status}`);
  type Hit = { duration?: number; syncedLyrics?: string | null; plainLyrics?: string | null };
  const hits: Hit[] = await r.json();
  // The closest length first, so a live or extended version doesn't win.
  const close = (h: Hit) => Math.abs((h.duration ?? 0) - duration);
  const best = hits.filter((h) => h.syncedLyrics).sort((a, b) => close(a) - close(b))[0] ?? hits.find((h) => h.plainLyrics);
  if (!best) return null;
  if (best.syncedLyrics) return { lines: parseLrc(best.syncedLyrics), synced: true };
  return { lines: (best.plainLyrics ?? '').split('\n').map((text) => ({ time: 0, text })), synced: false };
}

/** "Deicide - Dead by Dawn (Official Video) [HD]" → "Dead by Dawn". */
export function cleanTitle(title: string, artist: string): string {
  let t = title.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s*\|.*$/, '');
  const dash = /^(.{1,60}?)\s+[-–—]\s+(.+)$/.exec(t);
  if (dash && (!artist || dash[1].toLowerCase().includes(artist.toLowerCase()) || artist.toLowerCase().includes(dash[1].toLowerCase()))) t = dash[2];
  return t.replace(/\s+(official|lyrics?|audio|video|hd|hq)\b.*$/i, '').trim() || title;
}

export function parseLrc(lrc: string): Line[] {
  const lines: Line[] = [];
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text });
  }
  return lines.sort((a, b) => a.time - b.time);
}

/** The line being sung at `t` seconds, or -1 before the first. */
export function lineAt(lines: Line[], t: number): number {
  let at = -1;
  for (let i = 0; i < lines.length && lines[i].time <= t; i++) at = i;
  return at;
}

if (__DEV__) {
  const l = parseLrc('[00:01.50] One\n[00:10.00]Two\n[01:02.25][01:30.00] Chorus\n');
  console.assert(l.length === 4 && l[0].time === 1.5 && l[2].time === 62.25 && l[3].text === 'Chorus', 'parseLrc');
  console.assert(lineAt(l, 0) === -1 && lineAt(l, 11) === 1 && lineAt(l, 100) === 3, 'lineAt');
  console.assert(cleanTitle('Deicide - Dead by Dawn (Official Video) [HD]', 'Deicide') === 'Dead by Dawn', 'cleanTitle');
  console.assert(cleanTitle('Dead by Dawn', '') === 'Dead by Dawn', 'cleanTitle plain');
}
