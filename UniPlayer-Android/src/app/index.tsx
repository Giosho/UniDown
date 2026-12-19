import { createAudioPlaylist, setAudioModeAsync, useAudioPlaylistStatus, type AudioPlaylistLoopMode } from 'expo-audio';
import * as MediaLibrary from 'expo-media-library/legacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, type LayoutRectangle, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, ToastAndroid, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';

import { formatTime, loadLibrary, makeQueue, shuffleAll, type Playlist, type Song } from '@/library';
import { Home, TabBar, type Section } from '@/home';
import { addSong, forgetLinks, prepare, removeAt, save, search, toSong, type Result } from '@/online';
import { Artists, trackKey, type Request } from '@/artists';
import { artistIn, artistsIn, artistsLike, cleanArtist, pictureOf, type Artist, type Track } from '@/discography';
import { AddSheet, Art, PlaylistSheet, QueueSheet, SaveMark } from '@/playlist-ui';
import { dropCover, keepCover, loadMine, saveMine, summary, type MyPlaylist } from '@/playlists';
import { MiniBar, NowPlaying, type Controls, type Playing } from '@/now-playing';
import { YouTubeEngine, yt, type WebHandle, type YouTubeStatus } from '@/youtube-player';
import { afterFailure, findVideo, insertAfter, itemArtist, itemDuration, itemKey, itemTitle, playable, resultOf, runAround, type Item } from '@/queue';
import { loadHistory, most, played, recent } from '@/history';
import { listen } from '@/listening';
import { flip, isSaved, keepSaved, loadSaved, type Saved } from '@/saved';
import { Recap } from '@/recap';
import { offerCrashReport } from '@/crash';
import { UpdateBar } from '@/update';

const C = { bg: '#16161C', surface: '#20202A', hover: '#2B2B38', text: '#F2F2F7', muted: '#9A9AAE', accent: '#7C5CFF', track: '#33333F' };
const REPEAT: AudioPlaylistLoopMode[] = ['none', 'all', 'single'];
const REPEAT_LABEL = { none: 'Repeat off', all: 'Repeat all', single: 'Repeat one' };
const SLEEP = [15, 30, 60]; // minutes; then "end of song", then off

const song = (s: Song): Item => ({ kind: 'song', song: s });
const thumbOf = (i?: Item) => {
  const r = i && resultOf(i);
  return r ? `https://i.ytimg.com/vi/${r.id}/hqdefault.jpg` : undefined;
};

// One player for the whole app run, so music keeps playing whatever the screen does.
const player = createAudioPlaylist({ loop: 'none' });

type View_ = { key: string; name: string; kind: 'FOLDER' | 'PLAYLIST' | 'HISTORY' | 'SAVED'; rows: Item[]; cover?: string; mine?: MyPlaylist };

