import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { freeScene, nameProblem, SCENES, tintOf, type MyPlaylist } from '@/playlists';
import { stepOut } from '@/quiet';

export const C = { bg: '#0D0D0F', surface: '#1A1A20', hover: '#26262E', text: '#F2F2F7', muted: '#9A9AAE', accent: '#7C5CFF', track: '#2E2E38', bad: '#FF7A8A' };

// The app's own lists; any other that isn't yours is a folder.
const PICTURES: Record<string, number> = {
  'Saved songs': require('../assets/images/saved-songs.png'),
  'All songs': require('../assets/images/all-songs.png'),
  'Recently played': require('../assets/images/recently-played.png'),
  'Most played': require('../assets/images/most-played.png'),
};
// The covers for your playlists, by their names in SCENES.
const COVERS: Record<string, number> = {
  'scene:1': require('../assets/images/cover-1.png'),
  'scene:2': require('../assets/images/cover-2.png'),
  'scene:3': require('../assets/images/cover-3.png'),
  'scene:4': require('../assets/images/cover-4.png'),
  'scene:5': require('../assets/images/cover-5.png'),
  'scene:6': require('../assets/images/cover-6.png'),
};
const FOLDER: number = require('../assets/images/folder.png');

/** A picture: a playlist's, album's or artist's own, or else its letter on a colour; a folder shows a folder. An artist's is round. */
export function Art({ name, cover, mine, round, size }: { name: string; cover?: string; mine?: boolean; round?: boolean; size: number }) {
  const box = { width: size, height: size, borderRadius: round ? size / 2 : Math.min(8, size / 6) };
  if (!mine) return <Image source={PICTURES[name] ?? FOLDER} style={box} contentFit="cover" />;
  if (cover) return <Image source={COVERS[cover] ?? { uri: cover }} style={box} contentFit="cover" />;
  return (
    <View style={[box, styles.center, { backgroundColor: tintOf(name) }]}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.45 }}>{(name.trim()[0] ?? '♪').toUpperCase()}</Text>
    </View>
  );
}

/** A song's ＋ in a list: keeps it in Saved songs, or takes it out again; nothing is downloaded. */
export function SaveMark({ title, on, onPress }: { title: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.mark, styles.center]}
      hitSlop={6}
      accessibilityLabel={on ? `Remove ${title} from saved songs` : `Save ${title}`}
      accessibilityState={{ selected: on }}>
      <Text style={[styles.markText, on && { color: C.accent }]}>{on ? '✓' : '＋'}</Text>
    </Pressable>
  );
}

/** A sheet that slides up from the bottom. */
export function Sheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.handle} />
        {children}
      </SafeAreaView>
    </Modal>
  );
}

