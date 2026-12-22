import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput } from 'react-native';

import { getText } from '@/net';
import { C, Sheet } from '@/playlist-ui';

/** A song as the music file of move.ts has it: "Artist - Song" is matched to a song on the phone, or found on YouTube. */
type FileSong = { kind: 'song'; song: { id: string; uri: string; title: string; duration: number } };

const song = (artist: string, title: string, seconds: number): FileSong => ({
  kind: 'song',
  song: { id: '', uri: '', title: artist ? `${artist} - ${title}` : title, duration: seconds },
});

/** What a Spotify link points to: open.spotify.com/playlist/ID?si=…, an album, or spotify:playlist:ID. */
export function spotifyRef(link: string): { kind: 'playlist' | 'album'; id: string } | null {
  const m = /(playlist|album)[/:]([A-Za-z0-9]{22})/.exec(link);
  return m ? { kind: m[1] as 'playlist' | 'album', id: m[2] } : null;
}

/** A playlist's name and songs from Spotify's public embed page: no Spotify account or key needed.
 *  shortcut: that page lists at most 100 songs; a longer playlist needs Spotify's own API (a developer key). */
export function parseSpotify(html: string): { name: string; songs: FileSong[] } {
  const json = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
  let entity: { name?: unknown; trackList?: unknown } | undefined;
  try {
    entity = json ? JSON.parse(json)?.props?.pageProps?.state?.data?.entity : undefined;
  } catch {
    entity = undefined;
  }
  const list = Array.isArray(entity?.trackList) ? (entity.trackList as { title?: unknown; subtitle?: unknown; duration?: unknown }[]) : [];
  const songs = list.flatMap((t): FileSong[] => {
    if (typeof t?.title !== 'string' || !t.title) return [];
    // Several artists are split by a comma and a no-break space; "Earth, Wind & Fire" has an ordinary one.
    const artist = typeof t.subtitle === 'string' ? t.subtitle.split(',\u00a0')[0].trim() : '';
    const duration = typeof t.duration === 'number' ? t.duration / 1000 : 0;
    return [song(artist, t.title, duration)];
  });
  if (!songs.length) throw new Error('Spotify did not show the songs. Check that the playlist is public.');
  return { name: typeof entity?.name === 'string' && entity.name.trim() ? entity.name.trim() : 'From Spotify', songs };
}

/** The playlist as UniPlayer's music file (move.ts), so bringing it in checks and joins it like a file from a friend. */
const asFile = (name: string, songs: FileSong[]) =>
  JSON.stringify({ app: 'UniPlayer', playlists: [{ name, items: songs }], saved: { songs: [], albums: [], artists: [] } });

export const SPOTIFY_MOST = 100; // what Spotify's public page lists at most

export async function spotifyFile(link: string): Promise<{ name: string; text: string; count: number }> {
  const ref = spotifyRef(link);
  if (!ref) throw new Error('This is not a link to a Spotify playlist or album.');
  const { name, songs } = parseSpotify(await getText(`https://open.spotify.com/embed/${ref.kind}/${ref.id}`));
  return { name, text: asFile(name, songs), count: songs.length };
}

/** Rows of a CSV file; quoted fields may hold commas, quotes ("") and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** A playlist exported from Spotify with exportify.app, as UniPlayer's music file; null if the text isn't one.
 *  The file's name is the playlist's ("Road_Trip.csv" → "Road Trip"). */
export function fromCsv(text: string, fileName: string): { name: string; text: string; count: number } | null {
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  const col = (name: string) => head?.findIndex((h) => h.trim().toLowerCase().startsWith(name)) ?? -1;
  const [title, artists, ms] = [col('track name'), col('artist name'), col('duration')];
  if (title < 0 || artists < 0) return null;
  // exportify writes "\," for a comma inside an artist's name and "," between artists: the first artist is kept
  const first = (f = '') => f.replace(/\\,/g, '\u0000').split(',')[0].replace(/\u0000/g, ',').trim();
  const songs = rows.flatMap((r) => (r[title]?.trim() ? [song(first(r[artists]), r[title].trim(), Number(r[ms]) / 1000 || 0)] : []));
  if (!songs.length) throw new Error('There are no songs in this file.');
  const name = fileName.replace(/\.csv$/i, '').replace(/_/g, ' ').trim() || 'From Spotify';
  return { name, text: asFile(name, songs), count: songs.length };
}

