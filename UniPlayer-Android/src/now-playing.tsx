import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { formatTime } from '@/library';
import { lineAt, lyricsFor, type Lyrics } from '@/lyrics';
import { Art, C, SaveMark } from '@/playlist-ui';

/** What's playing, from the library, a search result or an album; the same controls for all. */
export type Playing = {
  title: string;
  artist: string; // '' when unknown
  thumb?: string; // a picture to show when there's no video
  video: boolean; // playing in the YouTube player (its video shows)
  status: string; // e.g. "Downloading for offline play…"
  playing: boolean;
  time: number;
  duration: number;
};

export type Controls = {
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  shuffle: boolean;
  onShuffle: () => void;
  repeatLabel: string;
  repeatOn: boolean;
  onRepeat: () => void;
  onArtist: () => void;
  saved: boolean; // the song is in Saved songs
  onSave: () => void;
  onShare: () => void;
  sleepLabel: string; // "Sleep" when off
  onSleep: () => void;
  onQueue: () => void;
  upNext: number; // how many songs are queued after this one
};

/** Reports where it sits on screen, so the YouTube player can be laid exactly over it. */
function VideoSlot({ onRect, style }: { onRect: (r: LayoutRectangle) => void; style: object }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  return (
    <View
      ref={ref}
      style={style}
      onLayout={() => ref.current?.measureInWindow((x, y, width, height) => onRect({ x, y, width, height }))}
    />
  );
}

function Seek({ p, c, thick }: { p: Playing; c: Controls; thick?: boolean }) {
  const [width, setWidth] = useState(1);
  const part = p.duration ? Math.min(1, p.time / p.duration) : 0;
  return (
    <Pressable
      accessibilityRole="adjustable"
      accessibilityLabel="Position"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onPress={(e) => p.duration && c.seek((e.nativeEvent.locationX / width) * p.duration)}
      style={thick ? styles.seekBig : styles.seekSmall}>
      <View style={[styles.track, thick && styles.trackBig]}>
        <View style={[styles.fill, thick && styles.trackBig, { width: `${part * 100}%` }]} />
      </View>
      {thick && <View style={[styles.knob, { left: part * width - 7 }]} />}
    </Pressable>
  );
}

/** The words of the song, the line being sung lit up and kept in view. */
function LyricsView({ p }: { p: Playing }) {
  const [lyrics, setLyrics] = useState<Lyrics | null | 'loading' | 'failed'>('loading');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const ys = useRef<number[]>([]);
  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show "loading" again when the song changes
    setLyrics('loading');
    lyricsFor(p.artist, p.title, p.duration).then(
      (l) => live && setLyrics(l),
      () => live && setLyrics('failed'),
    );
    return () => {
      live = false;
    };
  }, [p.artist, p.title, p.duration]);

  const lines = typeof lyrics === 'object' && lyrics ? lyrics.lines : [];
  const now = typeof lyrics === 'object' && lyrics?.synced ? lineAt(lines, p.time + 0.3) : -1;
  useEffect(() => {
    if (now >= 0 && ys.current[now] !== undefined) scroll.current?.scrollTo({ y: Math.max(0, ys.current[now] - 90), animated: true });
  }, [now]);

  if (lyrics === 'loading') return <ActivityIndicator color={C.accent} style={styles.grow} />;
  if (lyrics === 'failed' || !lyrics || !lines.length)
    return <Text style={[styles.muted, styles.noLyrics]}>{lyrics === 'failed' ? 'Could not reach the lyrics site.' : 'No lyrics found for this song.'}</Text>;
  return (
    <ScrollView ref={scroll} style={styles.lyrics} contentContainerStyle={styles.lyricsPad}>
      {lines.map((l, i) => (
        <Text
          key={i}
          onLayout={(e) => (ys.current[i] = e.nativeEvent.layout.y)}
          style={[styles.line, lyrics.synced && i !== now && styles.lineOff]}>
          {l.text || '♪'}
        </Text>
      ))}
    </ScrollView>
  );
}

