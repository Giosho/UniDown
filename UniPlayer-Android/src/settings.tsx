import { File, Paths } from 'expo-file-system';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { C, Sheet } from '@/playlist-ui';

/** Your choices, and the searches you made last. */
export type Settings = { fade: number; radio: boolean; searches: string[] }; // fade: seconds, 0 is off

const NONE: Settings = { fade: 0, radio: true, searches: [] };
export const FADE = { min: 1, max: 12, start: 5 };
const store = () => new File(Paths.document, 'settings.json');

export function loadSettings(): Settings {
  try {
    const f = store();
    return f.exists ? { ...NONE, ...JSON.parse(f.textSync()) } : NONE;
  } catch {
    return NONE; // a broken file shouldn't stop the app; the next change rewrites it
  }
}

export function keepSettings(s: Settings) {
  try {
    const f = store();
    if (!f.exists) f.create();
    f.write(JSON.stringify(s));
  } catch {
    // a lost setting isn't worth an error
  }
}

/** The search in front, once, and the last 8 only. */
export const remember = (list: string[], q: string) => [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);

if (__DEV__) {
  console.assert(remember(['a', 'B', 'c'], 'b').join() === 'b,a,c', 'settings: a search again goes to the front once');
  console.assert(remember('123456789'.split(''), 'x').length === 8, 'settings: 8 searches at most');
}

/** Drag or tap along it to choose a whole number from min to max. */
function Slider({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (v: number) => void }) {
  const [box, setBox] = useState({ x: 0, w: 1 });
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const part = (value - min) / (max - min);
  const pick = (pageX: number) => onChange(Math.round(min + Math.min(1, Math.max(0, (pageX - box.x) / box.w)) * (max - min)));
  return (
    <View
      ref={ref}
      onLayout={() => ref.current?.measureInWindow((x, _y, w) => setBox({ x, w: w || 1 }))}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => pick(e.nativeEvent.pageX)}
      onResponderMove={(e) => pick(e.nativeEvent.pageX)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min, max, now: value, text: `${value} seconds` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => onChange(Math.min(max, Math.max(min, value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))))}
      style={styles.slider}>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${part * 100}%` }]} />
      </View>
      <View style={[styles.knob, { left: `${part * 100}%` }]} />
    </View>
  );
}

export function SettingsSheet({ s, onChange, onClose }: { s: Settings; onChange: (s: Settings) => void; onClose: () => void }) {
  return (
    <Sheet visible onClose={onClose}>
      <Text style={styles.heading}>Settings</Text>
      <Pressable style={styles.row} onPress={() => onChange({ ...s, radio: !s.radio })}>
        <View style={styles.grow}>
          <Text style={styles.text}>Keep playing</Text>
          <Text style={styles.muted}>When the list ends, play similar songs</Text>
        </View>
        <Switch value={s.radio} onValueChange={(radio) => onChange({ ...s, radio })} trackColor={{ true: C.accent }} thumbColor="#fff" accessibilityLabel="Keep playing" />
      </Pressable>
      <Pressable style={styles.row} onPress={() => onChange({ ...s, fade: s.fade ? 0 : FADE.start })}>
        <View style={styles.grow}>
          <Text style={styles.text}>Fade between songs</Text>
          <Text style={styles.muted}>One song fades out while the next fades in</Text>
        </View>
        <Switch value={s.fade > 0} onValueChange={(on) => onChange({ ...s, fade: on ? FADE.start : 0 })} trackColor={{ true: C.accent }} thumbColor="#fff" accessibilityLabel="Fade between songs" />
      </Pressable>
      {s.fade > 0 && (
        <View style={styles.fade}>
          <Text style={styles.text}>{`${s.fade} seconds`}</Text>
          <Slider value={s.fade} min={FADE.min} max={FADE.max} label="How long songs fade" onChange={(fade) => fade !== s.fade && onChange({ ...s, fade })} />
          <View style={styles.ends}>
            <Text style={styles.muted}>{`${FADE.min} s`}</Text>
            <Text style={styles.muted}>{`${FADE.max} s`}</Text>
          </View>
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heading: { color: C.text, fontSize: 20, fontWeight: '700', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  grow: { flex: 1, gap: 2 },
  text: { color: C.text, fontSize: 16 },
  muted: { color: C.muted, fontSize: 13 },
  fade: { paddingBottom: 12, gap: 4 },
  slider: { height: 40, justifyContent: 'center', marginHorizontal: 9 },
  track: { height: 4, borderRadius: 2, backgroundColor: C.track, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: C.accent },
  knob: { position: 'absolute', width: 18, height: 18, borderRadius: 9, marginLeft: -9, backgroundColor: C.text },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
});