if (__DEV__) {
  console.assert(spotifyRef('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc')?.id === '37i9dQZF1DXcBWIGoYBM5M', 'spotifyRef link');
  console.assert(spotifyRef('spotify:album:37i9dQZF1DXcBWIGoYBM5M')?.kind === 'album' && !spotifyRef('https://example.com'), 'spotifyRef');
  const page = (data: object) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: data } } } } })}</script>`;
  const p = parseSpotify(page({ name: 'Mix', trackList: [{ title: 'Here', subtitle: 'A,\u00a0B', duration: 200500 }, { title: 'Sept', subtitle: 'Earth, Wind & Fire', duration: 1000 }, { subtitle: 'no title' }] }));
  console.assert(p.name === 'Mix' && p.songs.length === 2 && p.songs[0].song.title === 'A - Here' && p.songs[0].song.duration === 200.5, 'parseSpotify');
  console.assert(p.songs[1].song.title === 'Earth, Wind & Fire - Sept', 'parseSpotify keeps a band with a comma');
  const csv = '\uFEFF"Track URI","Track Name","Artist Name(s)","Duration (ms)"\r\n"x","Sept, ""live""","Earth\\, Wind & Fire,Guest","215000"\r\n"y","Line\nTwo","Queen","1000"\r\n';
  const c = fromCsv(csv, 'Road_Trip.csv');
  const cs = c && (JSON.parse(c.text).playlists[0].items as FileSong[]).map((i) => i.song);
  console.assert(c?.name === 'Road Trip' && c.count === 2 && cs?.[0].title === 'Earth, Wind & Fire - Sept, "live"' && cs[0].duration === 215 && cs[1].title === 'Queen - Line\nTwo', 'fromCsv');
  console.assert(fromCsv('{"app":"UniPlayer"}', 'x.json') === null, 'fromCsv: not a csv');
}

/** Paste a Spotify link; the playlist becomes one of yours. */
export function SpotifySheet({ onBring, onWhole, onClose }: { onBring: (link: string) => Promise<void>; onWhole: () => void; onClose: () => void }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function bring() {
    setBusy(true);
    setProblem('');
    try {
      await onBring(link.trim());
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading}>Bring in a Spotify playlist</Text>
      <Text style={styles.sub}>In Spotify: ⋯ on the playlist → Share → Copy link. Then paste it here.</Text>
      <TextInput
        style={styles.input}
        value={link}
        onChangeText={setLink}
        placeholder="https://open.spotify.com/playlist/…"
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={bring}
      />
      {!!problem && <Text style={styles.problem}>{problem}</Text>}
      <Pressable onPress={bring} disabled={busy || !link.trim()} style={[styles.button, (busy || !link.trim()) && styles.dim]} accessibilityRole="button">
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Bring it in</Text>}
      </Pressable>
      <Text style={styles.sub}>Songs you have on the phone are used; the others play from YouTube. Up to {SPOTIFY_MOST} songs.</Text>
      <Pressable onPress={onWhole} style={styles.whole} accessibilityRole="button">
        <Text style={styles.wholeText}>More than {SPOTIFY_MOST} songs? Get the whole playlist</Text>
        <Text style={styles.sub}>Log in with Spotify on exportify.app and tap Export next to the playlist.</Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heading: { color: C.text, fontSize: 18, fontWeight: '700', paddingTop: 12 },
  sub: { color: C.muted, fontSize: 13, paddingVertical: 8 },
  input: { backgroundColor: C.surface, color: C.text, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, marginTop: 4 },
  problem: { color: C.bad, fontSize: 14, paddingTop: 8 },
  button: { backgroundColor: C.accent, borderRadius: 24, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  dim: { opacity: 0.5 },
  whole: { paddingTop: 8 },
  wholeText: { color: C.accent, fontSize: 15, fontWeight: '700' },
});
