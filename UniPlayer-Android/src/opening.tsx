import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming, type SharedValue } from 'react-native-reanimated';

// The phone's own opening picture (splash-icon-back.png: the planet from behind) stays up until this one is drawn.
SplashScreen.preventAutoHideAsync();

const SIZE = 190; // the logo's width on screen at the end
const START = 76 / SIZE; // the opening picture's width (app.json, imageWidth)
const U = SIZE / 512; // the pictures are 512 wide; the numbers below are in their pixels
const R = 144.5 * U; // the planet
const TURN = 1200;
const FADE = 250;

// Darker spots on the back of the planet: degrees around and up, and size. All out of sight from the front.
const CRATERS = [
  [150, 38, 21],
  [205, 22, 30],
  [172, -34, 17],
  [222, -25, 13],
  [128, -8, 14],
];
const rad = (deg: number) => (deg * Math.PI) / 180;

function Crater({ turn, at: [around, up, r] }: { turn: SharedValue<number>; at: number[] }) {
  const lon = rad(around);
  const wide = R * Math.cos(rad(up));
  const style = useAnimatedStyle(() => {
    const a = lon + turn.get();
    return { opacity: Math.cos(a) > 0 ? 1 : 0, transform: [{ translateX: wide * Math.sin(a) }, { scaleX: Math.cos(a) }] };
  });
  const s = r * U;
  return <Animated.View style={[styles.crater, { width: s * 2, height: s * 2, borderRadius: s, left: R - s, top: R - s - R * Math.sin(rad(up)) }, style]} />;
}

/** The note is stuck to the front of the planet. Drawn twice, behind the planet and before it; one of the two shows. */
function Note({ turn, front, onLoad }: { turn: SharedValue<number>; front: boolean; onLoad: () => void }) {
  const style = useAnimatedStyle(() => {
    const c = Math.cos(turn.get());
    return { opacity: c > 0 === front ? 1 : 0, transform: [{ translateX: R * Math.sin(turn.get()) }, { scaleX: c }] };
  });
  return <Animated.Image source={require('../assets/images/opening-note.png')} fadeDuration={0} onLoad={onLoad} style={[styles.picture, style]} />;
}

/** While the app opens: the planet from behind turns round to its front, the logo, and fades into the app, which loads
 *  underneath meanwhile. With animations off in the phone's settings it goes straight to the app. */
export function Opening() {
  const turn = useSharedValue(-Math.PI); // 0 is the front
  const grow = useSharedValue(START);
  const fade = useSharedValue(1);
  const [done, setDone] = useState(false);
  const loaded = useRef(0);
  const started = useRef(false);

  function start() {
    if (started.current) return;
    started.current = true;
    SplashScreen.hide();
    turn.set(withDelay(150, withTiming(0, { duration: TURN, easing: Easing.bezier(0.6, 0, 0.25, 1.08) }))); // a touch too far, then back
    grow.set(withDelay(150, withTiming(1, { duration: TURN, easing: Easing.bezier(0.3, 0, 0.2, 1) })));
    fade.set(withDelay(150 + TURN + 100, withTiming(0, { duration: FADE })));
    setTimeout(() => setDone(true), 150 + TURN + 100 + FADE + 50);
  }
  const onLoad = () => {
    if (++loaded.current === 3) start(); // two notes and the ring
  };
  useEffect(() => {
    const late = setTimeout(start, 1500); // never stuck on the opening picture
    return () => clearTimeout(late);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const screen = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const logo = useAnimatedStyle(() => ({ transform: [{ scale: grow.get() }] }));
  if (done) return null;
  return (
    <Animated.View style={[styles.screen, screen]} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.logo, logo]}>
        <Note turn={turn} front={false} onLoad={onLoad} />
        <View style={styles.planet}>
          {CRATERS.map((c) => (
            <Crater key={c[0]} turn={turn} at={c} />
          ))}
        </View>
        <Note turn={turn} front onLoad={onLoad} />
        <Image source={require('../assets/images/opening-ring.png')} fadeDuration={0} onLoad={onLoad} style={styles.picture} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, zIndex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#16161C' },
  logo: { width: SIZE, height: SIZE },
  picture: { position: 'absolute', width: SIZE, height: SIZE },
  planet: { position: 'absolute', left: 255.5 * U - R, top: 231 * U - R, width: R * 2, height: R * 2, borderRadius: R, overflow: 'hidden', backgroundColor: '#7C5CFF' },
  crater: { position: 'absolute', backgroundColor: '#6648E0' },
});
