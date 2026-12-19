import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { minutesIn } from '@/listening';
import { Art, C } from '@/playlist-ui';
import { itemTitle, type Item } from '@/queue';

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

export type Shelf = { key: string; name: string; kind: 'FOLDER' | 'PLAYLIST' | 'HISTORY'; rows: Item[]; cover?: string; mine?: unknown };

/** The Home tab: what you played lately and your playlists, as rows of cards (like a streaming app's home). */
export function Home({ views, thumbOf, onPlay, onOpen, onRecap }: {
  views: Shelf[];
  thumbOf: (i: Item) => string | undefined;
  onPlay: (rows: Item[], i: number) => void;
  onOpen: (key: string) => void;
  onRecap: () => void;
}) {
  const recent = views.find((v) => v.key === 'history:Recently played')?.rows ?? [];
  const most = views.find((v) => v.key === 'history:Most played')?.rows ?? [];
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

  const lists = (title: string, shelf: Shelf[]) =>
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
            <Pressable onPress={() => onOpen(item.key)} style={styles.card} accessibilityLabel={`Open ${item.name}`}>
              <Art name={item.name} cover={item.cover} mine={!!item.mine} size={ART} />
              <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
              <Text style={styles.sub}>{item.rows.length} songs</Text>
            </Pressable>
          )}
        />
      </View>
    );

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {minutes > 0 && (
        <Pressable onPress={onRecap} style={styles.recap} accessibilityRole="button" accessibilityLabel={`Your ${year} in music`}>
          <Text style={styles.recapTitle}>Your {year} in music</Text>
          <Text style={styles.recapSub}>{minutes.toLocaleString('en-US')} minutes so far · See your recap ›</Text>
        </Pressable>
      )}
      {songs('Recently played', recent)}
      {lists('Your playlists', playlists)}
      {songs('Most played', most)}
      {lists('Folders', folders)}
      {recent.length === 0 && playlists.length === 0 && (
        <Text style={styles.empty}>Songs you play show up here.{'\n\n'}Find music in Search, or open your Library.</Text>
      )}
    </ScrollView>
  );
}

const ART = 132;

const styles = StyleSheet.create({
  page: { paddingBottom: 16 },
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
  bar: { flexDirection: 'row', backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.track },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingTop: 8, paddingBottom: 6 },
  tabText: { color: C.muted, fontSize: 11, fontWeight: '600' },
  tabTextOn: { color: C.text },
});