/** The bar at the bottom: picture or video, the song, play/pause and next. Tap to open the player. */
export function MiniBar({ p, c, onOpen, onVideoRect }: { p: Playing; c: Controls; onOpen: () => void; onVideoRect: (r: LayoutRectangle) => void }) {
  return (
    <SafeAreaView edges={[]} style={styles.mini}>{/* the tab bar below it keeps clear of the phone's buttons */}
      <Pressable onPress={onOpen} style={styles.miniRow} accessibilityLabel="Open the player">
        {p.video ? (
          <VideoSlot onRect={onVideoRect} style={styles.miniVideo} />
        ) : p.thumb ? (
          <Image source={{ uri: p.thumb }} style={styles.miniArt} contentFit="cover" />
        ) : (
          <Art name={p.title} mine size={44} />
        )}
        <View style={styles.grow}>
          <Text style={styles.text} numberOfLines={1}>{p.title}</Text>
          <Text style={styles.muted} numberOfLines={1}>{p.status || p.artist || 'UniPlayer'}</Text>
        </View>
        <Pressable onPress={c.toggle} style={styles.miniBtn} accessibilityLabel={p.playing ? 'Pause' : 'Play'} hitSlop={6}>
          <Text style={styles.miniIcon}>{p.playing ? '❚❚' : '▶'}</Text>
        </Pressable>
        <Pressable onPress={c.next} style={styles.miniBtn} accessibilityLabel="Next" hitSlop={6}>
          <Text style={styles.miniIcon}>▶▶</Text>
        </Pressable>
      </Pressable>
      <Seek p={p} c={c} />
    </SafeAreaView>
  );
}

