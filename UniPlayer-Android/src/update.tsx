import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { getJson } from '@/net';
import { installApk } from '@/online';
import { C } from '@/playlist-ui';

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

/** "A new version is ready", looked up once when the app opens; a tap downloads it and opens Android's installer. */
export function UpdateBar() {
  const [update, setUpdate] = useState<Update>();
  const [percent, setPercent] = useState<number | null>(null); // while it downloads

  useEffect(() => {
    const current = Constants.expoConfig?.version;
    if (!current) return;
    getJson(RELEASES).then((r) => setUpdate(newest(r, current)), () => {}); // offline: next time
  }, []);

  if (!update) return null;

  async function install({ url, version }: Update) {
    setPercent(0);
    try {
      const file = new File(Paths.cache, 'update.apk');
      if (file.exists) file.delete();
      let shown = 0;
      const onProgress = ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) => {
        const p = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 100) : 0;
        if (p !== shown) setPercent((shown = p));
      };
      await File.createDownloadTask(url, file, { onProgress }).downloadAsync();
      installApk(file.contentUri);
    } catch (e) {
      Alert.alert(`Could not get UniPlayer ${version}`, e instanceof Error ? e.message : String(e));
    } finally {
      setPercent(null);
    }
  }

  return (
    <View style={styles.bar}>
      <Text style={styles.text}>{percent === null ? `UniPlayer ${update.version} is ready (${Math.round(update.size / 1e6)} MB)` : `Downloading the update… ${percent}%`}</Text>
      {percent === null && (
        <>
          <Pressable onPress={() => install(update)} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>Update</Text>
          </Pressable>
          <Pressable onPress={() => setUpdate(undefined)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Not now">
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
