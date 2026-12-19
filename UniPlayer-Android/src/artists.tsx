import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { albumsOf, artistsLike, sameName, tracksOf, type Album, type Artist, type Track } from '@/discography';
import { formatTime } from '@/library';
import { Art, C } from '@/playlist-ui';

export const trackKey = (t: Track) => `${t.artist}|${t.title}`;

type View_ =
  | { kind: 'home' }
  | { kind: 'artist'; artist: string; albums: Album[] }
  | { kind: 'album'; artist: string; albums: Album[]; album: Album; tracks: Track[] };

/** The Artists tab: find an artist, see their albums, open one and play its songs. */
export function Artists({
  suggestions, request, onRequested, status, playing, onPlay, onMore, onSaveAll,
}: {
  suggestions: string[]; // artists found in your songs
  request: { name: string; n: number } | null; // "open this artist", from a tap elsewhere
  onRequested: () => void; // it was taken up, so coming back here later doesn't open it again
  status: Record<string, string>; // per track, e.g. "Finding…"
  playing: string | null; // trackKey of the song playing now
  onPlay: (tracks: Track[], index: number) => void;
  onMore: (t: Track) => void; // long press: play next, queue, add to a playlist
  onSaveAll: (tracks: Track[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState<View_>({ kind: 'home' });
  const [matches, setMatches] = useState<Artist[] | null>(null); // the artists found, to pick one from
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');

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

  /** Lists the artists with this name to pick from. `direct` (a tap on a name) opens it if only one is called that. */
  function findArtist(name: string, direct: boolean) {
    if (!name.trim()) return;
    look(`Looking up ${name}…`, artistsLike(name.trim()), (found) => {
      const same = found.filter((a) => sameName(a.name, name));
      if (direct && same.length === 1) return openArtist(same[0]);
      setMatches(found);
      setView({ kind: 'home' });
    });
  }

  function openArtist(a: Artist) {
    look(`Opening ${a.name}…`, albumsOf(a.id), (albums) => setView({ kind: 'artist', artist: a.name, albums }));
  }

  function openAlbum(album: Album) {
    if (view.kind === 'home') return;
    look(`Opening ${album.name}…`, tracksOf(album.id), (tracks) =>
      setView({ kind: 'album', artist: view.artist, albums: view.albums, album, tracks }),
    );
  }

  function back() {
    if (view.kind === 'album') setView({ kind: 'artist', artist: view.artist, albums: view.albums });
    else if (view.kind === 'artist') setView({ kind: 'home' });
    else setMatches(null);
  }

  // A tap on an artist's name elsewhere opens them here.
  useEffect(() => {
    if (!request) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the tap happened outside this screen; this answers it
    findArtist(request.name, true);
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

  const status_ = (loading || error) && (
    <View style={styles.note}>
      {!!loading && <ActivityIndicator color={C.accent} />}
      <Text style={[styles.muted, !!error && { color: C.bad }]}>{loading || error}</Text>
    </View>
  );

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
            ListHeaderComponent={<Text style={styles.section}>WHICH ONE?</Text>}
            renderItem={({ item }) => (
              <Pressable onPress={() => openArtist(item)} style={styles.row}>
                <Art name={item.name} cover={item.cover} mine size={52} />
                <View style={styles.grow}>
                  <Text style={styles.text} numberOfLines={1}>{item.name}</Text>
                  <Text style={styles.muted} numberOfLines={1}>{item.about}</Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            )}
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
                <Art name={item} mine size={44} />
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
      <Text style={styles.backText}>‹  {view.kind === 'album' ? view.artist : 'Artists'}</Text>
    </Pressable>
  );

  if (view.kind === 'artist') {
    return (
      <View style={styles.grow}>
        {top}
        <Text style={styles.title}>{view.artist}</Text>
        <Text style={[styles.muted, styles.pad]}>{view.albums.length === 1 ? '1 album' : `${view.albums.length} albums`}</Text>
        {status_}
        <FlatList
          data={view.albums}
          keyExtractor={(a) => String(a.id)}
          numColumns={2}
          columnWrapperStyle={styles.columns}
          contentContainerStyle={styles.grid}
          renderItem={({ item }) => (
            <Pressable onPress={() => openAlbum(item)} style={styles.card}>
              <Image source={{ uri: item.cover }} style={styles.cover} contentFit="cover" transition={150} />
              <Text style={styles.text} numberOfLines={2}>{item.name}</Text>
              <Text style={styles.muted}>{item.year}</Text>
            </Pressable>
          )}
        />
      </View>
    );
  }

  return (
    <View style={styles.grow}>
      {top}
      {status_}
      <FlatList
        data={view.tracks}
        keyExtractor={(t, i) => `${i}:${t.title}`}
        ListHeaderComponent={
          <View style={styles.albumHead}>
            <Image source={{ uri: view.album.cover }} style={styles.albumCover} contentFit="cover" />
            <View style={styles.grow}>
              <Text style={styles.kind}>ALBUM</Text>
              <Text style={styles.albumName} numberOfLines={3}>{view.album.name}</Text>
              <Text style={styles.muted}>{`${view.artist} · ${view.album.year} · ${view.tracks.length} songs`}</Text>
              <View style={styles.albumButtons}>
                <Pressable onPress={() => onPlay(view.tracks, 0)} style={styles.play} disabled={!view.tracks.length}>
                  <Text style={styles.playText}>▶  Play</Text>
                </Pressable>
                <Pressable onPress={() => onSaveAll(view.tracks)} style={[styles.play, styles.save]} disabled={!view.tracks.length} accessibilityLabel="Save the whole album to the phone">
                  <Text style={styles.playText}>⤓  Save</Text>
                </Pressable>
              </View>
            </View>
          </View>
        }
        renderItem={({ item, index }) => (
          <Pressable onPress={() => onPlay(view.tracks, index)} onLongPress={() => onMore(item)} style={[styles.row, playing === trackKey(item) && styles.rowOn]}>
            <Text style={styles.number}>{item.number}</Text>
            <View style={styles.grow}>
              <Text style={styles.text} numberOfLines={1}>{item.title}</Text>
              {!!status[trackKey(item)] && <Text style={styles.muted}>{status[trackKey(item)]}</Text>}
            </View>
            <Text style={styles.muted}>{formatTime(item.duration)}</Text>
          </Pressable>
        )}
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
  title: { color: C.text, fontSize: 26, fontWeight: '700', paddingHorizontal: 16 },
  grid: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 16 },
  columns: { gap: 12 },
  card: { flex: 1, maxWidth: '50%', paddingHorizontal: 4, paddingBottom: 16, gap: 4 },
  cover: { width: '100%', aspectRatio: 1, borderRadius: 10, backgroundColor: C.surface, marginBottom: 4 },
  albumHead: { flexDirection: 'row', gap: 16, padding: 16, alignItems: 'center' },
  albumCover: { width: 120, height: 120, borderRadius: 10, backgroundColor: C.surface },
  kind: { color: C.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  albumName: { color: C.text, fontSize: 20, fontWeight: '700' },
  play: { alignSelf: 'flex-start', backgroundColor: C.accent, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8, marginTop: 10 },
  albumButtons: { flexDirection: 'row', gap: 8 },
  save: { backgroundColor: C.hover },
  playText: { color: C.text, fontSize: 14, fontWeight: '600' },
  number: { color: C.muted, fontSize: 13, width: 22, textAlign: 'right' },
});
