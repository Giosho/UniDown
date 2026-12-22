import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { accountPage, accountsLike, accountTracks, type Page } from '@/accounts';
import { albumsOf, artistOfSong, artistsLike, cleanArtist, deezerTracks, pictureOf, sameName, tracksOf, type Album, type Artist, type Track } from '@/discography';
import { formatTime } from '@/library';
import { flipTheirs, loadNotTheirs } from '@/not-theirs';
import type { Result } from '@/online';
import { Art, C, SaveMark } from '@/playlist-ui';
import { isSaved, type Saved, type SavedAlbum } from '@/saved';

export const trackKey = (t: Track) => `${t.artist}|${t.title}`;

type View_ =
  | { kind: 'home' }
  | { kind: 'artist'; artist: Artist; albums: Album[]; songs: Track[] }
  | { kind: 'album'; artist: Artist; albums: Album[]; songs: Track[]; album: Album; tracks: Track[]; listed?: boolean }; // listed: opened from the list of artists, so back goes there

/** "Open this", from a tap elsewhere: an artist by name, the account a video is from, or an artist or album you saved. */
export type Request = { name: string } | { video: Result } | { artist: Artist } | { album: SavedAlbum };

// Apple's catalog knows most artists; YouTube's accounts (their ids are text) cover the rest.
const pageOf = async (a: Artist): Promise<Page> =>
  typeof a.id === 'string' ? accountPage(a.id, a.name) : { albums: await albumsOf(a.id, a.name), songs: [], cover: '' };
const songsOf = (a: Album) => (typeof a.id === 'number' ? tracksOf(a.id) : a.id.startsWith('deezer:') ? deezerTracks(a.id) : accountTracks(a.id));

/** The artists with this name, then the YouTube accounts. `direct` (a tap on a name): just the artist, if only one is called that. */
async function everyoneCalled(name: string, direct: boolean): Promise<Artist[]> {
  const youtube = accountsLike(name).catch((): Artist[] => []);
  let artists: Artist[] = [];
  let failed: unknown;
  try {
    artists = await artistsLike(name);
  } catch (e) {
    failed = e;
  }
  const same = artists.filter((a) => sameName(a.name, name));
  if (direct && same.length === 1) return same;
  const all = [...artists, ...(await youtube)];
  if (!all.length) throw failed ?? new Error(`No artist called "${name}" was found.`);
  return all;
}