/** The full player, like the PC's side panel: the video or picture, the song, the artist and all the controls. */
export function NowPlaying({
  p, c, onClose, onVideoRect,
}: { p: Playing; c: Controls; onClose: () => void; onVideoRect: (r: LayoutRectangle) => void }) {
  const [words, setWords] = useState(false);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  return (
    <SafeAreaView style={styles.full} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.fullHead}>
        <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close the player">
          <Text style={styles.down}>⌄</Text>
        </Pressable>
        <Text style={styles.headText}>Now playing</Text>
        <View style={styles.headSpace} />
      </View>

      <View style={[styles.media, words && styles.mediaWords]}>
        {p.video ? (
          <VideoSlot onRect={onVideoRect} style={[styles.bigVideo, words && styles.smallVideo]} />
        ) : words ? null : p.thumb ? (
          <Image source={{ uri: p.thumb }} style={styles.bigArt} contentFit="cover" />
        ) : (
          <Art name={p.title} mine size={280} />
        )}
        {words && <LyricsView p={p} />}
      </View>

      <View style={styles.info}>
        <View style={styles.titleRow}>
          <Text style={[styles.bigTitle, styles.grow]} numberOfLines={2}>{p.title}</Text>
          <Pressable onPress={c.onShare} style={styles.shareBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Share the song">
            <SymbolView name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }} size={22} tintColor={C.text} />
          </Pressable>
          <SaveMark title={p.title} on={c.saved} onPress={c.onSave} />
        </View>
        {p.artist ? (
          <Pressable onPress={c.onArtist} hitSlop={6} accessibilityRole="link" accessibilityLabel={`Show albums by ${p.artist}`}>
            <Text style={styles.artist} numberOfLines={1}>{p.artist}  ›</Text>
          </Pressable>
        ) : null}
        <Text style={styles.muted} numberOfLines={1}>{p.status || (p.video ? 'Playing from YouTube' : ' ')}</Text>
      </View>

      <View style={styles.pad}>
        <Seek p={p} c={c} thick />
        <View style={styles.times}>
          <Text style={styles.muted}>{formatTime(p.time)}</Text>
          <Text style={styles.muted}>{formatTime(p.duration)}</Text>
        </View>
      </View>

      <View style={styles.controls}>
        <Pressable onPress={c.onShuffle} style={[styles.side, !c.shuffle && styles.off]} accessibilityLabel="Shuffle" accessibilityState={{ checked: c.shuffle }}>
          <Text style={styles.sideIcon}>⤨</Text>
        </Pressable>
        <Pressable onPress={c.previous} style={styles.skip} accessibilityLabel="Previous">
          <Text style={styles.skipIcon}>◀◀</Text>
        </Pressable>
        <Pressable onPress={c.toggle} style={styles.big} accessibilityLabel={p.playing ? 'Pause' : 'Play'}>
          <Text style={styles.bigIcon}>{p.playing ? '❚❚' : '▶'}</Text>
        </Pressable>
        <Pressable onPress={c.next} style={styles.skip} accessibilityLabel="Next">
          <Text style={styles.skipIcon}>▶▶</Text>
        </Pressable>
        <Pressable onPress={c.onRepeat} style={[styles.side, !c.repeatOn && styles.off]} accessibilityLabel={c.repeatLabel}>
          <Text style={styles.sideIcon}>{c.repeatLabel === 'Repeat one' ? '↻1' : '↻'}</Text>
        </Pressable>
      </View>

      <View style={styles.extras}>
        <Pressable onPress={() => setWords(!words)} style={[styles.extra, words && styles.extraOn]} accessibilityState={{ selected: words }}>
          <Text style={styles.extraText}>Lyrics</Text>
        </Pressable>
        <Pressable onPress={c.onQueue} style={styles.extra}>
          <Text style={styles.extraText}>{c.upNext ? `Up next · ${c.upNext}` : 'Up next'}</Text>
        </Pressable>
        <Pressable onPress={c.onSleep} style={[styles.extra, c.sleepLabel !== 'Sleep' && styles.extraOn]} accessibilityLabel={`Sleep timer: ${c.sleepLabel}`}>
          <Text style={styles.extraText}>{c.sleepLabel === 'Sleep' ? '☾ Sleep' : `☾ ${c.sleepLabel}`}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, gap: 2 },
  pad: { paddingHorizontal: 24 },
  text: { color: C.text, fontSize: 15, flexShrink: 1 },
  muted: { color: C.muted, fontSize: 13 },
  // mini bar
  mini: { backgroundColor: C.hover, marginHorizontal: 8, marginBottom: 4, borderRadius: 8, overflow: 'hidden' },
  miniRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4 },
  miniVideo: { width: 78, height: 44, borderRadius: 6, backgroundColor: '#000' },
  miniArt: { width: 44, height: 44, borderRadius: 6 },
  miniBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  miniIcon: { color: C.text, fontSize: 18 },
  seekSmall: { paddingTop: 4 },
  track: { height: 3, backgroundColor: C.track },
  fill: { height: 3, backgroundColor: C.accent },
  // full player
  full: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: C.bg },
  fullHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 8 },
  down: { color: C.text, fontSize: 34, lineHeight: 34 },
  headText: { color: C.muted, fontSize: 13, fontWeight: '600', letterSpacing: 1 },
  headSpace: { width: 24 },
  media: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  bigVideo: { width: '100%', aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: '#000' },
  bigArt: { width: 280, height: 280, borderRadius: 16 },
  info: { paddingHorizontal: 24, gap: 4, marginBottom: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  shareBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  bigTitle: { color: C.text, fontSize: 22, fontWeight: '700' },
  artist: { color: C.accent, fontSize: 16, fontWeight: '600' },
  seekBig: { paddingVertical: 14, justifyContent: 'center' },
  trackBig: { height: 5, borderRadius: 3 },
  knob: { position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: C.text },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 12, paddingBottom: 12 },
  extras: { flexDirection: 'row', justifyContent: 'center', gap: 10, paddingBottom: 20 },
  extra: { backgroundColor: C.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  extraOn: { backgroundColor: C.accent },
  extraText: { color: C.text, fontSize: 13, fontWeight: '600' },
  mediaWords: { justifyContent: 'flex-start', alignItems: 'stretch', gap: 12 },
  smallVideo: { width: 200, alignSelf: 'center' },
  lyrics: { flex: 1 },
  lyricsPad: { paddingVertical: 12, gap: 14 },
  line: { color: C.text, fontSize: 20, fontWeight: '700', textAlign: 'center' },
  lineOff: { color: C.muted, fontWeight: '600' },
  noLyrics: { textAlign: 'center', padding: 32 },
  side: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  sideIcon: { color: C.text, fontSize: 22 },
  off: { opacity: 0.4 },
  skip: { width: 60, height: 60, alignItems: 'center', justifyContent: 'center' },
  skipIcon: { color: C.text, fontSize: 22 },
  big: { width: 76, height: 76, borderRadius: 38, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  bigIcon: { color: C.text, fontSize: 28 },
});
