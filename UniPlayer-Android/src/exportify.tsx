import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';

import { C } from '@/playlist-ui';

const WebView = RNWebView as unknown as React.ComponentType<WebViewProps>; // see youtube-player.tsx

/** Runs in exportify.app's pages: the CSV file it makes when you tap Export is sent to the app instead of saved.
 *  exportify hands the file to the browser as a link to an in-page blob that is clicked; that click is caught.
 *  shortcut: if exportify changes how it saves files, nothing arrives; "Open in my browser" still works then. */
export const CATCH = `(function () {
  if (window.__uniCatch) return;
  window.__uniCatch = true;
  var blobs = {};
  var make = URL.createObjectURL;
  URL.createObjectURL = function (b) { var u = make.call(URL, b); blobs[u] = b; return u; };
  function send(a) {
    var b = blobs[a.href];
    if (!b || !/\\.csv$/i.test(a.download || '')) return false;
    b.text().then(function (t) { window.ReactNativeWebView.postMessage(JSON.stringify({ name: a.download, text: t })); });
    return true;
  }
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!send(this)) click.call(this); };
  var fire = EventTarget.prototype.dispatchEvent;
  HTMLAnchorElement.prototype.dispatchEvent = function (e) { return e.type === 'click' && send(this) ? true : fire.call(this, e); };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[download]');
    if (a && send(a)) e.preventDefault();
  }, true);
})(); true;`;

/** exportify.app inside the app: log in with Spotify, tap Export, and the whole playlist comes in. */
export function ExportifyScreen({ onFile, onBrowser, onClose }: {
  onFile: (name: string, text: string) => void;
  onBrowser: () => void; // the same in the phone's browser, which then needs the file picked
  onClose: () => void;
}) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.root}>
        <View style={styles.head}>
          <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
            <Text style={styles.title}>✕</Text>
          </Pressable>
          <Text style={styles.title}>Get the whole playlist</Text>
        </View>
        <Text style={styles.sub}>
          Log in with Spotify, then tap Export next to the playlist. It comes straight into UniPlayer. (Logging in with Google
          doesn’t work inside apps: use your Spotify email, or the phone’s browser below.)
        </Text>
        <WebView
          source={{ uri: 'https://exportify.app/' }}
          injectedJavaScriptBeforeContentLoaded={CATCH}
          onMessage={(e) => {
            try {
              const { name, text } = JSON.parse(e.nativeEvent.data) as { name?: unknown; text?: unknown };
              if (typeof name === 'string' && typeof text === 'string') onFile(name, text);
            } catch {
              // not a message from CATCH
            }
          }}
          style={styles.grow}
        />
        <Pressable onPress={onBrowser} style={styles.browser} accessibilityRole="button">
          <Text style={styles.link}>Open in my browser instead</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 18, fontWeight: '700' },
  sub: { color: C.muted, fontSize: 13, paddingHorizontal: 16, paddingBottom: 8 },
  grow: { flex: 1 },
  browser: { padding: 14, alignItems: 'center' },
  link: { color: C.accent, fontSize: 15, fontWeight: '700' },
});