/** The Artists tab: find an artist, see their albums, open one and play its songs. */
export function Artists({
  suggestions, request, onRequested, onLeave, saved, onSaveArtist, onSaveAlbum, onSaveSong, status, playing, onPlay, onMore, onDownload,
}: {
  suggestions: string[]; // artists found in your songs
  request: Request | null;
  onRequested: () => void; // it was taken up, so coming back here later doesn't open it again
  onLeave: () => void; // back from something saved: to where it was tapped
  saved: Saved;
  onSaveArtist: (a: Artist) => void; // or take it out again
  onSaveAlbum: (a: SavedAlbum) => void;
  onSaveSong: (t: Track) => void;
  status: Record<string, string>; // per track, e.g. "Finding…"
  playing: string | null; // trackKey of the song playing now
  onPlay: (tracks: Track[], index: number) => void;
  onMore: (t: Track) => void; // long press: play next, queue, add to a playlist
  onDownload: (tracks: Track[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View_>({ kind: 'home' });
  const [entry, setEntry] = useState<'artist' | 'album' | null>(null); // the page something saved opened on; back leaves from it
  const [matches, setMatches] = useState<Artist[] | null>(null); // the artists found, to pick one from
  const [best, setBest] = useState<{ id: Artist['id']; page?: Page }>(); // the albums of the first one found, shown in that list
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [notTheirs, setNotTheirs] = useState(loadNotTheirs);
  const [sorting, setSorting] = useState<Artist['id']>(); // the artist whose albums you are taking out
  const isTheirs = (artist: Artist, a: Album) => !notTheirs[artist.id]?.includes(a.id);

  const latest = useRef(0);
  /** Shows "what" while a lookup runs, then its result or error; nothing if another one was started meanwhile. */
  async function look<T>(what: string, work: Promise<T>, show: (found: T) => void) {
    const n = ++latest.current;
    setError('');
    setLoading(what);
    try {
      const found = await work;
      if (n !== latest.current) return;
      setLoading('');
      show(found);
    } catch (e) {
      if (n !== latest.current) return;
      setLoading('');
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Lists the artists with this name to pick from. `direct` (a tap on a name) opens it if there is only one. */
  function findArtist(name: string, direct: boolean) {
    if (!name.trim()) return;
    look(`Looking up ${name}…`, everyoneCalled(name.trim(), direct), (found) => {
      if (direct && found.length === 1) return openArtist(found[0]);
      setMatches(found);
      setEntry(null);
      setView({ kind: 'home' });
      const { id } = found[0];
      setBest({ id });
      // Without them the list still works, and opening the artist shows what went wrong.
      pageOf(found[0]).then((page) => setBest((b) => (b?.id === id ? { id, page } : b)), () => setBest((b) => (b?.id === id ? undefined : b)));
      for (const a of found) withPicture(a, (cover) => setMatches((m) => m && m.map((x) => (x.id === a.id ? { ...x, cover } : x))));
    });
  }

  /** Puts an artist's own picture in place of the album cover they come with, once it is found. */
  function withPicture(a: Artist, show: (cover: string) => void) {
    if (typeof a.id === 'number') pictureOf(a.id).then((cover) => cover && show(cover));
  }

  function openArtist(a: Artist) {
    look(`Opening ${a.name}…`, pageOf(a), ({ albums, songs, cover }) => {
      setView({ kind: 'artist', artist: { ...a, cover: cover || a.cover }, albums, songs });
      withPicture(a, (found) => setView((v) => (v.kind !== 'home' && v.artist.id === a.id ? { ...v, artist: { ...v.artist, cover: found } } : v)));
    });
  }

  /** Opens the one a video is from: the artist who has that song in the catalog, else the YouTube account itself. */
  function openAccount(r: Result) {
    const name = cleanArtist(r.artist);
    if (!r.channel) return findArtist(name, true);
    const account = { id: r.channel, name, about: 'YouTube', cover: '' };
    look(`Looking up ${name}…`, artistOfSong(name, r.title).catch(() => undefined), (artist) => openArtist(artist ?? account));
  }

  function openAlbum(album: Album) {
    if (view.kind === 'home') return;
    look(`Opening ${album.name}…`, songsOf(album), (tracks) => setView({ ...view, kind: 'album', album, tracks }));
  }

  /** Opens an album of the first artist in the list, without their page in between. */
  function openListed(artist: Artist, { albums, songs }: Page, album: Album) {
    look(`Opening ${album.name}…`, songsOf(album), (tracks) => setView({ kind: 'album', artist, albums, songs, album, tracks, listed: true }));
  }

  function back() {
    if (view.kind === 'album' && view.listed) setView({ kind: 'home' });
    else if (view.kind === entry) onLeave();
    else if (view.kind === 'album') setView({ kind: 'artist', artist: view.artist, albums: view.albums, songs: view.songs });
    else if (view.kind === 'artist') setView({ kind: 'home' });
    else setMatches(null);
  }

  // A tap elsewhere opens its artist or album here. Something saved shows at once and is filled in when its
  // albums or songs arrive, so it can be looked at (and taken out) without a connection too.
  useEffect(() => {
    if (!request) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the tap happened outside this screen; this answers it */
    if ('name' in request) {
      setEntry(null);
      findArtist(request.name, true);
    } else if ('video' in request) {
      setEntry(null);
      openAccount(request.video);
    } else if ('artist' in request) {
      setEntry('artist');
      setView({ kind: 'artist', artist: request.artist, albums: [], songs: [] });
      openArtist(request.artist);
    } else {
      const { album } = request;
      const page = { kind: 'album' as const, artist: album.by, albums: [], songs: [], album, tracks: [] };
      setEntry('album');
      setView(page);
      look(`Opening ${album.name}…`, songsOf(album), (tracks) => setView({ ...page, tracks }));
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    onRequested();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new tap looks one up
  }, [request]);

  // The phone's back gesture goes back a page here before it leaves the app.
  useEffect(() => {
    if (view.kind === 'home' && !matches) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  });

  const status_ = !!(loading || error) && (
    <View style={styles.note}>
      {!!loading && <ActivityIndicator color={C.accent} />}
      <Text style={[styles.muted, !!error && { color: C.bad }]}>{loading || error}</Text>
    </View>
  );

  const bestAlbums = (artist: Artist, page: Page) => {
    const albums = page.albums.filter((a) => isTheirs(artist, a));
    return albums.length > 0 && (
      <FlatList
        horizontal
        data={albums}
        keyExtractor={(a) => String(a.id)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
        renderItem={({ item }) => (
          <Pressable onPress={() => openListed(artist, page, item)} style={styles.stripCard} accessibilityLabel={`Open ${item.name}`}>
            <Image source={{ uri: item.cover }} style={styles.cover} contentFit="cover" transition={150} />
            <Text style={styles.text} numberOfLines={1}>{item.name}</Text>
            <Text style={styles.muted}>{item.year}</Text>
          </Pressable>
        )}
      />
    );
  };

  if (view.kind === 'home') {
    return (
      <View style={styles.grow}>
        <View style={styles.pad}>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setQuery('')} // opening the bar starts a new search
            onSubmitEditing={() => findArtist(query, false)}
            placeholder="Find an artist, e.g. Deicide"
            placeholderTextColor={C.muted}
            returnKeyType="search"
          />
        </View>
        {status_}
        {matches ? (
          <FlatList
            data={matches}
            keyExtractor={(a) => String(a.id)}
            renderItem={({ item, index }) => {
              const youtube = typeof item.id === 'string';
              const first = index === 0 || (youtube && typeof matches[index - 1].id !== 'string');
              return (
                <>
                  {first && <Text style={styles.section}>{youtube ? 'ON YOUTUBE' : 'WHICH ONE?'}</Text>}
                  <Pressable onPress={() => openArtist(item)} style={styles.row}>
                    <Art name={item.name} cover={item.cover} mine round size={52} />
                    <View style={styles.grow}>
                      <Text style={styles.text} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.muted} numberOfLines={1}>{notTheirs[item.id]?.length ? item.about.split(' · ')[0] : item.about}</Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                  {index === 0 && best?.id === item.id && (best.page ? bestAlbums(item, best.page) : <ActivityIndicator color={C.accent} style={styles.waiting} />)}
                </>
              );
            }}
          />
        ) : (
          <FlatList
            data={suggestions}
            keyExtractor={(a) => a}
            ListHeaderComponent={suggestions.length ? <Text style={styles.section}>FROM YOUR MUSIC</Text> : undefined}
            ListEmptyComponent={
              <Text style={[styles.muted, styles.empty]}>
                Type an artist above to see their albums.{'\n\n'}You can also tap an artist&apos;s name in search results.
              </Text>
            }
            renderItem={({ item }) => (
              <Pressable onPress={() => findArtist(item, true)} style={styles.row}>
                <Art name={item} mine round size={44} />
                <Text style={styles.text} numberOfLines={1}>{item}</Text>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            )}
          />
        )}
      </View>
    );
  }

  const top = (
    <Pressable onPress={back} style={styles.back} hitSlop={8} accessibilityLabel="Back">
      <Text style={styles.backText}>‹  {view.kind === entry ? 'Back' : view.kind === 'album' && !view.listed ? view.artist.name : 'Artists'}</Text>
    </Pressable>
  );

  /** Keeps the artist or album in the Library, or takes it out; nothing is downloaded. */
  const saveButton = (on: boolean, what: string, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      style={[styles.play, styles.quiet]}
      accessibilityLabel={on ? `Remove ${what} from your library` : `Save ${what} to your library`}
      accessibilityState={{ selected: on }}>
      <Text style={styles.playText}>{on ? '✓  Saved' : '＋  Save'}</Text>
    </Pressable>
  );

  const songRow = (tracks: Track[], index: number) => {
    const t = tracks[index];
    return (
      <Pressable onPress={() => onPlay(tracks, index)} onLongPress={() => onMore(t)} style={[styles.row, playing === trackKey(t) && styles.rowOn]}>
        <Text style={styles.number}>{t.number}</Text>
        <View style={styles.grow}>
          <Text style={styles.text} numberOfLines={1}>{t.title}</Text>
          {!!status[trackKey(t)] && <Text style={styles.muted}>{status[trackKey(t)]}</Text>}
        </View>
        <Text style={styles.muted}>{formatTime(t.duration)}</Text>
        <SaveMark title={t.title} on={isSaved(saved.songs, { kind: 'track', t })} onPress={() => onSaveSong(t)} />
      </Pressable>
    );
  };

  if (view.kind === 'artist') {
    const { artist, songs } = view;
    const editing = sorting === artist.id;
    const theirs = view.albums.filter((a) => isTheirs(artist, a));
    const albums = editing ? view.albums : theirs;
    const count = (n: number, what: string) => n > 0 && `${n} ${what}${n === 1 ? '' : 's'}`;
    // One list, so a long one stays fast: the albums two in a row, then the songs by their place.
    const rows: (Album[] | number)[] = [];
    for (let i = 0; i < albums.length; i += 2) rows.push(albums.slice(i, i + 2));
    rows.push(...songs.keys());
    return (
      <View style={styles.grow}>
        {top}
        <View style={styles.artistHead}>
          <Art name={artist.name} cover={artist.cover} mine round size={96} />
          <View style={styles.grow}>
            <Text style={styles.title} numberOfLines={2}>{artist.name}</Text>
            <Text style={styles.muted}>{[count(theirs.length, 'album'), count(songs.length, 'song')].filter(Boolean).join(' · ')}</Text>
            {saveButton(isSaved(saved.artists, artist), artist.name, () => onSaveArtist(artist))}
          </View>
        </View>
        {status_}
        {editing && (
          <View style={styles.note}>
            <Text style={[styles.text, styles.grow]}>Tap the albums that are from another band called {artist.name}.</Text>
            <Pressable onPress={() => setSorting(undefined)} style={styles.play} accessibilityRole="button">
              <Text style={styles.playText}>Done</Text>
            </Pressable>
          </View>
        )}
        <FlatList
          data={rows}
          keyExtractor={(r) => (typeof r === 'number' ? `${r}` : `album:${r[0].id}`)}
          contentContainerStyle={styles.grid}
          ListFooterComponent={
            loading || editing ? undefined : (
              <>
                {view.albums.length > 0 && (
                  <Text style={[styles.link, styles.others]} accessibilityRole="button" onPress={() => setSorting(artist.id)}>
                    {theirs.length < view.albums.length ? `${view.albums.length - theirs.length} from another ${artist.name} left out. Change` : 'Albums from another band here? Take them out'}
                  </Text>
                )}
                <Text style={[styles.link, styles.others]} accessibilityRole="link" onPress={() => findArtist(artist.name, false)}>
                  Not the right one? See others called {artist.name}
                </Text>
              </>
            )
          }
          renderItem={({ item }) =>
            typeof item === 'number' ? (
              <>
                {item === 0 && <Text style={styles.section}>SONGS</Text>}
                {songRow(songs, item)}
              </>
            ) : (
              <View style={styles.columns}>
                {item.map((a) => (
                  <Pressable
                    key={a.id}
                    onPress={() => (editing ? setNotTheirs(flipTheirs(notTheirs, artist, a)) : openAlbum(a))}
                    style={[styles.card, !isTheirs(artist, a) && styles.out]}
                    accessibilityState={editing ? { selected: !isTheirs(artist, a) } : undefined}>
                    <Image source={{ uri: a.cover }} style={styles.cover} contentFit="cover" transition={150} />
                    <Text style={styles.text} numberOfLines={2}>{a.name}</Text>
                    <Text style={styles.muted}>{isTheirs(artist, a) ? a.year : 'Another band'}</Text>
                  </Pressable>
                ))}
              </View>
            )
          }
        />
      </View>
    );
  }

  const { album, artist } = view;
  return (
    <View style={styles.grow}>
      {top}
      {status_}
      <FlatList
        data={view.tracks}
        keyExtractor={(t, i) => `${i}:${t.title}`}
        ListHeaderComponent={
          <View style={styles.albumHead}>
            <Image source={{ uri: album.cover }} style={styles.albumCover} contentFit="cover" />
            <View>
              <Text style={styles.kind}>ALBUM</Text>
              <Text style={styles.albumName} numberOfLines={3}>{album.name}</Text>
              <Text style={styles.muted}>
                <Text
                  style={styles.link}
                  accessibilityRole="link"
                  onPress={() => {
                    if (entry) setEntry('artist');
                    openArtist(artist);
                  }}>
                  {artist.name}
                </Text>
                {['', album.year, view.tracks.length > 0 && `${view.tracks.length} song${view.tracks.length === 1 ? '' : 's'}`].filter((x, i) => !i || x).join(' · ')}
              </Text>
              <View style={styles.albumButtons}>
                <Pressable onPress={() => onPlay(view.tracks, 0)} style={styles.play} disabled={!view.tracks.length}>
                  <Text style={styles.playText}>▶  Play</Text>
                </Pressable>
                {saveButton(isSaved(saved.albums, album), album.name, () => onSaveAlbum({ ...album, by: artist }))}
                <Pressable onPress={() => onDownload(view.tracks)} style={[styles.play, styles.quiet]} disabled={!view.tracks.length} accessibilityLabel="Download the whole album to the phone">
                  <Text style={styles.playText}>⤓  Download</Text>
                </Pressable>
              </View>
            </View>
          </View>
        }
        renderItem={({ index }) => songRow(view.tracks, index)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  pad: { paddingHorizontal: 16 },
  text: { color: C.text, fontSize: 15, flexShrink: 1 },
  muted: { color: C.muted, fontSize: 13 },
  empty: { textAlign: 'center', padding: 32 },
  input: { backgroundColor: C.surface, color: C.text, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, marginBottom: 8 },
  note: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  section: { color: C.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1, paddingHorizontal: 16, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10 },
  rowOn: { backgroundColor: C.surface },
  chevron: { color: C.muted, fontSize: 24, marginLeft: 'auto' },
  back: { paddingHorizontal: 16, paddingVertical: 6 },
  backText: { color: C.accent, fontSize: 16, fontWeight: '600' },
  artistHead: { flexDirection: 'row', gap: 16, padding: 16, alignItems: 'center' },
  title: { color: C.text, fontSize: 26, fontWeight: '700' },
  grid: { paddingTop: 8, paddingBottom: 16 },
  columns: { flexDirection: 'row', gap: 12, paddingHorizontal: 12 },
  strip: { gap: 12, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16 },
  stripCard: { width: 124, gap: 2 },
  waiting: { height: 192 }, // as high as the albums, so the list doesn't jump
  others: { textAlign: 'center', padding: 16 },
  card: { flex: 1, maxWidth: '50%', paddingHorizontal: 4, paddingBottom: 16, gap: 4 },
  out: { opacity: 0.35 },
  cover: { width: '100%', aspectRatio: 1, borderRadius: 10, backgroundColor: C.surface, marginBottom: 4 },
  albumHead: { gap: 14, padding: 16, paddingTop: 4 },
  albumCover: { width: 190, height: 190, alignSelf: 'center', borderRadius: 8, backgroundColor: C.surface },
  kind: { color: C.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  albumName: { color: C.text, fontSize: 24, fontWeight: '800' },
  play: { alignSelf: 'flex-start', backgroundColor: C.accent, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8, marginTop: 10 },
  albumButtons: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  link: { color: C.accent, fontWeight: '600' },
  quiet: { backgroundColor: C.hover },
  playText: { color: C.text, fontSize: 14, fontWeight: '600' },
  number: { color: C.muted, fontSize: 13, width: 22, textAlign: 'right' },
});