export default function Library() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [selected, setSelected] = useState('folder:All songs');
  const [mine, setMine] = useState<MyPlaylist[]>(loadMine);
  // The New/Edit sheet: which playlist (null for a new one), and a song to put in the new one.
  const [sheet, setSheet] = useState<{ editing: MyPlaylist | null; item?: Item } | null>(null);
  const [addFor, setAddFor] = useState<Item | null>(null);
  const [reorder, setReorder] = useState(false);
  const [loading, setLoading] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<AudioPlaylistLoopMode>('none');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result[] | null>(null);
  const [band, setBand] = useState<Artist | null>(null); // the artist the search is about, above the songs
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const searchCount = useRef(0);
  const [section, setSection] = useState<Section>('home'); // the bottom tab bar
  const [findArtists, setFindArtists] = useState(false); // Search tab: songs or artists
  const [artistRequest, setArtistRequest] = useState<Request | null>(null);
  const [saved, setSaved] = useState(loadSaved);
  const savedFrom = useRef<Section>('library'); // the tab a saved album or artist was opened from
  const [trackStatus, setTrackStatus] = useState<Record<string, string>>({});
  const [history, setHistory] = useState(loadHistory);
  const [sleep, setSleep] = useState<{ label: string; until?: number; end?: string } | null>(null);
  // ---- The queue ----
  // Everything lined up to play (a folder, a playlist, search results, an album, plus what you queued),
  // and which one plays now. The app's own player holds the run of downloaded items around it (from
  // `base`), so those follow on with no gap and the lock screen can skip through them.
  const [items, setItems] = useState<Item[]>([]);
  const [pos, setPos] = useState(0); // the item playing when the app's own player isn't (YouTube, or finding it)
  const [base, setBase] = useState(0);
  const [queue, setQueue] = useState<Song[]>([]); // what the app's own player holds
  const [tick, setTick] = useState(0); // a download finished: the player's run may grow
  const [upNextOpen, setUpNextOpen] = useState(false);
  // The item picked last; a lookup or download that finishes later for an earlier pick must not start it.
  const wanted = useRef('');
  // ---- YouTube's player, used while a song isn't downloaded yet ----
  const web = useRef<WebHandle>(null);
  const [youtube, setYoutube] = useState<Result | null>(null);
  const [ytStatus, setYtStatus] = useState<YouTubeStatus>({ t: 0, d: 0, playing: false });
  const [open, setOpen] = useState(false); // the Now Playing screen
  const [slots, setSlots] = useState<{ mini?: LayoutRectangle; full?: LayoutRectangle }>({});
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const rootRef = useRef<React.ComponentRef<typeof View>>(null);

  const status = useAudioPlaylistStatus(player);
  const native = !youtube && queue.length > 0;
  const index = native ? base + status.currentIndex : pos;
  const nowItem: Item | undefined = items[index];
  const nowKey = nowItem ? itemKey(nowItem) : '';

  async function refresh() {
    setLoading(true);
    try {
      setPlaylists(await loadLibrary());
    } finally {
      setLoading(false);
    }
  }

  function askPermission() {
    return MediaLibrary.requestPermissionsAsync(false, ['audio']).then(({ granted, canAskAgain }) => {
      setAllowed(granted);
      if (granted) refresh();
      else if (!canAskAgain) Linking.openSettings();
    });
  }

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
    askPermission();
    offerCrashReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new song started (by the app, or the lock screen's buttons): show it on the lock screen and note it.
  useEffect(() => {
    if (!nowItem) return;
    player.updateLockScreenMetadata({ title: itemTitle(nowItem), artist: cleanArtist(itemArtist(nowItem)) || 'UniPlayer', artworkUrl: thumbOf(nowItem) });
    setHistory((h) => played(h, nowItem));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowKey]);

  /** Lines up `list` and plays item `i`. */
  function playItems(list: Item[], i: number) {
    misses.current = 0;
    retried.current = '';
    picked.current = itemKey(list[i]);
    setItems(list);
    goTo(list, i);
  }
  const picked = useRef(''); // the song you tapped: if it won't play you are told, not sent to another one
  const resumeAt = useRef(0); // where the next song to start goes on from, after it broke off

  // Songs in a row that wouldn't play; back to 0 once one does. Skipping stops at 5, so being offline doesn't run
  // through the whole queue.
  const misses = useRef(0);
  const maySkip = (list: Item[], i: number) => i + 1 < list.length && ++misses.current < 5;

  /** Plays item `i`, from `at` seconds. With `skip` (the queue moving on by itself) a song that can't be had is passed over. */
  async function goTo(list: Item[], i: number, skip = false, at = 0) {
    resumeAt.current = at;
    const item = list[i];
    const key = itemKey(item);
    wanted.current = key;
    setPos(i);
    if (playable(item)) return startRun(list, i);
    // Stop the song before while this one is found, so the screen and lock screen never show a mix of the two.
    if (youtube) yt.stop(web);
    setYoutube(null);
    player.clear();
    setQueue([]);
    let r = resultOf(item);
    if (!r && item.kind === 'track') {
      const tk = trackKey(item.t);
      setTrackStatus((s) => ({ ...s, [tk]: 'Finding the song…' }));
      try {
        r = await findVideo(item.t);
        setTrackStatus((s) => ({ ...s, [tk]: r ? '' : 'Not found on YouTube.' }));
      } catch (e) {
        setTrackStatus((s) => ({ ...s, [tk]: e instanceof Error ? e.message : 'Failed' }));
      }
      if (wanted.current !== key) return; // another song was picked meanwhile
      if (!r) {
        if (skip && maySkip(list, i)) goTo(list, i + 1, true);
        return;
      }
    }
    if (r) playOnline(r, list, i, key, skip);
  }

  /** Puts the downloaded run around item `i` into the app's own player and starts `i`. */
  function startRun(list: Item[], i: number) {
    const { start, songs } = runAround(list, i, playable);
    if (youtube) yt.stop(web);
    setYoutube(null);
    setBase(start);
    player.clear();
    for (const s of songs) addSong(player, s);
    player.skipTo(i - start);
    if (resumeAt.current) player.seekTo(resumeAt.current);
    prepare(player); // after an error it would stay silent
    player.play();
    player.setActiveForLockScreen(
      true,
      { title: itemTitle(list[i]), artist: cleanArtist(itemArtist(list[i])) || 'UniPlayer', artworkUrl: thumbOf(list[i]) },
      { showNextTrack: true, showPreviousTrack: true },
    );
    setQueue(songs);
  }

  function playOnline(r: Result, list: Item[], i: number, key: string, skip: boolean) {
    // Get the stream's link (a few tenths of a second, see online.ts), then play it through the app's own
    // player: YouTube's in-page player stops when the screen locks, the app's player holds a media session.
    // shortcut: the YouTube in-page player (youtube-player.tsx, the `youtube`/`ytStatus` paths) is now unused —
    // remove it if instant online playback is dropped for good.
    return withBusy(r, 'Loading…', async () => {
      try {
        await toSong(r);
      } catch (e) {
        if (!skip || wanted.current !== key || !maySkip(list, i)) throw e;
        return void goTo(list, i + 1, true);
      }
      if (wanted.current === key) startRun(list, i);
    });
  }

  // Playback failed, usually a link that expired or stopped working on another network: get new links and go on.
  // The error is in one status only, followed at once by others, so it is caught here and not from `status`.
  const [failure, setFailure] = useState<{ at: number; left: number; why: string } | null>(null);
  const retried = useRef(''); // the song that got a new link last
  useEffect(() => {
    const sub = player.addListener('playlistStatusUpdate', (s) => {
      const error = (s as { error?: { message?: string; code?: number } }).error;
      if (error)
        setFailure({
          at: s.currentTime,
          left: s.duration ? s.duration - s.currentTime : Infinity, // no duration: it never got to load
          // 2001 and 2002 are the player's codes for a lost and a too slow connection.
          why: error.code === 2001 || error.code === 2002 ? 'The connection was lost. Check your internet and try again.' : `${error.message} (${error.code})`,
        });
      else if (s.playing && s.currentTime > 1) {
        misses.current = 0;
        picked.current = ''; // it plays; if it breaks off later, the queue just goes on
      }
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!failure || !native) return;
    const { at, left, why } = failure;
    const k = afterFailure(items.length, index, left, repeat, (n) => itemKey(items[n]) === retried.current);
    forgetLinks();
    if (k !== index && left >= 10) { // this song failed twice (with less left, it is the next one that broke)
      if (nowKey === picked.current) return Alert.alert(`Could not play "${nowItem ? itemTitle(nowItem) : ''}"`, why);
      ToastAndroid.show(`Skipped a song: ${why}`, ToastAndroid.LONG);
    }
    if (k >= items.length || ++misses.current >= 5) return;
    retried.current = itemKey(items[k]);
    goTo(items, k, true, k === index ? at : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failure]);

  // Get the next item found and downloaded while this one plays, so it follows on at once.
  useEffect(() => {
    const nx = items[index + 1];
    if (!nx || playable(nx)) return;
    (async () => {
      const r = resultOf(nx) ?? (nx.kind === 'track' ? await findVideo(nx.t) : undefined);
      if (r) await toSong(r);
      setTick((t) => t + 1);
    })().catch(() => {});
  }, [items, index]);

  // Downloads that line up right after the player's run join it, so it plays them with no gap.
  useEffect(() => {
    if (!native) return;
    const extra: Song[] = [];
    for (let k = base + queue.length; k < items.length; k++) {
      const s = playable(items[k]);
      if (!s) break;
      extra.push(s);
    }
    if (!extra.length) return;
    for (const s of extra) addSong(player, s);
    setQueue([...queue, ...extra]);
  }, [tick, items, base, queue, native]);

  /** Changes what comes after the song playing now; the player's run is cut after it and grows back. */
  function setUpcoming(next: Item[]) {
    if (native) {
      for (let k = player.trackCount - 1; k > status.currentIndex; k--) removeAt(player, k);
      setQueue(queue.slice(0, status.currentIndex + 1));
    }
    setItems(next);
  }

  function enqueue(item: Item, nextUp: boolean) {
    setAddFor(null);
    if (!nowItem) return playItems([item], 0);
    setUpcoming(insertAfter(items, index, [item], nextUp));
    ToastAndroid.show(nextUp ? 'Plays next' : 'Added to the queue', ToastAndroid.SHORT);
  }

  // Repeat-all is the player's own only when its run is the whole queue; otherwise the app wraps around.
  const loop: AudioPlaylistLoopMode = repeat === 'all' && !(base === 0 && queue.length === items.length) ? 'none' : repeat;
  useEffect(() => {
    player.loop = loop;
  }, [loop]);

  async function runSearch() {
    if (!query.trim()) return;
    setSearching(true);
    setResults([]);
    setBand(null);
    const thisSearch = ++searchCount.current;
    const artists = artistsLike(query.trim()).catch((): Artist[] => []); // the songs are what counts here
    try {
      const found = await search(query.trim());
      if (thisSearch !== searchCount.current) return; // you searched for something else meanwhile
      setResults(found);
      // The likeliest taps, downloaded one at a time (never at once, which slows the phone) so they start instantly.
      preload(found.slice(0, 3), thisSearch);
      artists.then(async (list) => {
        const a = artistIn(list, query.trim(), found);
        if (!a || thisSearch !== searchCount.current) return;
        setBand(a);
        const cover = await pictureOf(Number(a.id));
        if (cover && thisSearch === searchCount.current) setBand({ ...a, cover });
      });
    } catch (e) {
      if (thisSearch === searchCount.current) Alert.alert('Search failed', String(e));
    } finally {
      if (thisSearch === searchCount.current) setSearching(false);
    }
  }

  // Fetches the likeliest taps in the background, one at a time, so they start instantly.
  async function preload(top: Result[], thisSearch: number) {
    for (const r of top) {
      if (thisSearch !== searchCount.current) return; // a newer search took over
      try {
        await toSong(r);
        setBusy((b) => (r.id in b ? b : { ...b, [r.id]: 'Ready to play' }));
      } catch {
        // a tap on it will show the error
      }
    }
  }

  /** Shows "what" next to a result while the work runs, and the error if it fails. */
  async function withBusy(r: Result, what: string, work: () => Promise<unknown>, done = '') {
    setBusy((b) => ({ ...b, [r.id]: what }));
    try {
      await work();
      setBusy((b) => ({ ...b, [r.id]: done }));
    } catch (e) {
      setBusy((b) => ({ ...b, [r.id]: 'Failed' }));
      Alert.alert(`Could not get "${r.title}"`, String(e));
    }
  }
  const saveOnline = (r: Result) => withBusy(r, 'Downloading…', () => save(r).then(refresh), 'Downloaded');

  async function saveAlbum(tracks: Track[]) {
    ToastAndroid.show('Downloading the album to Download/UniPlayer…', ToastAndroid.SHORT);
    for (const t of tracks) {
      const tk = trackKey(t);
      setTrackStatus((s) => ({ ...s, [tk]: 'Downloading…' }));
      try {
        const r = await findVideo(t);
        if (!r) throw new Error('Not found on YouTube.');
        await save(r);
        setTrackStatus((s) => ({ ...s, [tk]: 'Downloaded' }));
      } catch (e) {
        setTrackStatus((s) => ({ ...s, [tk]: e instanceof Error ? e.message : 'Failed' }));
      }
    }
    refresh();
  }

  // ---- What the library shows ----
  // Rebuilt only when the library changes, not on every playback tick (status updates several times a second).
  const views = useMemo<View_[]>(() => {
    const byId = new Map(playlists[0]?.songs.map((s) => [s.id, s]));
    // A phone song from the history or a playlist is looked up fresh, so a deleted one just drops out.
    const fresh = (i: Item): Item[] => (i.kind !== 'song' ? [i] : byId.has(i.song.id) ? [song(byId.get(i.song.id)!)] : []);
    return [
      { key: 'saved:songs', name: 'Saved songs', kind: 'SAVED' as const, rows: saved.songs.flatMap(fresh) },
      ...playlists.slice(0, 1).map((p) => ({ key: `folder:${p.name}`, name: p.name, kind: 'FOLDER' as const, rows: p.songs.map(song) })),
      { key: 'history:Recently played', name: 'Recently played', kind: 'HISTORY' as const, rows: recent(history).flatMap(fresh) },
      { key: 'history:Most played', name: 'Most played', kind: 'HISTORY' as const, rows: most(history).flatMap(fresh) },
      ...playlists.slice(1).map((p) => ({ key: `folder:${p.name}`, name: p.name, kind: 'FOLDER' as const, rows: p.songs.map(song) })),
      ...mine.map((m) => ({
        key: `mine:${m.name}`,
        name: m.name,
        kind: 'PLAYLIST' as const,
        cover: m.cover,
        mine: m,
        rows: m.ids.flatMap((id) => (byId.has(id) ? [song(byId.get(id)!)] : m.online?.[id] ? [m.online[id]] : [])),
      })),
    ];
  }, [playlists, history, mine, saved.songs]);
  // The Library's lists of saved albums and artists, which are opened and not played like the others.
  const savedRows: { id: number | string; name: string; sub: string; cover: string; open: Request }[] | null =
    selected === 'saved:albums'
      ? saved.albums.map((a) => ({ id: a.id, name: a.name, sub: [a.by.name, a.year].filter(Boolean).join(' · '), cover: a.cover, open: { album: a } }))
      : selected === 'saved:artists'
        ? saved.artists.map((a) => ({ id: a.id, name: a.name, sub: a.about, cover: a.cover, open: { artist: a } }))
        : null;
  const view = savedRows ? undefined : (views.find((v) => v.key === selected) ?? views[0]);
  const rows = view?.rows ?? [];

  function changeMine(next: MyPlaylist[]) {
    setMine(next);
    saveMine(next);
  }

  function changeSaved(next: Saved) {
    setSaved(next);
    keepSaved(next);
  }

  function toggleSong(item: Item) {
    ToastAndroid.show(isSaved(saved.songs, item) ? 'Removed from Saved songs' : 'Saved to your Library', ToastAndroid.SHORT);
    changeSaved({ ...saved, songs: flip(saved.songs, item) });
  }

  /** Adds an item to a playlist's list; an online one keeps its details so it can be played later. */
  function withItem(p: MyPlaylist, item: Item): MyPlaylist {
    // An album song already found on YouTube is kept as that video, so it plays without a new search.
    const r = item.kind === 'track' ? resultOf(item) : undefined;
    const it: Item = r ? { kind: 'online', r } : item;
    const key = itemKey(it);
    if (p.ids.includes(key)) return p;
    return { ...p, ids: [...p.ids, key], online: it.kind === 'song' ? p.online : { ...p.online, [key]: it } };
  }

  async function finishSheet(name: string, cover: string | undefined) {
    if (!sheet) return;
    const old = sheet.editing;
    // A newly picked picture is copied into the app; a replaced or removed one is deleted.
    const kept = cover && cover !== old?.cover ? await keepCover(cover) : cover;
    if (old?.cover && old.cover !== kept) dropCover(old.cover);
    if (old) {
      changeMine(mine.map((p) => (p === old ? { ...p, name, cover: kept } : p)));
      setSelected(`mine:${name}`);
    } else {
      const fresh: MyPlaylist = { name, cover: kept, ids: [] };
      changeMine([...mine, sheet.item ? withItem(fresh, sheet.item) : fresh]);
      if (sheet.item) ToastAndroid.show(`Added to ${name}`, ToastAndroid.SHORT);
      else setSelected(`mine:${name}`);
    }
    setSheet(null);
  }

  function deletePlaylist() {
    const old = sheet?.editing;
    if (!old) return;
    dropCover(old.cover);
    changeMine(mine.filter((p) => p !== old));
    setSelected('folder:All songs');
    setSheet(null);
  }

  function addTo(p: MyPlaylist, item: Item) {
    changeMine(mine.map((m) => (m === p ? withItem(m, item) : m)));
    ToastAndroid.show(`Added to ${p.name}`, ToastAndroid.SHORT);
    setAddFor(null);
  }

  function removeFromCurrent(item: Item) {
    const key = itemKey(item);
    changeMine(mine.map((m) => (m === view?.mine ? { ...m, ids: m.ids.filter((id) => id !== key) } : m)));
    setAddFor(null);
  }

  /** Moves row `j` of the open playlist one place up (-1) or down (+1). */
  function move(j: number, by: -1 | 1) {
    const m = view?.mine;
    const other = rows[j + by];
    if (!m || !other) return;
    const ids = [...m.ids];
    const a = ids.indexOf(itemKey(rows[j]));
    const b = ids.indexOf(itemKey(other));
    [ids[a], ids[b]] = [ids[b], ids[a]];
    changeMine(mine.map((x) => (x === m ? { ...x, ids } : x)));
  }

  function playList(shuffled: boolean) {
    if (!rows.length) return;
    setShuffle(shuffled);
    playItems(shuffled ? shuffleAll(rows) : rows, 0);
  }

  // ---- Artists ----
  function openRequest(r: Request) {
    setSection('search');
    setFindArtists(true);
    setArtistRequest(r);
  }

  /** The artist of something playable; a YouTube video's by its account, since many share a name. */
  function openArtistOf(i: Item) {
    const r = i.kind === 'online' ? i.r : i.kind === 'track' ? i.t.video : undefined;
    openRequest(r ? { video: r } : { name: cleanArtist(itemArtist(i)) });
  }

  function openSaved(r: Request) {
    savedFrom.current = section;
    openRequest(r);
  }

  // ---- One set of controls, whether the app's player or YouTube's is playing ----
  const time = youtube ? ytStatus.t : status.currentTime;

  function pauseAll() {
    if (youtube) {
      yt.pause(web);
      setYtStatus((s) => ({ ...s, playing: false }));
    } else player.pause();
  }

  function next() {
    const k = index + 1;
    if (native && k < base + queue.length) {
      player.next();
      prepare(player); // in case the last song failed
    } else if (k < items.length) goTo(items, k, true);
    else if (repeat === 'all' && items.length) goTo(items, 0, true);
    else pauseAll(); // the end of the queue
  }

  function previous() {
    if (time > 3) return seek(0); // like most players: first back to the start of the song
    const k = index - 1;
    if (native && k >= base) player.previous();
    else if (k >= 0) goTo(items, k);
    else seek(0);
  }

  function seek(seconds: number) {
    if (youtube) {
      yt.seek(web, seconds);
      setYtStatus((s) => ({ ...s, t: seconds })); // show the new spot at once
    } else player.seekTo(seconds);
  }

  function toggle() {
    if (youtube) {
      if (ytStatus.playing) yt.pause(web);
      else yt.play(web);
      setYtStatus((s) => ({ ...s, playing: !s.playing }));
    } else if (status.playing) player.pause();
    else {
      prepare(player); // in case the song failed
      player.play();
    }
  }

  function youtubeEnded() {
    if (repeat === 'single') {
      seek(0);
      yt.play(web);
    } else next();
  }

  // The player played the last song of its run: go on to the next item, which still had to be fetched.
  useEffect(() => {
    if (status.didJustFinish && native && loop === 'none' && status.currentIndex === queue.length - 1) next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.didJustFinish]);

  // The song finished downloading while YouTube's player plays it: switch to the app's own player at the
  // same spot now, while the app is open, since Android only lets an app start playing in the background
  // (screen off, app closed) if it was already playing in the app's own player.
  const youtubeReady = youtube && busy[youtube.id] === 'Ready to play' ? youtube : null;
  useEffect(() => {
    if (!youtubeReady || AppState.currentState !== 'active') return;
    const at = ytStatus.t;
    const wasPlaying = ytStatus.playing;
    const key = itemKey(items[pos]);
    toSong(youtubeReady).then(() => {
      if (wanted.current !== key) return;
      startRun(items, pos);
      player.seekTo(at);
      if (!wasPlaying) player.pause();
    }, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeReady]);

  // The phone was locked or the app left while YouTube's player was playing: carry on in the app's own
  // player from the same spot, since YouTube's player stops with the screen.
  useEffect(() => {
    if (!youtube || !ytStatus.playing) return;
    const r = youtube;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      sub.remove();
      const at = ytStatus.t;
      const key = itemKey(items[pos]);
      toSong(r).then(
        () => {
          if (wanted.current !== key) return;
          startRun(items, pos);
          player.seekTo(at);
        },
        () => {},
      );
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtube, ytStatus.playing, ytStatus.t]);

  // The sleep timer: checked as the song plays, which keeps working with the screen off.
  useEffect(() => {
    if (!sleep) return;
    if ((sleep.until && Date.now() >= sleep.until) || (sleep.end !== undefined && sleep.end !== nowKey)) {
      pauseAll();
      setSleep(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.currentTime, ytStatus.t, nowKey, sleep]);

  function cycleSleep() {
    const at = sleep ? SLEEP.findIndex((m) => `${m} min` === sleep.label) : -1;
    if (!sleep) setSleep({ label: `${SLEEP[0]} min`, until: Date.now() + SLEEP[0] * 60000 });
    else if (at >= 0 && at + 1 < SLEEP.length) setSleep({ label: `${SLEEP[at + 1]} min`, until: Date.now() + SLEEP[at + 1] * 60000 });
    else if (at >= 0) setSleep({ label: 'End of song', end: nowKey });
    else setSleep(null);
  }

  const thumb = thumbOf(nowItem);
  const playingNow: Playing | null = youtube
    ? {
        title: nowItem ? itemTitle(nowItem) : youtube.title,
        artist: cleanArtist(youtube.artist),
        thumb: `https://i.ytimg.com/vi/${youtube.id}/hqdefault.jpg`,
        video: true,
        status: busy[youtube.id] === 'Downloading for offline play…' ? 'Playing from YouTube · saving for offline' : '',
        playing: ytStatus.playing,
        time: ytStatus.t,
        duration: ytStatus.d || youtube.duration,
      }
    : native && nowItem
      ? {
          title: itemTitle(nowItem),
          artist: cleanArtist(itemArtist(nowItem)),
          thumb,
          video: false,
          status: '',
          playing: status.playing,
          time: status.currentTime,
          duration: status.duration,
        }
      : null;

  // Listening time for the yearly recap: counted as the song moves on, which also works with the screen off.
  const heard = useRef({ key: '', t: 0, when: 0 });
  useEffect(() => {
    const h = heard.current;
    const step = time - h.t;
    const clock = (Date.now() - h.when) / 1000;
    heard.current = { key: nowKey, t: time, when: Date.now() };
    // A new song, a pause or a jump (the song moved on faster than the clock) isn't listening.
    if (h.key === nowKey && nowItem && playingNow?.playing && step > 0 && step <= clock + 1)
      listen({ key: nowKey, title: itemTitle(nowItem), artist: cleanArtist(itemArtist(nowItem)) }, step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time]);
  const [recapOpen, setRecapOpen] = useState(false);

  const upNext = items.slice(index + 1);
  const controls: Controls = {
    toggle,
    next,
    previous,
    seek,
    shuffle,
    onShuffle: () => setShuffle(!shuffle),
    repeatLabel: REPEAT_LABEL[repeat],
    repeatOn: repeat !== 'none',
    onRepeat: () => setRepeat(REPEAT[(REPEAT.indexOf(repeat) + 1) % REPEAT.length]),
    onArtist: () => {
      setOpen(false);
      if (nowItem) openArtistOf(nowItem);
    },
    saved: !!nowItem && isSaved(saved.songs, nowItem),
    onSave: () => nowItem && toggleSong(nowItem),
    sleepLabel: sleep?.label ?? 'Sleep',
    onSleep: cycleSleep,
    onQueue: () => setUpNextOpen(true),
    upNext: upNext.length,
  };

  // Where the YouTube player sits: over the Now Playing video, the mini bar's picture, or out of sight.
  const slot = youtube ? (open ? slots.full : slots.mini) : undefined;
  const videoStyle = slot
    ? { position: 'absolute' as const, left: slot.x - origin.x, top: slot.y - origin.y, width: slot.width, height: slot.height, borderRadius: open ? 12 : 6, overflow: 'hidden' as const }
    : styles.hiddenVideo;

  const chip = (p: View_) => (
    <Pressable
      key={p.key}
      onPress={() => {
        setSelected(p.key);
        setReorder(false);
      }}
      style={[styles.chip, p.key === view?.key && styles.chipOn, !!p.mine && styles.mineChip]}>
      {!!p.mine && <Art name={p.name} cover={p.cover} mine size={22} />}
      <Text style={styles.text}>{p.name}</Text>
    </Pressable>
  );

  if (allowed === false) {
    return (
      <SafeAreaView style={[styles.screen, styles.center]}>
        <Text style={styles.text}>UniPlayer needs access to the music on this phone.</Text>
        <Pressable style={styles.accentBtn} onPress={askPermission}>
          <Text style={styles.text}>Allow access</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <View
      ref={rootRef}
      style={styles.root}
      onLayout={() => rootRef.current?.measureInWindow((x, y) => setOrigin({ x, y }))}>
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <Text style={styles.title}>{section === 'home' ? 'Home' : section === 'search' ? 'Search' : 'Library'}</Text>
      <UpdateBar />

      {section === 'search' && (
        <View style={styles.chipRow}>
          {([false, true] as const).map((artists) => (
            <Pressable
              key={String(artists)}
              onPress={() => setFindArtists(artists)}
              style={[styles.chip, findArtists === artists && styles.chipOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: findArtists === artists }}>
              <Text style={styles.text}>{artists ? 'Artists' : 'Songs'}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {section === 'search' && !findArtists && (
        <View style={styles.searchRow}>
          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setQuery('')} // opening the bar starts a new search
            onSubmitEditing={runSearch}
            placeholder="Search songs on YouTube"
            placeholderTextColor={C.muted}
            returnKeyType="search"
          />
          {(!!results || !!query) && (
            <Pressable
              accessibilityLabel="Clear the search"
              onPress={() => {
                setResults(null);
                setQuery('');
              }}
              style={styles.clear}
              hitSlop={8}>
              <Text style={styles.text}>✕</Text>
            </Pressable>
          )}
        </View>
      )}

      {section === 'home' ? (
        <Home
          views={views}
          saved={saved}
          onSaved={openSaved}
          thumbOf={thumbOf}
          onPlay={playItems}
          onRecap={() => setRecapOpen(true)}
          onOpen={(key) => {
            setSelected(key);
            setReorder(false);
            setSection('library');
          }}
        />
      ) : section === 'search' && findArtists ? (
        <Artists
          suggestions={artistsIn(playlists[0]?.songs.map((s) => s.title) ?? [])}
          request={artistRequest}
          onRequested={() => setArtistRequest(null)}
          onLeave={() => setSection(savedFrom.current)}
          saved={saved}
          onSaveArtist={(a) => changeSaved({ ...saved, artists: flip(saved.artists, a) })}
          onSaveAlbum={(a) => changeSaved({ ...saved, albums: flip(saved.albums, a) })}
          onSaveSong={(t) => toggleSong({ kind: 'track', t })}
          status={trackStatus}
          playing={nowItem?.kind === 'track' ? trackKey(nowItem.t) : null}
          onPlay={(tracks, i) => playItems(tracks.map((t) => ({ kind: 'track', t })), i)}
          onMore={(t) => setAddFor({ kind: 'track', t })}
          onDownload={saveAlbum}
        />
      ) : section === 'search' && !results ? (
        <Text style={[styles.muted, styles.empty]}>Find any song and play it right away.</Text>
      ) : section === 'search' && results ? (
        <FlatList
          data={results}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={
            band ? (
              <Pressable onPress={() => openRequest({ name: band.name })} style={styles.row} accessibilityLabel={`Open ${band.name}, artist`}>
                <Art name={band.name} cover={band.cover} mine size={56} />
                <View style={styles.grow}>
                  <Text style={styles.text} numberOfLines={1}>{band.name}</Text>
                  <Text style={styles.muted} numberOfLines={1}>{`Artist · ${band.about}`}</Text>
                </View>
                <Text style={styles.muted}>›</Text>
              </Pressable>
            ) : undefined
          }
          ListEmptyComponent={
            <Text style={[styles.muted, styles.empty]}>{searching ? 'Searching…' : 'Nothing found.'}</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => playItems(results.map((r) => ({ kind: 'online', r })), results.indexOf(item))}
              onLongPress={() => setAddFor({ kind: 'online', r: item })}
              style={[styles.row, nowKey === `yt:${item.id}` && styles.rowOn]}>
              <Image source={{ uri: `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg` }} style={styles.rowThumb} contentFit="cover" />
              <View style={styles.grow}>
                <Text style={styles.text} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.muted} numberOfLines={1}>
                  <Text style={styles.artistLink} onPress={() => openArtistOf({ kind: 'online', r: item })} accessibilityRole="link">
                    {cleanArtist(item.artist)}
                  </Text>
                  {` · ${busy[item.id] || formatTime(item.duration)}`}
                </Text>
              </View>
              <SaveMark title={item.title} on={isSaved(saved.songs, { kind: 'online', r: item })} onPress={() => toggleSong({ kind: 'online', r: item })} />
              <Pressable accessibilityLabel={`Download ${item.title}`} onPress={() => saveOnline(item)} hitSlop={6} style={styles.moveBtn}>
                <Text style={styles.text}>⤓</Text>
              </Pressable>
            </Pressable>
          )}
        />
      ) : (
        <>
          <View style={styles.chipBar}>
            {/* These two stay put; the rest scrolls beside them. */}
            <Pressable onPress={() => setSheet({ editing: null })} style={[styles.chip, styles.newChip]} accessibilityLabel="New playlist">
              <Text style={styles.text}>＋ New</Text>
            </Pressable>
            {chip(views[0])}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.grow} contentContainerStyle={styles.chips}>
              {([['saved:albums', 'Albums'], ['saved:artists', 'Artists']] as const).map(([key, name]) => (
                <Pressable
                  key={key}
                  onPress={() => setSelected(key)}
                  style={[styles.chip, selected === key && styles.chipOn]}
                  accessibilityLabel={`Saved ${name.toLowerCase()}`}>
                  <Text style={styles.text}>{name}</Text>
                </Pressable>
              ))}
              {views.slice(1).map(chip)}
            </ScrollView>
          </View>

          {view && (
            <View style={styles.header}>
              <Pressable
                disabled={!view.mine}
                onPress={() => setSheet({ editing: view.mine ?? null })}
                accessibilityLabel="Edit name and picture">
                <Art name={view.name} cover={view.cover} mine={!!view.mine || view.kind === 'SAVED'} size={84} />
              </Pressable>
              <View style={styles.grow}>
                <Text style={styles.kind}>{view.kind}</Text>
                <Text style={styles.listName} numberOfLines={2}>{view.name}</Text>
                <Text style={styles.muted}>{summary(rows.map(itemDuration))}</Text>
                <View style={styles.headerButtons}>
                  <Pressable onPress={() => playList(false)} style={[styles.pill, styles.pillAccent]} disabled={!rows.length}>
                    <Text style={styles.pillText}>▶  Play</Text>
                  </Pressable>
                  <Pressable onPress={() => playList(true)} style={styles.pill} disabled={!rows.length}>
                    <Text style={styles.pillText}>⤨  Shuffle</Text>
                  </Pressable>
                  {!!view.mine && (
                    <Pressable onPress={() => setSheet({ editing: view.mine ?? null })} style={styles.pill} accessibilityLabel="Edit playlist">
                      <Text style={styles.pillText}>✎</Text>
                    </Pressable>
                  )}
                  {!!view.mine && rows.length > 1 && (
                    <Pressable
                      onPress={() => setReorder(!reorder)}
                      style={[styles.pill, reorder && styles.pillAccent]}
                      accessibilityLabel="Change the order"
                      accessibilityState={{ selected: reorder }}>
                      <Text style={styles.pillText}>⇅</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          )}

          {savedRows ? (
            <FlatList
              data={savedRows}
              keyExtractor={(x) => `${x.id}`}
              ListEmptyComponent={
                <Text style={[styles.muted, styles.empty]}>
                  {selected === 'saved:albums' ? 'No saved albums yet.\n\nOpen an album' : 'No saved artists yet.\n\nOpen an artist'} in Search and tap ＋ Save.
                </Text>
              }
              renderItem={({ item }) => (
                <Pressable onPress={() => openSaved(item.open)} style={styles.row} accessibilityLabel={`Open ${item.name}`}>
                  <Art name={item.name} cover={item.cover} mine size={56} />
                  <View style={styles.grow}>
                    <Text style={styles.text} numberOfLines={1}>{item.name}</Text>
                    <Text style={styles.muted} numberOfLines={1}>{item.sub}</Text>
                  </View>
                </Pressable>
              )}
            />
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(it, i) => `${i}:${itemKey(it)}`}
              refreshing={loading}
              onRefresh={refresh}
              ListEmptyComponent={
                <Text style={[styles.muted, styles.empty]}>
                  {loading
                    ? 'Looking for music…'
                    : view?.mine
                      ? 'Nothing here yet.\n\nPress and hold any song, search result or album song to add it.'
                      : view?.kind === 'HISTORY'
                        ? 'Songs you play show up here.'
                        : view?.kind === 'SAVED'
                          ? 'No saved songs yet.\n\nTap ＋ next to a song in Search, or press and hold any song.'
                          : 'No music found. Pull down to look again.'}
                </Text>
              }
              renderItem={({ item, index: j }) => (
                <Pressable
                  onPress={() => playItems(makeQueue(rows, j, shuffle), shuffle ? 0 : j)}
                  onLongPress={() => setAddFor(item)}
                  style={[styles.row, itemKey(item) === nowKey && styles.rowOn]}>
                  <View style={styles.grow}>
                    <Text style={styles.text} numberOfLines={1}>{itemTitle(item)}</Text>
                    {item.kind !== 'song' && (
                      <Text style={styles.muted} numberOfLines={1}>{`${cleanArtist(itemArtist(item))} · online`}</Text>
                    )}
                  </View>
                  {reorder ? (
                    <View style={styles.moves}>
                      <Pressable onPress={() => move(j, -1)} disabled={j === 0} hitSlop={6} style={styles.moveBtn} accessibilityLabel={`Move ${itemTitle(item)} up`}>
                        <Text style={[styles.text, j === 0 && styles.dim]}>↑</Text>
                      </Pressable>
                      <Pressable onPress={() => move(j, 1)} disabled={j === rows.length - 1} hitSlop={6} style={styles.moveBtn} accessibilityLabel={`Move ${itemTitle(item)} down`}>
                        <Text style={[styles.text, j === rows.length - 1 && styles.dim]}>↓</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={styles.muted}>{formatTime(itemDuration(item))}</Text>
                  )}
                  {view?.kind === 'SAVED' && <SaveMark title={itemTitle(item)} on onPress={() => toggleSong(item)} />}
                </Pressable>
              )}
            />
          )}
        </>
      )}

      {playingNow && (
        <MiniBar
          p={playingNow}
          c={controls}
          onOpen={() => setOpen(true)}
          onVideoRect={(r) => setSlots((x) => ({ ...x, mini: r }))}
        />
      )}
      <TabBar section={section} onChange={setSection} />

      {sheet && (
        <PlaylistSheet
          editing={sheet.editing}
          mine={mine}
          onDone={finishSheet}
          onDelete={deletePlaylist}
          onClose={() => setSheet(null)}
        />
      )}
      {addFor && (
        <AddSheet
          title={itemTitle(addFor)}
          saved={isSaved(saved.songs, addFor)}
          onSave={() => {
            toggleSong(addFor);
            setAddFor(null);
          }}
          mine={mine}
          inMine={section === 'library' && !!view?.mine?.ids.includes(itemKey(addFor))}
          onPlayNext={() => enqueue(addFor, true)}
          onQueue={() => enqueue(addFor, false)}
          onAdd={(p) => addTo(p, addFor)}
          onNew={() => {
            setSheet({ editing: null, item: addFor });
            setAddFor(null);
          }}
          onRemove={() => removeFromCurrent(addFor)}
          onClose={() => setAddFor(null)}
        />
      )}
    </SafeAreaView>
      {upNextOpen && (
        <QueueSheet
          titles={upNext.map((it) => ({ key: itemKey(it), title: itemTitle(it), sub: cleanArtist(itemArtist(it)) }))}
          onJump={(n) => {
            setUpNextOpen(false);
            goTo(items, index + 1 + n);
          }}
          onRemove={(n) => setUpcoming(items.filter((_, k) => k !== index + 1 + n))}
          onClose={() => setUpNextOpen(false)}
        />
      )}
      {recapOpen && <Recap onClose={() => setRecapOpen(false)} />}
      {open && playingNow && (
        <NowPlaying
          p={playingNow}
          c={controls}
          onClose={() => setOpen(false)}
          onVideoRect={(r) => setSlots((x) => ({ ...x, full: r }))}
        />
      )}
      {/* Last, so it sits on top of the bar and the Now Playing screen. */}
      <YouTubeEngine
        web={web}
        style={videoStyle}
        onLoaded={() => youtube && yt.load(web, youtube.id)}
        onStatus={setYtStatus}
        onEnded={youtubeEnded}
        onError={() => youtube && setBusy((b) => ({ ...b, [youtube.id]: 'YouTube won\'t play this one here' }))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  screen: { flex: 1, backgroundColor: C.bg },
  hiddenVideo: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  title: { color: C.text, fontSize: 28, fontWeight: '800', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12 },
  chipRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  clear: { paddingHorizontal: 6 },
  artistLink: { color: C.accent, fontWeight: '600' },
  text: { color: C.text, fontSize: 15, flexShrink: 1 },
  muted: { color: C.muted, fontSize: 13 },
  empty: { textAlign: 'center', padding: 32 },
  grow: { flex: 1, gap: 2 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  search: { flex: 1, backgroundColor: C.surface, color: C.text, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  chipBar: { flexDirection: 'row', gap: 8, paddingLeft: 16, paddingBottom: 12 },
  chips: { gap: 8, paddingRight: 16 },
  chip: { backgroundColor: C.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: C.accent },
  newChip: { borderWidth: 1, borderColor: C.track, backgroundColor: C.bg },
  mineChip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 5 },
  header: { flexDirection: 'row', gap: 16, paddingHorizontal: 16, paddingBottom: 14, alignItems: 'center' },
  kind: { color: C.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  listName: { color: C.text, fontSize: 22, fontWeight: '700' },
  headerButtons: { flexDirection: 'row', gap: 8, marginTop: 10 },
  pill: { backgroundColor: C.hover, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  pillAccent: { backgroundColor: C.accent },
  pillText: { color: C.text, fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  rowOn: { backgroundColor: C.surface },
  rowThumb: { width: 56, height: 42, borderRadius: 4, backgroundColor: '#000' },
  accentBtn: { backgroundColor: C.accent, borderRadius: 26, paddingHorizontal: 20, paddingVertical: 12 },
  moves: { flexDirection: 'row', gap: 4 },
  moveBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface, borderRadius: 18 },
  dim: { opacity: 0.3 },
});
