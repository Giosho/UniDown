import { Image } from 'expo-image';
import { useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cleanArtist } from '@/discography';
import { Art, C } from '@/playlist-ui';
import { itemArtist, itemKey, itemTitle, type Item } from '@/queue';

type Source = { key: string; name: string; rows: Item[] };

/** Picks songs from your other lists (Saved songs first) to add to a playlist, many at once. */
export function PickSongs({ into, sources, have, thumbOf, onAdd, onClose }: {
  into: string; // the playlist's name
  sources: Source[];
  have: string[]; // item keys already in the playlist
  thumbOf: (i: Item) => string | undefined;
  onAdd: (items: Item[]) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(sources[0]?.key ?? '');
  const [picked, setPicked] = useState<Map<string, Item>>(new Map()); // kept across lists, in the order picked
  const rows = sources.find((s) => s.key === from)?.rows ?? [];

  function flip(item: Item) {
    const next = new Map(picked);
    const key = itemKey(item);
    if (next.has(key)) next.delete(key);
    else next.set(key, item);
    setPicked(next);
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.root}>
        <View style={styles.head}>
          <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
            <Text style={styles.title}>✕</Text>
          </Pressable>
          <Text style={[styles.title, styles.grow]} numberOfLines={1}>Add to {into}</Text>
        </View>
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {sources.map((s) => (
              <Pressable key={s.key} onPress={() => setFrom(s.key)} style={[styles.chip, from === s.key && styles.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: from === s.key }}>
                <Text style={styles.text}>{s.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
        <FlatList
          data={rows}
          keyExtractor={(it, i) => `${i}:${itemKey(it)}`}
          ListEmptyComponent={<Text style={[styles.muted, styles.empty]}>No songs here.</Text>}
          renderItem={({ item }) => {
            const key = itemKey(item);
            const already = have.includes(key);
            const on = already || picked.has(key);
            const picture = thumbOf(item);
            return (
              <Pressable
                onPress={() => flip(item)}
                disabled={already}
                style={[styles.row, already && styles.dim]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled: already }}>
                {picture ? <Image source={{ uri: picture }} style={styles.art} contentFit="cover" /> : <Art name={itemTitle(item)} mine size={44} />}
                <View style={styles.grow}>
                  <Text style={styles.text} numberOfLines={1}>{itemTitle(item)}</Text>
                  <Text style={styles.muted} numberOfLines={1}>{already ? 'Already in the playlist' : cleanArtist(itemArtist(item))}</Text>
                </View>
                <Tick on={on} />
              </Pressable>
            );
          }}
        />
        <Pressable
          onPress={() => onAdd([...picked.values()])}
          disabled={!picked.size}
          style={[styles.button, !picked.size && styles.dim]}
          accessibilityRole="button">
          <Text style={styles.buttonText}>{picked.size ? `Add ${picked.size} ${picked.size === 1 ? 'song' : 'songs'}` : 'Tap songs to pick them'}</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

/** The round tick on a picked row, shared with the list screen's picking. */
export function Tick({ on }: { on: boolean }) {
  return <View style={[styles.tick, on && styles.tickOn]}>{on && <Text style={styles.tickMark}>✓</Text>}</View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '700' },
  grow: { flex: 1, gap: 2 },
  chips: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  chip: { backgroundColor: C.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: C.accent },
  text: { color: C.text, fontSize: 15 },
  muted: { color: C.muted, fontSize: 13 },
  empty: { textAlign: 'center', padding: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  art: { width: 44, height: 44, borderRadius: 6 },
  dim: { opacity: 0.45 },
  tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: C.accent, borderColor: C.accent },
  tickMark: { color: '#fff', fontSize: 14, fontWeight: '800' },
  button: { backgroundColor: C.accent, borderRadius: 24, minHeight: 50, alignItems: 'center', justifyContent: 'center', margin: 16 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