/** Make a playlist, or change one's name and picture (and delete it). */
export function PlaylistSheet({
  editing, mine, onDone, onDelete, onClose,
}: {
  editing: MyPlaylist | null; // null: a new one
  mine: MyPlaylist[];
  onDone: (name: string, cover: string | undefined) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [cover, setCover] = useState(editing?.cover ?? freeScene(mine));
  const own = !SCENES.includes(cover); // a picture of yours, not one of the app's covers
  const problem = nameProblem(name, mine, editing?.name);

  async function pick() {
    stepOut();
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!r.canceled) setCover(r.assets[0].uri);
  }

  function remove() {
    Alert.alert(`Delete "${editing?.name}"?`, 'The songs stay on your phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onDelete },
    ]);
  }

  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading}>{editing ? 'Edit playlist' : 'New playlist'}</Text>
      <View style={styles.center}>
        <Pressable onPress={pick} accessibilityLabel="Choose a picture" style={styles.artBtn}>
          <Art name={name} cover={cover} mine size={120} />
          <View style={styles.badge}>
            <Image source={require('../assets/images/gallery.png')} style={styles.badgeIcon} />
          </View>
        </Pressable>
        <Pressable onPress={own ? () => setCover(freeScene(mine)) : pick} hitSlop={8}>
          <Text style={styles.link}>{own ? 'Remove picture' : 'Choose picture'}</Text>
        </Pressable>
      </View>
      <View style={styles.scenes}>
        {SCENES.map((s, i) => (
          <Pressable
            key={s}
            onPress={() => setCover(s)}
            style={[styles.scene, s === cover && styles.sceneOn]}
            accessibilityRole="button"
            accessibilityLabel={`Cover ${i + 1}`}
            accessibilityState={{ selected: s === cover }}>
            <Image source={COVERS[s]} style={styles.sceneArt} />
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>Name</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        autoFocus={!editing}
        maxLength={80}
        placeholder="My playlist"
        placeholderTextColor={C.muted}
        returnKeyType="done"
        onSubmitEditing={() => !problem && onDone(name.trim(), cover)}
      />
      <Text style={styles.problem}>{name.length > 0 ? problem ?? '' : ''}</Text>

      <View style={styles.buttons}>
        {editing && (
          <Pressable onPress={remove} style={[styles.button, styles.grow]}>
            <Text style={[styles.buttonText, { color: C.bad }]}>Delete</Text>
          </Pressable>
        )}
        <Pressable onPress={onClose} style={[styles.button, styles.grow]}>
          <Text style={styles.buttonText}>Cancel</Text>
        </Pressable>
        <Pressable
          disabled={!!problem}
          onPress={() => onDone(name.trim(), cover)}
          style={[styles.button, styles.accent, styles.grow, !!problem && styles.off]}>
          <Text style={[styles.buttonText, styles.bold]}>{editing ? 'Save' : 'Create'}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

/** Long-press on a song: play it next or queue it, add it to one of your playlists, or take it out of the one you're in. */
export function AddSheet({
  title, saved, onSave, mine, inMine, onPlayNext, onQueue, onShare, onAdd, onNew, onRemove, onClose,
}: {
  title: string;
  saved: boolean;
  onSave: () => void; // or take it out again
  onPlayNext: () => void;
  onQueue: () => void;
  onShare?: () => void; // one song only
  mine: MyPlaylist[];
  inMine: boolean;
  onAdd: (p: MyPlaylist) => void;
  onNew: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading} numberOfLines={1}>{title}</Text>
      <View style={styles.buttons}>
        <Pressable onPress={onPlayNext} style={[styles.button, styles.grow]}>
          <Text style={styles.buttonText}>Play next</Text>
        </Pressable>
        <Pressable onPress={onQueue} style={[styles.button, styles.grow]}>
          <Text style={styles.buttonText}>Add to queue</Text>
        </Pressable>
        <Pressable onPress={onSave} style={[styles.button, styles.grow]} accessibilityLabel={saved ? 'Remove from saved songs' : 'Save the song'}>
          <Text style={styles.buttonText}>{saved ? '✓  Saved' : '＋  Save'}</Text>
        </Pressable>
      </View>
      {onShare && (
        <Pressable onPress={onShare} style={styles.button} accessibilityLabel="Share the song">
          <Text style={styles.buttonText}>Share</Text>
        </Pressable>
      )}
      <Text style={styles.label}>Add to playlist</Text>
      <ScrollView style={styles.list}>
        <Pressable onPress={onNew} style={styles.option}>
          <View style={[styles.newArt, styles.center]}>
            <Text style={styles.plus}>+</Text>
          </View>
          <Text style={styles.optionText}>New playlist</Text>
        </Pressable>
        {mine.map((p) => (
          <Pressable key={p.name} onPress={() => onAdd(p)} style={styles.option}>
            <Art name={p.name} cover={p.cover} mine size={44} />
            <Text style={styles.optionText} numberOfLines={1}>{p.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {inMine && (
        <Pressable onPress={onRemove} style={[styles.button, styles.removeBtn]}>
          <Text style={[styles.buttonText, { color: C.bad }]}>Remove from this playlist</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

/** What plays after the song now: tap one to play it, ✕ to take it out. */
export function QueueSheet({
  titles, onJump, onRemove, onClose,
}: {
  titles: { key: string; title: string; sub: string }[];
  onJump: (n: number) => void; // n counts from the song after this one
  onRemove: (n: number) => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading}>Up next</Text>
      {titles.length === 0 && <Text style={styles.link}>Nothing queued. Hold a song anywhere to play it next.</Text>}
      <ScrollView style={styles.list}>
        {titles.map((t, n) => (
          <View key={`${n}:${t.key}`} style={styles.option}>
            <Pressable onPress={() => onJump(n)} style={styles.grow}>
              <Text style={styles.optionText} numberOfLines={1}>{t.title}</Text>
              {!!t.sub && <Text style={styles.link} numberOfLines={1}>{t.sub}</Text>}
            </Pressable>
            <Pressable onPress={() => onRemove(n)} hitSlop={10} accessibilityLabel={`Take ${t.title} out of the queue`}>
              <Text style={styles.optionText}>✕</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  mark: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.hover },
  markText: { color: C.text, fontSize: 16, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: '#000000AA' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingBottom: 12 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.track, marginVertical: 10 },
  heading: { color: C.text, fontSize: 20, fontWeight: '700', marginBottom: 16 },
  artBtn: { marginBottom: 10 },
  scenes: { flexDirection: 'row', gap: 6 },
  scene: { flex: 1, aspectRatio: 1, borderRadius: 10, borderWidth: 2, borderColor: 'transparent', padding: 2 },
  sceneOn: { borderColor: C.text },
  sceneArt: { flex: 1, borderRadius: 6 },
  badge: { position: 'absolute', right: -8, bottom: -8, width: 46, height: 46, borderRadius: 23, backgroundColor: C.hover, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: C.bg },
  badgeIcon: { width: 24, height: 24 },
  link: { color: C.muted, fontSize: 13, textDecorationLine: 'underline', marginBottom: 8 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', marginBottom: 6, marginTop: 8 },
  input: { backgroundColor: C.surface, color: C.text, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, borderWidth: 1, borderColor: C.track },
  problem: { color: C.bad, fontSize: 12, minHeight: 18, marginTop: 6 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 8 },
  button: { borderRadius: 10, paddingVertical: 13, alignItems: 'center', backgroundColor: C.surface },
  buttonText: { color: C.text, fontSize: 15 },
  bold: { fontWeight: '700' },
  accent: { backgroundColor: C.accent },
  grow: { flex: 1 },
  off: { opacity: 0.4 },
  list: { maxHeight: 360 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  optionText: { color: C.text, fontSize: 16, flexShrink: 1 },
  newArt: { width: 44, height: 44, borderRadius: 8, backgroundColor: C.surface, borderWidth: 1, borderColor: C.track },
  plus: { color: C.text, fontSize: 24 },
  removeBtn: { marginTop: 12 },
});
