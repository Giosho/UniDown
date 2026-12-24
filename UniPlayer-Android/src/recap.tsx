import { File, Paths } from 'expo-file-system';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { recap, years } from '@/listening';
import { makeRecap, shareFile } from '@/online';
import { C } from '@/playlist-ui';
import { stepOut } from '@/quiet';
import { tidy } from '@/share';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const num = (x: number) => x.toLocaleString('en-US');
const min = (s: number) => `${num(Math.floor(s / 60))} min`;
/** A video's title as a song's name: without "Artist - " and "(Official Video)". */
const short = (title: string, artist: string) => tidy({ title, artist }).title.replace(/\s*[([][^)\]]*\b(official|video|audio|lyrics?)\b[^)\]]*[)\]]/gi, '').trim() || title;
if (__DEV__) {
  console.assert(short('Pacha - Dream (Official Video)', 'Pacha') === 'Dream', 'recap: short name');
  console.assert(short('Fields Of Fear (Demo)', 'X') === 'Fields Of Fear (Demo)' && short('[Lyrics]', 'X') === '[Lyrics]', 'recap: other names stay');
}

/** Your year in music: how long you listened, your top artists and songs, and the month you listened most. */
export function Recap({ onClose }: { onClose: () => void }) {
  const all = years();
  const [year, setYear] = useState(all[0] ?? String(new Date().getFullYear()));
  const r = recap(year);
  const [busy, setBusy] = useState(false);
  const heard = `${num(r.songCount)} ${r.songCount === 1 ? 'song' : 'songs'} from ${num(r.artistCount)} ${r.artistCount === 1 ? 'artist' : 'artists'}`;

  async function picture() {
    setBusy(true);
    try {
      const file = new File(Paths.cache, 'UniPlayer-year.png');
      const lists = [
        ['TOP ARTISTS', ...r.artists.map((a) => a.name)],
        ['TOP SONGS', ...r.songs.slice(0, 5).map((s) => short(s.title, s.artist))],
      ].filter((l) => l.length > 1);
      await makeRecap(file.uri, `My ${year} in music`, num(r.minutes), heard, lists);
      shareFile(file.contentUri, 'image/png');
    } catch (e) {
      Alert.alert('Could not make the picture', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function share() {
    const lines = [
      `My ${year} in music on UniPlayer: ${num(r.minutes)} minutes.`,
      r.artists.length > 0 && `Top artists: ${r.artists.map((a) => a.name).join(', ')}`,
      r.songs.length > 0 && `Top songs: ${r.songs.slice(0, 5).map((s) => s.title).join(', ')}`,
    ];
    stepOut();
    Share.share({ message: lines.filter(Boolean).join('\n') }).catch(() => {}); // closing the share sheet isn't an error worth showing
  }

  const ranked = (title: string, rows: { name: string; sub?: string; s: number }[]) =>
    rows.length > 0 && (
      <View style={styles.block}>
        <Text style={styles.heading}>{title}</Text>
        {rows.map((x, i) => (
          <View key={i} style={styles.row}>
            <Text style={styles.rank}>{i + 1}</Text>
            <View style={styles.grow}>
              <Text style={styles.name} numberOfLines={1}>{x.name}</Text>
              {!!x.sub && <Text style={styles.sub} numberOfLines={1}>{x.sub}</Text>}
            </View>
            <Text style={styles.sub}>{min(x.s)}</Text>
          </View>
        ))}
      </View>
    );

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.screen}>
        <View style={styles.top}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
            <Text style={styles.close}>✕</Text>
          </Pressable>
          {r.minutes > 0 && (
            <View style={styles.chips}>
              <Pressable onPress={share} style={styles.share} accessibilityRole="button" accessibilityLabel="Share as text">
                <Text style={styles.name}>Text</Text>
              </Pressable>
              <Pressable onPress={picture} disabled={busy} style={[styles.share, styles.chipOn]} accessibilityRole="button" accessibilityLabel="Share as a picture for a story">
                <Text style={styles.name}>{busy ? 'Making it…' : 'Share picture'}</Text>
              </Pressable>
            </View>
          )}
        </View>
        <ScrollView contentContainerStyle={styles.page}>
          {all.length > 1 && (
            <View style={styles.chips}>
              {all.map((y) => (
                <Pressable
                  key={y}
                  onPress={() => setYear(y)}
                  style={[styles.chip, y === year && styles.chipOn]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: y === year }}>
                  <Text style={styles.name}>{y}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <Text style={styles.kicker}>YOUR {year} IN MUSIC</Text>
          <View style={styles.hero}>
            <Text style={styles.big}>{num(r.minutes)}</Text>
            <Text style={styles.heroText}>minutes of music</Text>
            {r.songCount > 0 && (
              <Text style={styles.heroSub}>{heard}</Text>
            )}
          </View>
          {r.minutes === 0 && <Text style={styles.empty}>Play some music: what you listen to shows up here.</Text>}
          {ranked('Top artists', r.artists.map((a) => ({ name: a.name, s: a.s })))}
          {ranked('Top songs', r.songs.map((s) => ({ name: s.title, sub: s.artist, s: s.s })))}
          {r.month && (
            <View style={styles.block}>
              <Text style={styles.heading}>Your biggest month</Text>
              <Text style={styles.name}>
                {MONTHS[r.month.index]} · {num(r.month.minutes)} minutes
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  close: { color: C.text, fontSize: 22, padding: 4 },
  share: { backgroundColor: C.hover, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 },
  page: { paddingHorizontal: 16, paddingBottom: 32, gap: 24 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: { backgroundColor: C.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: C.accent },
  kicker: { color: C.muted, fontSize: 13, fontWeight: '700', letterSpacing: 1.5, marginBottom: -12 },
  hero: { backgroundColor: C.accent, borderRadius: 16, padding: 24, gap: 2 },
  big: { color: '#fff', fontSize: 56, fontWeight: '900' },
  heroText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  heroSub: { color: '#fff', fontSize: 14, opacity: 0.9, marginTop: 8 },
  empty: { color: C.muted, fontSize: 14, textAlign: 'center' },
  block: { gap: 4 },
  heading: { color: C.text, fontSize: 19, fontWeight: '700', marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  rank: { color: C.accent, fontSize: 18, fontWeight: '800', width: 24, textAlign: 'right' },
  grow: { flex: 1, gap: 2 },
  name: { color: C.text, fontSize: 15, fontWeight: '600' },
  sub: { color: C.muted, fontSize: 13 },
});
