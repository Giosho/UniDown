import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as Network from 'expo-network';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { getJson } from '@/net';
import { installUpdate } from '@/online';
import { C } from '@/playlist-ui';
import { mayClose } from '@/quiet';

const RELEASES = 'https://api.github.com/repos/Giosho/UniDown/releases?per_page=100';

type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string; size: number; browser_download_url: string }[] };
type Update = { version: string; url: string; size: number };

function isNewer(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const k = [0, 1, 2].find((i) => (x[i] ?? 0) !== (y[i] ?? 0));
  return k !== undefined && (x[k] ?? 0) > (y[k] ?? 0);
}

/** The newest published UniPlayer for Android, if it is newer than `current`. The same page has the other apps' releases too. */
export function newest(releases: Release[], current: string): Update | undefined {
  return releases
    .filter((r) => /^android-v\d+(\.\d+)*$/.test(r.tag_name) && !r.draft && !r.prerelease)
    .flatMap((r) => r.assets.filter((a) => a.name.endsWith('.apk')).map((a) => ({ version: r.tag_name.slice(9), url: a.browser_download_url, size: a.size })))
    .sort((a, b) => (isNewer(a.version, b.version) ? -1 : 1))
    .find((u) => isNewer(u.version, current));
}

// The update is kept in the app's own files (the cache can be emptied while it downloads), with its version beside it.
const apk = () => new File(Paths.document, 'update.apk');
const marker = () => new File(Paths.document, 'update.txt');

/** Updates by itself: a new version is looked up when the app opens, downloaded in the background on Wi-Fi, and
 *  installed when you leave the app while nothing plays. The bar lets you do it yourself (on mobile data too). */
export function UpdateBar({ playing }: { playing: boolean }) {
  const [update, setUpdate] = useState<Update>();
  const [ready, setReady] = useState(false); // downloaded, waiting to be installed
  const [percent, setPercent] = useState<number | null>(null); // while you watch it download
  const [hidden, setHidden] = useState(false);
  const quiet = useRef(!playing);
  quiet.current = !playing;

  useEffect(() => {
    const current = Constants.expoConfig?.version;
    if (!current) return;
    (async () => {
      const found = newest(await getJson(RELEASES), current);
      const have = marker().exists ? marker().textSync() : '';
      if (!found) {
        if (apk().exists) apk().delete(); // installed already
        return;
      }
      setUpdate(found);
      if (have === found.version && apk().exists) return setReady(true);
      const net = await Network.getNetworkStateAsync();
      if (net.type === Network.NetworkStateType.WIFI) await download(found, false); // mobile data: only when you tap
    })().catch(() => {}); // offline: next time
  }, []);

  async function download(u: Update, shown: boolean) {
    if (apk().exists) apk().delete();
    if (marker().exists) marker().delete();
    let at = 0;
    const onProgress = ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) => {
      const p = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 100) : 0;
      if (shown && p !== at) setPercent((at = p));
    };
    await File.createDownloadTask(u.url, apk(), { onProgress }).downloadAsync();
    marker().create();
    marker().write(u.version);
    setReady(true);
  }

  // Leaving the app with nothing playing or downloading: the update goes in then, so it interrupts nothing. Once per run;
  // if Android wants its "Install?" window and can't show it now, the bar offers it next time.
  const tried = useRef(false);
  useEffect(() => {
    if (!ready) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background' || !quiet.current || !mayClose() || tried.current) return;
      tried.current = true;
      installUpdate(apk().uri).catch(() => {});
    });
    return () => sub.remove();
  }, [ready]);

  async function now(u: Update) {
    try {
      if (!ready) {
        setPercent(0);
        await download(u, true);
      }
      await installUpdate(apk().uri);
    } catch (e) {
      Alert.alert(`Could not get UniPlayer ${u.version}`, e instanceof Error ? e.message : String(e));
    } finally {
      setPercent(null);
    }
  }

  if (!update || hidden) return null;
  return (
    <View style={styles.bar}>
      <Text style={styles.text}>
        {percent !== null
          ? `Downloading the update… ${percent}%`
          : ready
            ? `UniPlayer ${update.version} is ready. It installs when you leave the app.`
            : `UniPlayer ${update.version} is out (${Math.round(update.size / 1e6)} MB)`}
      </Text>
      {percent === null && (
        <>
          <Pressable onPress={() => now(update)} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>{ready ? 'Install now' : 'Update'}</Text>
          </Pressable>
          <Pressable onPress={() => setHidden(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Not now">
            <Text style={styles.text}>✕</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.surface, borderRadius: 12, marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 14, paddingVertical: 10 },
  text: { color: C.text, fontSize: 14, flexShrink: 1 },
  button: { marginLeft: 'auto', backgroundColor: C.accent, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 7 },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});

if (__DEV__) {
  const r = (tag_name: string, draft = false) => ({ tag_name, draft, prerelease: false, assets: [{ name: 'a.apk', size: 1, browser_download_url: tag_name }] });
  const all = [r('v2.0.0'), r('android-v0.9.0'), r('android-v0.16.0'), r('android-v0.17.0', true)];
  console.assert(newest(all, '0.15.2')?.version === '0.16.0' && !newest(all, '0.16.0') && newest(all, '0.2.0')?.version === '0.16.0', 'newest');
}
