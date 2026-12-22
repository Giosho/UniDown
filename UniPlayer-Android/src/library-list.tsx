import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Request } from '@/artists';
import type { Shelf } from '@/home';
import { Art, C } from '@/playlist-ui';
import type { Saved } from '@/saved';

const FILTERS = ['Playlists', 'Albums', 'Artists', 'Folders'] as const;
type Filter = (typeof FILTERS)[number];
type Row = { key: string; name: string; sub: string; cover?: string; mine: boolean; type: Filter; open: () => void };

/** The Library tab: everything you have in one list, with buttons that narrow it down. */
export function LibraryList({ views, saved, filter, onFilter, onOpen, onSaved, onNew }: {
  views: Shelf[];
  saved: Saved;
  filter: Filter | null;
  onFilter: (f: Filter | null) => void;
  onOpen: (key: string) => void;
  onSaved: (r: Request) => void;
  onNew: () => void;
}) {
  const list = (v: Shelf): Row => {
    const type = v.kind === 'FOLDER' ? 'Folders' : 'Playlists';
    const count = `${v.rows.length} ${v.rows.length === 1 ? 'song' : 'songs'}`;
    return { key: v.key, name: v.name, sub: `${type.slice(0, -1)} · ${count}`, cover: v.cover, mine: !!v.mine, type, open: () => onOpen(v.key) };
  };
  const all = views.map(list);
  const music: Row[] = [
    ...saved.albums.map((a) => ({ key: `album:${a.id}`, name: a.name, sub: `Album · ${a.by.name}`, cover: a.cover, mine: true, type: 'Albums' as const, open: () => onSaved({ album: a }) })),
    ...saved.artists.map((a) => ({ key: `artist:${a.id}`, name: a.name, sub: 'Artist', cover: a.cover, mine: true, type: 'Artists' as const, open: () => onSaved({ artist: a }) })),
  ];
  // Saved songs and All songs always come first, so they never move.
  const first = ['saved:songs', 'folder:All songs'];
  const rows = [
    ...first.flatMap((k) => all.filter((r) => r.key === k)),
    ...all.filter((r) => r.mine),
    ...all.filter((r) => r.key.startsWith('history:')),
    ...music,
    ...all.filter((r) => !first.includes(r.key) && r.type === 'Folders'),
  ].filter((r) => !filter || r.type === filter);

  return (
    <>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">Library</Text>
        <Pressable onPress={onNew} style={styles.add} accessibilityRole="button" accessibilityLabel="New playlist">
          <SymbolView name={{ ios: 'plus', android: 'add', web: 'add' }} size={28} tintColor={C.text} />
        </Pressable>
      </View>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTERS.map((f) => (
            <Pressable
              key={f}
              onPress={() => onFilter(filter === f ? null : f)}
              style={[styles.chip, filter === f && styles.chipOn]}
              hitSlop={{ top: 6, bottom: 6 }}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === f }}>
              <Text style={styles.chipText}>{f}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <FlatList
        key={filter ?? 'all'} // a new filter starts at the top
        data={rows}
        keyExtractor={(r) => r.key}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {filter === 'Albums' || filter === 'Artists' ? `No saved ${filter.toLowerCase()} yet.\n\nFind one in Search and tap ＋ Save.` : 'Nothing here yet.'}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable onPress={item.open} style={styles.row} accessibilityRole="button" accessibilityLabel={`Open ${item.name}`}>
            <Art name={item.name} cover={item.cover} mine={item.mine} round={item.type === 'Artists'} size={60} />
            <View style={styles.grow}>
              <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
              <Text style={styles.sub} numberOfLines={1}>{item.sub}</Text>
            </View>
          </Pressable>
        )}
      />
    </>
  );
}

/** The chosen filter, kept while you look inside a list. */
export const useFilter = () => useState<Filter | null>(null);

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 8, paddingTop: 8, paddingBottom: 6 },
  title: { color: C.text, fontSize: 28, fontWeight: '800' },
  add: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  chips: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  chip: { backgroundColor: C.hover, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 },
  chipOn: { backgroundColor: C.accent },
  chipText: { color: C.text, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  grow: { flex: 1, gap: 3 },
  name: { color: C.text, fontSize: 16, fontWeight: '600' },
  sub: { color: C.muted, fontSize: 13 },
  empty: { color: C.muted, fontSize: 14, textAlign: 'center', padding: 32 },
});
