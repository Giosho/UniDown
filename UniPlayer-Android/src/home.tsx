import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Alert, FlatList, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { minutesIn } from '@/listening';
import { Art, C } from '@/playlist-ui';
import { itemTitle, type Item } from '@/queue';
import type { Request } from '@/artists';
import type { Saved } from '@/saved';
import { stepOut } from '@/quiet';

export type Section = 'home' | 'search' | 'library';

const TABS = [
  { key: 'home', label: 'Home', icon: { ios: 'house.fill', android: 'home', web: 'home' } },
  { key: 'search', label: 'Search', icon: { ios: 'magnifyingglass', android: 'search', web: 'search' } },
  { key: 'library', label: 'Library', icon: { ios: 'music.note.list', android: 'library_music', web: 'library_music' } },
] as const;

/** The bottom tab bar; it also keeps clear of the phone's own navigation bar. */
export function TabBar({ section, onChange }: { section: Section; onChange: (s: Section) => void }) {
  return (
    <SafeAreaView edges={['bottom']} style={styles.bar}>
      {TABS.map((t) => {
        const on = section === t.key;
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: on }}>
            <SymbolView name={t.icon} size={26} tintColor={on ? C.text : C.muted} />
            <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </SafeAreaView>
  );
}

export type Shelf = { key: string; name: string; kind: 'FOLDER' | 'PLAYLIST' | 'HISTORY' | 'SAVED'; rows: Item[]; cover?: string; mine?: unknown };

type Card = { key: string; name: string; sub: string; cover?: string; mine: boolean; round?: boolean; open: () => void };

/** The Home tab: what you played lately, your playlists and what you saved, as rows of cards (like a streaming app's home). */
export function Home({ views, saved, onSaved, thumbOf, onPlay, onOpen, onRecap, onSend, onReceive, onSpotify }: {
  views: Shelf[];
  saved: Saved;
  onSaved: (r: Request) => void;
  thumbOf: (i: Item) => string | undefined;
  onPlay: (rows: Item[], i: number) => void;
  onOpen: (key: string) => void;
  onRecap: () => void;
  onSend: () => void;
  onReceive: () => void;
  onSpotify: () => void;
}) {
  const recent = views.find((v) => v.key === 'history:Recently played')?.rows ?? [];
  const most = views.find((v) => v.key === 'history:Most played')?.rows ?? [];
  const savedSongs = views.find((v) => v.kind === 'SAVED')?.rows ?? [];
  const playlists = views.filter((v) => v.kind === 'PLAYLIST');
  const folders = views.filter((v) => v.kind === 'FOLDER');
  const year = String(new Date().getFullYear());
  const minutes = minutesIn(year);

  const songs = (title: string, rows: Item[]) =>
    rows.length > 0 && (
      <View style={styles.shelf}>
        <Text style={styles.heading}>{title}</Text>
        <FlatList
          horizontal
          data={rows.slice(0, 30)}
          keyExtractor={(it, i) => `${i}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.cards}
          renderItem={({ item, index }) => {
            const thumb = thumbOf(item);
            return (
              <Pressable onPress={() => onPlay(rows, index)} style={styles.card} accessibilityLabel={`Play ${itemTitle(item)}`}>
                {thumb ? <Image source={{ uri: thumb }} style={styles.art} contentFit="cover" /> : <Art name={itemTitle(item)} mine size={ART} />}
                <Text style={styles.name} numberOfLines={2}>{itemTitle(item)}</Text>
              </Pressable>
            );
          }}
        />
      </View>
    );

  const list = (v: Shelf): Card => ({ key: v.key, name: v.name, sub: `${v.rows.length} ${v.rows.length === 1 ? 'song' : 'songs'}`, cover: v.cover, mine: !!v.mine, open: () => onOpen(v.key) });

  const albums = saved.albums.map((a): Card => ({ key: `album:${a.id}`, name: a.name, sub: a.by.name, cover: a.cover, mine: true, open: () => onSaved({ album: a }) }));
  const artists = saved.artists.map((a): Card => ({ key: `artist:${a.id}`, name: a.name, sub: '', cover: a.cover, mine: true, round: true, open: () => onSaved({ artist: a }) }));
  // The shortcuts at the top, two beside each other.
  const quick = [...views.filter((v) => v.key === 'saved:songs' || v.key === 'folder:All songs').filter((v) => v.rows.length).map(list), ...playlists.map(list), ...albums, ...artists].slice(0, 6);

  const cards = (title: string, shelf: Card[]) =>
    shelf.length > 0 && (
      <View style={styles.shelf}>
        <Text style={styles.heading}>{title}</Text>
        <FlatList
          horizontal
          data={shelf}
          keyExtractor={(v) => v.key}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.cards}
          renderItem={({ item }) => (
            <Pressable onPress={item.open} style={styles.card} accessibilityLabel={`Open ${item.name}`}>
              <Art name={item.name} cover={item.cover} mine={item.mine} round={item.round} size={ART} />
              <Text style={[styles.name, item.round && styles.center]} numberOfLines={1}>{item.name}</Text>
              {!!item.sub && <Text style={styles.sub} numberOfLines={1}>{item.sub}</Text>}
            </Pressable>
          )}
        />
      </View>
    );

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {quick.length > 0 && (
        <View style={styles.quick}>
          {quick.map((q) => (
            <Pressable key={q.key} onPress={q.open} style={styles.tile} accessibilityRole="button" accessibilityLabel={`Open ${q.name}`}>
              <Art name={q.name} cover={q.cover} mine={q.mine} size={56} />
              <Text style={[styles.name, styles.tileText]} numberOfLines={2}>{q.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {minutes > 0 && (
        <Pressable onPress={onRecap} style={styles.recap} accessibilityRole="button" accessibilityLabel={`Your ${year} in music`}>
          <Text style={styles.recapTitle}>Your {year} in music</Text>
          <Text style={styles.recapSub}>{minutes.toLocaleString('en-US')} minutes so far · See your recap ›</Text>
        </Pressable>
      )}
      {songs('Recently played', recent)}
      {cards('Your playlists', playlists.map(list))}
      {songs('Saved songs', savedSongs)}
      {cards('Saved albums', albums)}
      {cards('Saved artists', artists)}
      {songs('Most played', most)}
      {cards('Folders', folders.map(list))}
      {recent.length === 0 && playlists.length === 0 && (
        <Text style={styles.empty}>Songs you play show up here.{'\n\n'}Find music in Search, or open your Library.</Text>
      )}
      <View style={styles.rate}>
        <Text style={styles.name}>Bring in a playlist from Spotify</Text>
        <Pressable onPress={onSpotify} style={styles.moveBtn} accessibilityRole="button">
          <Text style={styles.name}>Paste a Spotify link</Text>
        </Pressable>
      </View>
      <View style={styles.rate}>
        <Text style={styles.name}>Move your music to another phone</Text>
        <View style={styles.move}>
          <Pressable onPress={onSend} style={styles.moveBtn} accessibilityRole="button">
            <Text style={styles.name}>Send a file</Text>
          </Pressable>
          <Pressable onPress={onReceive} style={styles.moveBtn} accessibilityRole="button">
            <Text style={styles.name}>Open a file</Text>
          </Pressable>
        </View>
        <Text style={[styles.sub, styles.center]}>Your playlists and saved music. Send it here, open it on the other phone.</Text>
      </View>
      <Rate />
    </ScrollView>
  );
}

const REPO = 'https://github.com/Giosho/UniDown';

/** Five stars; a tap opens the GitHub page, because only the person themselves can give the star there. */
function Rate() {
  const [stars, setStars] = useState(0);

  function rate(n: number) {
    setStars(n);
    stepOut();
    Linking.openURL(REPO).catch(() => Alert.alert('Could not open GitHub', REPO));
  }

  return (
    <View style={styles.rate}>
      <Text style={styles.name}>Do you like UniPlayer?</Text>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => rate(n)} style={styles.star} accessibilityRole="button" accessibilityLabel={`${n} of 5 stars, opens GitHub`}>
            <Text style={[styles.starText, n <= stars && styles.starOn]}>★</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.sub}>Opens GitHub. Tap Star there to support the app.</Text>
    </View>
  );
}

const ART = 132;

const styles = StyleSheet.create({
  page: { paddingBottom: 16 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginBottom: 22 },
  tile: { flexGrow: 1, flexBasis: '45%', flexDirection: 'row', alignItems: 'center', backgroundColor: C.hover, borderRadius: 8, overflow: 'hidden' },
  tileText: { flex: 1, paddingHorizontal: 10 },
  shelf: { marginBottom: 22 },
  heading: { color: C.text, fontSize: 19, fontWeight: '700', paddingHorizontal: 16, marginBottom: 10 },
  cards: { gap: 12, paddingHorizontal: 16 },
  card: { width: ART, gap: 6 },
  art: { width: ART, height: ART, borderRadius: 8, backgroundColor: C.surface },
  name: { color: C.text, fontSize: 13, fontWeight: '600' },
  sub: { color: C.muted, fontSize: 12 },
  recap: { backgroundColor: C.accent, borderRadius: 12, marginHorizontal: 16, marginBottom: 22, padding: 16, gap: 4 },
  recapTitle: { color: '#fff', fontSize: 19, fontWeight: '800' },
  recapSub: { color: '#fff', fontSize: 14, opacity: 0.9 },
  empty: { color: C.muted, fontSize: 14, textAlign: 'center', padding: 32 },
  rate: { alignItems: 'center', gap: 4, paddingHorizontal: 16, paddingVertical: 12 },
  move: { flexDirection: 'row', gap: 10, marginVertical: 6 },
  moveBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 20, borderRadius: 24, backgroundColor: C.surface },
  center: { textAlign: 'center' },
  stars: { flexDirection: 'row' },
  star: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  starText: { color: C.muted, fontSize: 32 },
  starOn: { color: C.accent },
  bar: { flexDirection: 'row', backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.track },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingTop: 8, paddingBottom: 6 },
  tabText: { color: C.muted, fontSize: 11, fontWeight: '600' },
  tabTextOn: { color: C.text },
});
