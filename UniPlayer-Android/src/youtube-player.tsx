import type { RefObject } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';

/** All the app needs from the web view. (The library's own class type comes out as `never` with this React Native.) */
export type WebHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & { ref?: React.Ref<WebHandle> }>;

// YouTube asks apps to send their package name as the referrer, or the embed refuses to play.
const ORIGIN = 'https://com.giosho.uniplayer';

// Loaded once when the app opens; each song then only switches the video (no new player to load).
// Like the PC: no YouTube buttons, and the title and logo strips are cut off by scaling the video up.
const PAGE = `<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}
#wrap{position:absolute;width:1280px;height:720px;transform-origin:0 0;pointer-events:none}</style></head>
<body><div id="wrap"><div id="p"></div></div>
<script>
var CUT_TOP = 90, CUT_BOTTOM = 70, player, ready = false, pending = null;
function fit() {
  var h = 720 - CUT_TOP - CUT_BOTTOM, w = h * 16 / 9, s = Math.max(innerWidth / w, innerHeight / h);
  var wrap = document.getElementById('wrap');
  wrap.style.transform = 'scale(' + s + ')';
  wrap.style.left = (innerWidth - 1280 * s) / 2 + 'px';
  wrap.style.top = (innerHeight - (720 - CUT_TOP - CUT_BOTTOM) * s) / 2 - CUT_TOP * s + 'px';
}
addEventListener('resize', fit); fit();
function post(o) { window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
function load(id) { if (ready) player.loadVideoById(id); else pending = id; }
var last = '';
function tick() {
  if (!ready) return;
  var s = { t: Math.floor(player.getCurrentTime() || 0), d: Math.floor(player.getDuration() || 0), playing: player.getPlayerState() === 1 };
  var k = JSON.stringify(s);
  if (k !== last) { last = k; post(s); } // nothing new while paused or idle: no message, no redraw
}
setInterval(tick, 500);
function onYouTubeIframeAPIReady() {
  player = new YT.Player('p', {
    width: 1280, height: 720,
    playerVars: { autoplay: 1, playsinline: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3, origin: '${ORIGIN}' },
    events: {
      onReady: function () { ready = true; if (pending) { player.loadVideoById(pending); pending = null; } },
      onStateChange: function (e) { if (e.data === 0) post({ ended: true }); tick(); },
      onError: function (e) { post({ error: e.data }); }
    }
  });
}
</script>
<script src="https://www.youtube.com/iframe_api"></script>
</body></html>`;

export type YouTubeStatus = { t: number; d: number; playing: boolean };

/** Runs a command in the page: load(id), player.pauseVideo(), and so on. */
export function youtube(web: RefObject<WebHandle | null>, js: string) {
  web.current?.injectJavaScript(`try { ${js} } catch (e) {} true;`);
}

export const yt = {
  load: (web: RefObject<WebHandle | null>, id: string) => youtube(web, `load(${JSON.stringify(id)})`),
  play: (web: RefObject<WebHandle | null>) => youtube(web, 'player.playVideo()'),
  pause: (web: RefObject<WebHandle | null>) => youtube(web, 'player.pauseVideo()'),
  stop: (web: RefObject<WebHandle | null>) => youtube(web, 'player.stopVideo()'),
  seek: (web: RefObject<WebHandle | null>, s: number) => youtube(web, `player.seekTo(${s}, true); tick()`),
};

/** The one YouTube player; the app moves it between the mini bar and the Now Playing screen. */
export function YouTubeEngine({
  web, style, onLoaded, onStatus, onEnded, onError,
}: {
  web: RefObject<WebHandle | null>;
  style: StyleProp<ViewStyle>;
  onLoaded: () => void; // a song tapped before the page was ready is loaded then
  onStatus: (s: YouTubeStatus) => void;
  onEnded: () => void;
  onError: (code: number) => void;
}) {
  return (
    // Touches pass through to the bar and buttons underneath; the app has its own controls.
    <View style={[style, styles.noTouch]}>
      <WebView
        ref={web}
        style={styles.fill}
        source={{ html: PAGE, baseUrl: ORIGIN }}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        onLoadEnd={onLoaded}
        onMessage={(e) => {
          const m = JSON.parse(e.nativeEvent.data);
          if (m.ended) onEnded();
          else if (m.error !== undefined) onError(m.error);
          else onStatus(m);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  noTouch: { pointerEvents: 'none', overflow: 'hidden' },
  fill: { flex: 1, backgroundColor: '#000' },
});
