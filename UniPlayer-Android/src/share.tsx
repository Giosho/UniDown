import { File, Paths } from 'expo-file-system';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { makeStory, shareFile } from '@/online';
import { C, Sheet } from '@/playlist-ui';
import { tintOf } from '@/playlists';
import { stepOut } from '@/quiet';

export type Shared = { title: string; artist: string; id?: string; cover?: string }; // id: the YouTube video

/** Where a friend can hear the song: its YouTube video, or a YouTube search for a song that is only on your phone. */
export function songLink(s: Shared): string {
  return s.id ? `https://youtu.be/${s.id}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${s.artist} ${s.title}`.trim())}`;
}
/** "Acid Bath - The Blue" by Acid Bath (a file's name) becomes "The Blue" by Acid Bath, so the artist isn't said twice. */
export function tidy(s: Shared): Shared {
  const before = `${s.artist} - `.toLowerCase();
  return s.artist && s.title.toLowerCase().startsWith(before) ? { ...s, title: s.title.slice(before.length) } : s;
}
if (__DEV__) {
  console.assert(tidy({ title: 'Acid Bath - The Blue', artist: 'Acid Bath' }).title === 'The Blue');
  console.assert(tidy({ title: 'The Blue', artist: 'Acid Bath' }).title === 'The Blue');
  console.assert(songLink({ title: 'x', artist: '', id: 'abc' }) === 'https://youtu.be/abc');
  console.assert(songLink({ title: 'The Blue', artist: 'Acid Bath' }).endsWith('search_query=Acid%20Bath%20The%20Blue'));
}

/** Share a song: as a link, or as a picture for an Instagram or TikTok story. */
export function ShareSheet({ song: given, onClose }: { song: Shared; onClose: () => void }) {
  const song = tidy(given);
  const [busy, setBusy] = useState(false);

  function sendLink() {
    onClose();
    stepOut();
    Share.share({ message: `${song.title}${song.artist ? ` – ${song.artist}` : ''}\n${songLink(song)}` }).catch(() => {});
  }

  async function story() {
    setBusy(true);
    try {
      const file = new File(Paths.cache, 'UniPlayer-story.png');
      await makeStory(file.uri, song.cover, tintOf(song.title), song.title, song.artist);
      onClose();
      shareFile(file.contentUri, 'image/png'); // Instagram and TikTok both take a picture from the share sheet
    } catch (e) {
      Alert.alert('Could not make the story', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading} numberOfLines={1}>Share “{song.title}”</Text>
      <Pressable onPress={sendLink} style={styles.option} accessibilityRole="button">
        <SymbolView name={{ ios: 'link', android: 'link', web: 'link' }} size={24} tintColor={C.text} />
        <View style={styles.grow}>
          <Text style={styles.optionText}>Send the song</Text>
          <Text style={styles.sub}>A link to it on YouTube, in any app</Text>
        </View>
      </Pressable>
      <Pressable onPress={story} disabled={busy} style={styles.option} accessibilityRole="button">
        <SymbolView name={{ ios: 'photo', android: 'image', web: 'image' }} size={24} tintColor={C.text} />
        <View style={styles.grow}>
          <Text style={styles.optionText}>Story for Instagram or TikTok</Text>
          <Text style={styles.sub}>A picture with the cover and the song’s name</Text>
        </View>
        {busy && <ActivityIndicator color={C.accent} />}
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heading: { color: C.text, fontSize: 18, fontWeight: '700', paddingVertical: 12 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 14 },
  grow: { flex: 1 },
  optionText: { color: C.text, fontSize: 16, fontWeight: '600' },
  sub: { color: C.muted, fontSize: 13, marginTop: 2 },
});
