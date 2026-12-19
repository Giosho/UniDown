using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Windows.Media;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage;
using Windows.Storage.FileProperties;
using Windows.Storage.Streams;
using Forms = System.Windows.Forms;
using MediaPlayer = Windows.Media.Playback.MediaPlayer;

namespace UniPlayer
{
    public partial class MainWindow : Window
    {
        // Windows' own player: it also drives the media keys and the volume overlay.
        private readonly MediaPlayer _player = new();
        private readonly PlayQueue _queue = new();
        private readonly Settings _settings = Settings.Load();
        private readonly DispatcherTimer _tick = new() { Interval = TimeSpan.FromMilliseconds(250) };
        private readonly Forms.NotifyIcon _tray = new();

        private List<Playlist> _playlists = new();
        private bool _seeking;
        private bool _exiting;

        private const string PlayGlyph = "", PauseGlyph = "";
        private const string RepeatAllGlyph = "", RepeatOneGlyph = "";

        public MainWindow(string openPath = "")
        {
            InitializeComponent();
            SourceInitialized += (_, _) => DarkTitleBar();
            RestoreWindow();
            PlayQueue.SelfCheck();
            Covers.SelfCheck();
            Discography.SelfCheck();
            Online.SelfCheck();

            _player.AudioCategory = MediaPlayerAudioCategory.Media;
            _player.Volume = _settings.Volume;
            VolumeSlider.Value = _settings.Volume;
            _queue.SetShuffle(_settings.Shuffle);
            _queue.Repeat = _settings.Repeat;
            UpdateModeButtons();

            var commands = _player.CommandManager;
            commands.NextBehavior.EnablingRule = MediaCommandEnablingRule.Always;
            commands.PreviousBehavior.EnablingRule = MediaCommandEnablingRule.Always;
            commands.NextReceived += (_, e) => { e.Handled = true; Dispatcher.Invoke(() => PlayNext(auto: false)); };
            commands.PreviousReceived += (_, e) => { e.Handled = true; Dispatcher.Invoke(PlayPrevious); };
            _player.MediaEnded += (_, _) => Dispatcher.Invoke(() => PlayNext(auto: true));
            _player.PlaybackSession.PlaybackStateChanged += (_, _) => Dispatcher.Invoke(UpdatePlayButton);
            _player.MediaFailed += (_, e) => Dispatcher.Invoke(() =>
            {
                NowArtist.Text = "Can't play this file: " + e.ErrorMessage;
            });

            _tick.Tick += (_, _) => UpdatePosition();
            // The slider marks a click on its bar as handled, so listen to handled clicks too;
            // otherwise the timer moves the bar back before the mouse is released.
            SeekSlider.AddHandler(PreviewMouseLeftButtonDownEvent, new MouseButtonEventHandler(Seek_MouseDown), true);
            SeekSlider.AddHandler(PreviewMouseLeftButtonUpEvent, new MouseButtonEventHandler(Seek_MouseUp), true);
            _tick.Start();

            SetUpTray();
            Online.CleanCache();
            Loaded += async (_, _) =>
            {
                await LoadLibraryAsync(restoreLastSong: openPath.Length == 0);
                await OpenPathAsync(openPath);
            };
        }

        /// <summary>A file or folder handed over by another launch (e.g. UniDown's "Play in UniPlayer").</summary>
        public async void OpenFromOutside(string path)
        {
            ShowFromTray();
            if (path.Length == 0) return;
            _currentTrack = null;
            await LoadLibraryAsync(); // UniDown may have just added these files
            await OpenPathAsync(path);
        }

        // A file plays inside its playlist (its library subfolder, or All songs); a folder just opens its playlist.
        private async System.Threading.Tasks.Task OpenPathAsync(string path)
        {
            var isFile = File.Exists(path);
            var folder = isFile ? System.IO.Path.GetDirectoryName(path) : Directory.Exists(path) ? path : null;
            if (folder == null) return;

            var rel = System.IO.Path.GetRelativePath(_settings.Folder, folder);
            if (rel.StartsWith("..") || System.IO.Path.IsPathRooted(rel))
            {
                // Outside the library: just play the one file.
                if (!isFile) return;
                var single = new Song(path, System.IO.Path.GetFileNameWithoutExtension(path), "", TimeSpan.Zero);
                _queue.Load(new List<Song> { single }, 0);
                await OpenAsync(single, autoplay: true);
                return;
            }

            var top = rel == "." ? null : rel.Split(System.IO.Path.DirectorySeparatorChar)[0];
            var list = _playlists.FirstOrDefault(p => string.Equals(p.Name, top, StringComparison.OrdinalIgnoreCase))
                       ?? _playlists.FirstOrDefault();
            if (list == null) return;
            PlaylistList.SelectedItem = list;
            if (!isFile) return;

            var i = list.Songs.FindIndex(s => string.Equals(s.Path, path, StringComparison.OrdinalIgnoreCase));
            if (i < 0) return;
            _queue.Load(list.Songs, i);
            await OpenAsync(list.Songs[i], autoplay: true);
        }

        // =========================
        // LIBRARY
        // =========================

        private async System.Threading.Tasks.Task LoadLibraryAsync(bool restoreLastSong = false)
        {
            // While search results are showing, refresh the playlists without leaving them.
            var searching = ResultList.Visibility == Visibility.Visible;
            FolderText.Text = _settings.Folder;
            if (!searching)
            {
                EmptyText.Text = "Loading your music...";
                EmptyText.Visibility = Visibility.Visible;
            }

            _playlists = await Library.ScanAsync(_settings.Folder);
            PlaylistList.ItemsSource = HomeList.ItemsSource = _playlists;
            System.Windows.Data.CollectionViewSource.GetDefaultView(_playlists).GroupDescriptions
                .Add(new System.Windows.Data.PropertyGroupDescription(nameof(Playlist.Section)));
            if (searching) return;
            PlaylistList.SelectedIndex = _playlists.Count > 0 ? 0 : -1;

            if (_playlists.Count == 0 || _playlists[0].Songs.Count == 0)
            {
                EmptyText.Text = $"No music found in {_settings.Folder}.\n\n" +
                                 "Download some with UniDown, or pick another folder with Music folder.";
                return;
            }
            ShowHome();

            // Pick up where we left off, paused.
            if (restoreLastSong)
            {
                var all = _playlists[0].Songs;
                var i = all.FindIndex(s => s.Path == _settings.LastSong);
                if (i >= 0)
                {
                    _queue.Load(all, i);
                    await OpenAsync(_queue.Current!, autoplay: false);
                }
            }
        }

        private void ShowHome()
        {
            PlaylistList.SelectedItem = null;
            SongList.Visibility = ResultList.Visibility = ArtistView.Visibility = EmptyText.Visibility = Visibility.Collapsed;
            HomeList.Visibility = Visibility.Visible;
        }

        private void Home_Click(object sender, RoutedEventArgs e) => ShowHome();

        private void SearchNav_Click(object sender, RoutedEventArgs e)
        {
            SearchBox.Focus();
            SearchBox.SelectAll();
        }

        // A card on Home opens that playlist, as if picked in the side bar.
        private void HomeList_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (HomeList.SelectedItem is not Playlist list) return;
            HomeList.SelectedItem = null;
            PlaylistList.SelectedItem = list;
        }

        private void PlaylistList_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (PlaylistList.SelectedItem is not Playlist list) return;

            // Picking a playlist leaves Home, the search results and albums.
            ResultList.Visibility = ArtistView.Visibility = HomeList.Visibility = Visibility.Collapsed;
            SongList.Visibility = Visibility.Visible;
            EmptyText.Visibility = list.Songs.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            if (list.Mine) EmptyText.Text = "This playlist is empty.\n\nRight-click a song in All songs and choose Add to playlist.";

            SongList.ItemsSource = list.Songs;
            SongList.SelectedItem = _queue.Current;
            UpdatePlaylistHeader();
        }

        private void UpdatePlaylistHeader()
        {
            if (PlaylistList.SelectedItem is not Playlist list) return;
            PlaylistTitle.Text = list.Name;
            PlaylistKind.Text = list.Mine ? "PLAYLIST" : "FOLDER";
            HeaderArt.Content = list;
            HeaderArt.Cursor = list.Mine ? Cursors.Hand : null;
            HeaderArt.ToolTip = list.Mine ? "Edit name and picture" : null;
            PlaylistSummary.Text = list.Summary;
            RenamePlaylistButton.Visibility = DeletePlaylistButton.Visibility = list.Mine ? Visibility.Visible : Visibility.Collapsed;
        }

        private async System.Threading.Tasks.Task PlayPlaylistAsync(bool shuffle)
        {
            if (PlaylistList.SelectedItem is not Playlist list || list.Songs.Count == 0) return;
            if (shuffle != _queue.Shuffle) Shuffle_Click(this, new RoutedEventArgs());
            _currentTrack = null;
            _queue.Load(list.Songs, shuffle ? Random.Shared.Next(list.Songs.Count) : 0);
            await OpenAsync(_queue.Current!, autoplay: true);
        }

        private async void PlayPlaylist_Click(object sender, RoutedEventArgs e) => await PlayPlaylistAsync(shuffle: false);
        private async void ShufflePlaylist_Click(object sender, RoutedEventArgs e) => await PlayPlaylistAsync(shuffle: true);

        // =========================
        // YOUR PLAYLISTS
        // =========================

        private IEnumerable<Playlist> MinePlaylists => _playlists.Where(p => p.Mine);

        private void RenamePlaylist_Click(object sender, RoutedEventArgs e)
        {
            if (PlaylistList.SelectedItem is Playlist list && list.Mine) EditPlaylist(list);
        }

        private void EditPlaylist(Playlist list)
        {
            var dialog = new PlaylistDialog(this, list);
            if (dialog.ShowDialog() != true) return;
            if (dialog.PlaylistName != list.Name) MyPlaylists.Rename(list.Name, dialog.PlaylistName);
            if (dialog.PictureChanged) MyPlaylists.SetCover(dialog.PlaylistName, dialog.PicturePath);
            var edited = list with { Name = dialog.PlaylistName };
            _playlists[_playlists.IndexOf(list)] = edited;
            PlaylistList.Items.Refresh();
            PlaylistList.SelectedItem = edited;
            UpdatePlaylistHeader();
        }

        private void HeaderArt_Click(object sender, MouseButtonEventArgs e) => RenamePlaylist_Click(sender, e);

        private void DeletePlaylist_Click(object sender, RoutedEventArgs e)
        {
            if (PlaylistList.SelectedItem is Playlist list && list.Mine) DeletePlaylist(list);
        }

        private void DeletePlaylist(Playlist list)
        {
            if (MessageBox.Show(this, $"Delete the playlist \"{list.Name}\"?\n\nThe songs stay in your music folder.",
                    "Delete playlist", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes) return;
            MyPlaylists.Delete(list.Name);
            _playlists.Remove(list);
            PlaylistList.Items.Refresh();
            if (PlaylistList.SelectedItem == null && _playlists.Count > 0) PlaylistList.SelectedIndex = 0;
        }

        // Drag songs from the list onto one of your playlists on the left.
        private Point _dragStart;
        private void SongList_PreviewMouseDown(object sender, MouseButtonEventArgs e) => _dragStart = e.GetPosition(SongList);

        private void SongList_PreviewMouseMove(object sender, MouseEventArgs e)
        {
            if (e.LeftButton != MouseButtonState.Pressed || !MinePlaylists.Any()) return;
            var d = e.GetPosition(SongList) - _dragStart;
            if (Math.Abs(d.X) < SystemParameters.MinimumHorizontalDragDistance &&
                Math.Abs(d.Y) < SystemParameters.MinimumVerticalDragDistance) return;
            if ((e.OriginalSource as FrameworkElement)?.DataContext is not Song song) return;
            DragDrop.DoDragDrop(SongList, song, DragDropEffects.Copy);
        }

        private static Playlist? DropTarget(DragEventArgs e) =>
            (e.OriginalSource as FrameworkElement)?.DataContext is Playlist p && p.Mine && e.Data.GetDataPresent(typeof(Song)) ? p : null;

        private void PlaylistList_DragOver(object sender, DragEventArgs e)
        {
            e.Effects = DropTarget(e) != null ? DragDropEffects.Copy : DragDropEffects.None;
            e.Handled = true;
        }

        private void PlaylistList_Drop(object sender, DragEventArgs e)
        {
            if (DropTarget(e) is Playlist list) AddToPlaylist(list, new[] { (Song)e.Data.GetData(typeof(Song)) });
        }

        private Playlist? CreatePlaylist()
        {
            var dialog = new PlaylistDialog(this);
            if (dialog.ShowDialog() != true) return null;
            var name = dialog.PlaylistName;
            MyPlaylists.Create(name);
            if (dialog.PicturePath != null) MyPlaylists.SetCover(name, dialog.PicturePath);
            var list = new Playlist(name, new List<Song>(), Mine: true);
            _playlists.Add(list);
            PlaylistList.Items.Refresh();
            return list;
        }

        private void NewPlaylist_Click(object sender, RoutedEventArgs e)
        {
            if (CreatePlaylist() is Playlist list) PlaylistList.SelectedItem = list;
        }

        private void AddToPlaylist(Playlist list, IEnumerable<Song> songs)
        {
            foreach (var song in songs.Where(s => !list.Songs.Contains(s)).ToList())
            {
                MyPlaylists.Add(list.Name, song.Path);
                list.Songs.Add(song);
            }
            PlaylistList.Items.Refresh();
            UpdatePlaylistHeader();
        }

        /// <summary>The right-clicked row's item; right-click doesn't select in a ListBox.</summary>
        private static T? ClickedItem<T>(ContextMenuEventArgs e) where T : class =>
            (e.OriginalSource as FrameworkElement)?.DataContext as T;

        private void SongList_ContextMenuOpening(object sender, ContextMenuEventArgs e)
        {
            var clicked = ClickedItem<Song>(e);
            if (clicked == null) { e.Handled = true; return; }
            var songs = SongList.SelectedItems.Contains(clicked) ? SongList.SelectedItems.Cast<Song>().ToList() : new List<Song> { clicked };

            var menu = SongList.ContextMenu;
            menu.Items.Clear();
            var add = new MenuItem { Header = songs.Count == 1 ? "Add to playlist" : $"Add {songs.Count} songs to playlist" };
            foreach (var list in MinePlaylists)
            {
                var item = new MenuItem { Header = list.Name };
                item.Click += (_, _) => AddToPlaylist(list, songs);
                add.Items.Add(item);
            }
            if (add.Items.Count > 0) add.Items.Add(new Separator());
            var create = new MenuItem { Header = "New playlist..." };
            create.Click += (_, _) => { if (CreatePlaylist() is Playlist list) AddToPlaylist(list, songs); };
            add.Items.Add(create);
            menu.Items.Add(add);

            if (PlaylistList.SelectedItem is Playlist current && current.Mine)
            {
                var remove = new MenuItem { Header = "Remove from this playlist" };
                remove.Click += (_, _) =>
                {
                    foreach (var song in songs)
                    {
                        MyPlaylists.Remove(current.Name, song.Path);
                        current.Songs.Remove(song);
                    }
                    SongList.Items.Refresh();
                    PlaylistList.Items.Refresh();
                    UpdatePlaylistHeader();
                };
                menu.Items.Add(remove);
            }
        }

        private void PlaylistList_ContextMenuOpening(object sender, ContextMenuEventArgs e)
        {
            if (ClickedItem<Playlist>(e) is not Playlist list || !list.Mine) { e.Handled = true; return; }
            var menu = PlaylistList.ContextMenu;
            menu.Items.Clear();
            var delete = new MenuItem { Header = $"Delete \"{list.Name}\"" };
            delete.Click += (_, _) => DeletePlaylist(list);
            var edit = new MenuItem { Header = "Edit name and picture..." };
            edit.Click += (_, _) => EditPlaylist(list);
            menu.Items.Add(edit);
            menu.Items.Add(delete);
        }

        // =========================
        // ONLINE SEARCH
        // =========================

        private string SavedFolder => System.IO.Path.Combine(_settings.Folder, "Saved");

        private void SearchBox_TextChanged(object sender, TextChangedEventArgs e) =>
            SearchHint.Visibility = SearchBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;

        private async void SearchBox_KeyDown(object sender, KeyEventArgs e)
        {
            var query = SearchBox.Text.Trim();
            if (e.Key != Key.Enter || query.Length == 0) return;

            _preload?.Cancel();
            _ = EnsureVideoAsync().ContinueWith(_ => { }); // warm-up only; a click shows any error
            PlaylistList.SelectedIndex = -1;
            SongList.Visibility = ArtistView.Visibility = HomeList.Visibility = Visibility.Collapsed;
            ResultList.ItemsSource = null;
            ResultList.Visibility = Visibility.Visible;
            EmptyText.Text = $"Searching for \"{query}\"...";
            EmptyText.Visibility = Visibility.Visible;

            try
            {
                var results = await Online.SearchAsync(query);
                if (ResultList.Visibility != Visibility.Visible) return; // the user went back to the library meanwhile
                ResultList.ItemsSource = results;
                _preload = new();
                Preload(results.Take(3).ToList(), _preload.Token);
                EmptyText.Text = $"Nothing found for \"{query}\".";
                EmptyText.Visibility = results.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch (Exception ex)
            {
                EmptyText.Text = "Search failed: " + FirstLine(ex.Message) + "\n\nCheck your internet connection and try again.";
            }
        }

        private System.Threading.CancellationTokenSource? _preload;

        // Fetches the likeliest clicks in the background, one at a time, so they start instantly.
        private static async void Preload(List<SearchResult> top, System.Threading.CancellationToken token)
        {
            foreach (var r in top)
            {
                if (token.IsCancellationRequested) return;
                try
                {
                    await Online.GetPlayableAsync(r);
                    if (r.Status == "") r.Status = "Ready to play";
                }
                catch { } // a click on it will show the error
            }
        }

        private async void ResultPlay_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is not SearchResult r) return;
            await PlayFromResultsAsync(r);
        }

        private async void ResultList_MouseDoubleClick(object sender, MouseButtonEventArgs e)
        {
            if (ResultList.SelectedItem is not SearchResult r) return;
            await PlayFromResultsAsync(r);
        }

        private async System.Threading.Tasks.Task PlayFromResultsAsync(SearchResult r)
        {
            _currentTrack = null;
            if (!ReferenceEquals(_results, ResultList.ItemsSource)) _playedResults.Clear();
            _results = ResultList.ItemsSource as List<SearchResult>;
            await PlayResultAsync(r);
        }

        private async System.Threading.Tasks.Task PlayResultAsync(SearchResult r)
        {
            if (!Online.IsReady(r))
            {
                await PlayOnYouTubeAsync(r);
                return;
            }
            r.Status = "Getting the song...";
            try
            {
                var path = await Online.GetPlayableAsync(r);
                r.Status = "";
                var song = new Song(path, r.Title, r.Artist, r.Duration);
                _queue.Load(new List<Song> { song }, 0);
                await OpenAsync(song, autoplay: true);
                _currentResult = r;
                ShowLink(r);
                SetCover(new System.Windows.Media.Imaging.BitmapImage(new Uri(r.Thumb)));
            }
            catch (Exception ex)
            {
                r.Status = "Couldn't play: " + FirstLine(ex.Message);
            }
        }

        private async void ResultSave_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is not SearchResult r) return;
            r.Status = "Saving as MP3...";
            try
            {
                await Online.SaveAsync(r, SavedFolder);
                r.Status = "Saved to your Saved playlist";
                await LoadLibraryAsync();
            }
            catch (Exception ex)
            {
                r.Status = "Couldn't save: " + FirstLine(ex.Message);
            }
        }

        private static string FirstLine(string s) => s.Split('\n')[0].Trim();

        private async void ChooseFolder_Click(object sender, RoutedEventArgs e)
        {
            using var dlg = new Forms.FolderBrowserDialog { SelectedPath = _settings.Folder };
            if (dlg.ShowDialog() != Forms.DialogResult.OK) return;
            _settings.Folder = dlg.SelectedPath;
            _settings.Save();
            await LoadLibraryAsync();
        }

        private async void Rescan_Click(object sender, RoutedEventArgs e) => await LoadLibraryAsync();

        // =========================
        // PLAYBACK
        // =========================

        private async void SongList_MouseDoubleClick(object sender, MouseButtonEventArgs e) => await PlaySelectedAsync();

        private async void SongList_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter) await PlaySelectedAsync();
        }

        private async System.Threading.Tasks.Task PlaySelectedAsync()
        {
            if (PlaylistList.SelectedItem is not Playlist list || SongList.SelectedIndex < 0) return;
            _currentTrack = null;
            _queue.Load(list.Songs, SongList.SelectedIndex);
            await OpenAsync(_queue.Current!, autoplay: true);
        }

        // YouTube's player starts in about a second; yt-dlp needs several. Download meanwhile so the next play is local.

        private async System.Threading.Tasks.Task PlayOnYouTubeAsync(SearchResult r)
        {
            _player.Pause();
            _currentResult = r;
            ShowLink(r);
            NowTitle.Text = PanelTitle.Text = r.Title;
            NowArtist.Text = PanelArtist.Text = r.Artist;
            BarCover.ImageSource = new System.Windows.Media.Imaging.BitmapImage(new Uri(r.Thumb));
            _yt = default;
            VideoStatus.Text = "Playing from YouTube";
            CoverBox.Visibility = Visibility.Collapsed;
            Video.Visibility = CloseVideoButton.Visibility = NowPanel.Visibility = Visibility.Visible;
            try
            {
                await EnsureVideoAsync();
                Video.CoreWebView2.Navigate($"https://{VideoHost}/player.html?v={Uri.EscapeDataString(r.Id)}&vol={(int)(VolumeSlider.Value * 100)}");
            }
            catch (Exception ex)
            {
                VideoStatus.Text = "YouTube's player isn't available: " + FirstLine(ex.Message);
            }

            r.Status = "Downloading for offline play...";
            try
            {
                await Online.GetPlayableAsync(r);
                r.Status = "Ready to play";
            }
            catch
            {
                r.Status = "";
            }
        }

        // YouTube's embed refuses pages without a real https address, so the page is served from a made-up host.
        private const string VideoHost = "com.giosho.uniplayer";

        private const string PlayerPage = """
            <!DOCTYPE html>
            <html><head><style>
            html,body{margin:0;height:100%;background:#000;overflow:hidden}
            #wrap{position:absolute;width:1280px;height:720px;transform-origin:0 0}
            #p{width:1280px;height:720px;pointer-events:none}
            </style></head>
            <body><div id="wrap"><div id="p"></div></div>
            <script src="https://www.youtube.com/iframe_api"></script>
            <script>
            // YouTube draws its title, channel picture and logo at a fixed size: on a big player they are thin
            // strips at the top and bottom, which are cut off here; the video is scaled down to fill the panel.
            var CUT_TOP = 90, CUT_BOTTOM = 70;
            function fit() {
              var h = 720 - CUT_TOP - CUT_BOTTOM, w = h * 16 / 9;
              var s = Math.max(innerWidth / w, innerHeight / h), wrap = document.getElementById('wrap');
              wrap.style.transform = 'scale(' + s + ')';
              wrap.style.left = (-(1280 - w) / 2 * s) + 'px';
              wrap.style.top = (-CUT_TOP * s) + 'px';
            }
            addEventListener('resize', fit);
            fit();
            function onYouTubeIframeAPIReady() {
              window.player = new YT.Player('p', {
                width: 1280, height: 720,
                videoId: new URLSearchParams(location.search).get('v'),
                playerVars: { autoplay: 1, playsinline: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3, origin: location.origin },
                events: {
                  onReady: function (e) { e.target.setVolume(+new URLSearchParams(location.search).get('vol')); },
                  onStateChange: function (e) { if (e.data === 0) chrome.webview.postMessage('ended'); },
                  onError: function () { chrome.webview.postMessage('error'); }
                }
              });
            }
            </script></body></html>
            """;

        private System.Threading.Tasks.Task? _videoReady;

        // Started when a search runs, so the browser is up before the first click.
        private System.Threading.Tasks.Task EnsureVideoAsync()
        {
            if (_videoReady == null || _videoReady.IsFaulted) _videoReady = CreateVideoAsync();
            return _videoReady;
        }

        private async System.Threading.Tasks.Task CreateVideoAsync()
        {
            // The default data folder sits next to the exe, which Program Files does not allow.
            var data = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UniPlayer", "WebView2");
            var web = System.IO.Path.Combine(data, "Page");
            System.IO.Directory.CreateDirectory(web);
            System.IO.File.WriteAllText(System.IO.Path.Combine(web, "player.html"), PlayerPage);
            // Keep YouTube's player going at full speed when the window is minimised or covered (as eSound does):
            // Chromium otherwise slows hidden pages' timers, which can stall the song or its "ended" message.
            var options = new Microsoft.Web.WebView2.Core.CoreWebView2EnvironmentOptions(
                "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows " +
                "--autoplay-policy=no-user-gesture-required " +
                "--disable-features=MediaSuspend,BackgroundVideoTrackOptimization,BackgroundVideoPauseOptimization");
            var env = await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null, data, options);
            await Video.EnsureCoreWebView2Async(env);
            Video.CoreWebView2!.SetVirtualHostNameToFolderMapping(
                VideoHost, web, Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind.Allow);
            Video.CoreWebView2.WebMessageReceived += (_, e) =>
            {
                var message = e.TryGetWebMessageAsString();
                if (message == "error") YouTubeFailed();
                if (message != "ended") return;
                if (_queue.Repeat != RepeatMode.One) PlayNext(auto: true); // the next search result, like a playlist
                else { SeekYouTube(0); YouTube("player.playVideo()"); }
            };
        }

        // Some videos refuse to play inside other apps: play the download instead, or go on without it.
        private async void YouTubeFailed()
        {
            if (_currentResult is not { } r || !YouTubeOn) return;
            VideoStatus.Text = "YouTube doesn't allow this one here; downloading it...";
            try { await Online.GetPlayableAsync(r); } catch { }
            if (_currentResult != r || !YouTubeOn) return; // another song was picked meanwhile
            if (Online.IsReady(r)) await PlayResultAsync(r);
            else PlayNext(auto: true);
        }

        private void HideVideo()
        {
            if (Video.Visibility != Visibility.Visible) return;
            Video.Visibility = CloseVideoButton.Visibility = Visibility.Collapsed;
            Video.CoreWebView2?.Navigate("about:blank"); // stops the sound
            // Back to the song in the app's own player, if there is one.
            VideoStatus.Text = "";
            NowTitle.Text = PanelTitle.Text = _queue.Current?.Title ?? "Nothing playing";
            NowArtist.Text = PanelArtist.Text = _queue.Current?.Artist ?? "";
            BarCover.ImageSource = NowCover.ImageSource;
            UpdatePlayButton();
            CoverBox.Visibility = Visibility.Visible;
            NowPanel.Visibility = _player.Source != null ? Visibility.Visible : Visibility.Collapsed;
        }

        // Most downloaded songs have no cover inside the file; look one up by title and artist.
        private async void ShowOnlineCover(Song song)
        {
            var path = await Covers.FindAsync(song.Title, song.Artist);
            if (path == null || _queue.Current != song || YouTubeOn) return; // another song started meanwhile
            var image = new System.Windows.Media.Imaging.BitmapImage();
            image.BeginInit();
            image.UriSource = new Uri(path);
            image.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
            image.EndInit();
            SetCover(image);
        }

        private void SetCover(System.Windows.Media.ImageSource? image)
        {
            NowCover.ImageSource = BarCover.ImageSource = image;
            CoverGlyph.Visibility = image == null ? Visibility.Visible : Visibility.Collapsed;
        }

        private static System.Windows.Media.ImageSource? ToImage(StorageItemThumbnail? art)
        {
            if (art == null || art.Type != ThumbnailType.Image) return null; // no cover, only Windows' music icon
            var image = new System.Windows.Media.Imaging.BitmapImage();
            image.BeginInit();
            image.StreamSource = art.CloneStream().AsStreamForRead();
            image.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
            image.EndInit();
            image.Freeze();
            return image;
        }

        // While YouTube plays, the player bar controls it instead of the app's own player.
        private bool YouTubeOn => Video.Visibility == Visibility.Visible;
        private (double Pos, double Total, bool Playing) _yt;
        private bool _ytPolling;
        private double? _ytSeekTo; // shown at once; YouTube reports the old time until it has buffered there
        private DateTime _ytSeekUntil;

        private void SeekYouTube(double seconds)
        {
            _yt.Pos = seconds;
            _ytSeekTo = seconds;
            _ytSeekUntil = DateTime.Now.AddSeconds(3);
            UpdatePosition();
            YouTube($"player.seekTo({seconds.ToString(System.Globalization.CultureInfo.InvariantCulture)}, true)");
        }

        private async void YouTube(string script)
        {
            try
            {
                if (Video.CoreWebView2 != null) await Video.CoreWebView2.ExecuteScriptAsync($"window.player && player.seekTo && ({script})");
            }
            catch { } // the page is still loading
        }

        private async void PollYouTube()
        {
            if (_ytPolling || Video.CoreWebView2 == null) return;
            _ytPolling = true;
            try
            {
                var json = await Video.CoreWebView2.ExecuteScriptAsync(
                    "window.player && player.getCurrentTime ? [player.getCurrentTime(), player.getDuration(), player.getPlayerState()] : null");
                if (YouTubeOn && System.Text.Json.JsonSerializer.Deserialize<double[]?>(json) is [var pos, var total, var state])
                {
                    if (_ytSeekTo is double target && Math.Abs(pos - target) > 1.5 && DateTime.Now < _ytSeekUntil) pos = target;
                    else _ytSeekTo = null;
                    _yt = (pos, total, state == 1 || state == 3);
                }
            }
            catch { }
            finally { _ytPolling = false; }
        }

        private void CloseVideo_Click(object sender, RoutedEventArgs e)
        {
            _currentResult = null;
            _currentTrack = null;
            ShowLink(null);
            HideVideo();
        }

        // The search result playing now (from YouTube or downloaded), so Next goes down the results.
        private SearchResult? _currentResult;
        private List<SearchResult>? _results; // the search it came from; a newer search doesn't change what plays next
        private readonly HashSet<SearchResult> _playedResults = new(); // for shuffle: each result once per search

        // Next in the list, or with shuffle a random one not played yet. Repeat all starts over at the end.
        private T? NextItem<T>(List<T> items, T current, HashSet<T> played) where T : class
        {
            played.Add(current);
            if (!_queue.Shuffle)
            {
                var i = items.IndexOf(current);
                if (i >= 0 && i + 1 == items.Count && _queue.Repeat == RepeatMode.All) return items[0];
                return i >= 0 && i + 1 < items.Count ? items[i + 1] : null;
            }
            var left = items.Where(x => !played.Contains(x)).ToList();
            if (left.Count == 0 && _queue.Repeat == RepeatMode.All)
            {
                played.Clear();
                left = items.Where(x => x != current || items.Count == 1).ToList();
            }
            return left.Count == 0 ? null : left[Random.Shared.Next(left.Count)];
        }

        private async System.Threading.Tasks.Task OpenAsync(Song song, bool autoplay)
        {
            _currentResult = null;
            ShowLink(null);
            HideVideo();
            NowTitle.Text = PanelTitle.Text = song.Title;
            NowArtist.Text = PanelArtist.Text = song.Artist;
            NowPanel.Visibility = Visibility.Visible;
            SetCover(null);
            _tray.Text = Trim($"UniPlayer - {song.Title}");
            SongList.SelectedItem = song;
            SongList.ScrollIntoView(song);
            _settings.LastSong = song.Path;
            _settings.Save();

            try
            {
                var file = await StorageFile.GetFileFromPathAsync(song.Path);
                var item = new MediaPlaybackItem(MediaSource.CreateFromStorageFile(file));

                // What the Windows media overlay and lock screen show.
                var props = item.GetDisplayProperties();
                props.Type = MediaPlaybackType.Music;
                props.MusicProperties.Title = song.Title;
                props.MusicProperties.Artist = song.Artist;
                try
                {
                    var art = await file.GetThumbnailAsync(ThumbnailMode.MusicView, 300);
                    if (art != null) props.Thumbnail = RandomAccessStreamReference.CreateFromStream(art);
                    var cover = ToImage(art);
                    SetCover(cover);
                    if (cover == null) ShowOnlineCover(song);
                }
                catch { }
                item.ApplyDisplayProperties(props);

                _player.Source = item;
                if (autoplay) _player.Play();
            }
            catch (Exception ex)
            {
                NowArtist.Text = "Can't open this file: " + ex.Message;
            }
        }

        private async void PlayNext(bool auto)
        {
            var repeatOne = auto && _queue.Repeat == RepeatMode.One && !YouTubeOn;
            if (_currentTrack != null && _albumTracks != null && !repeatOne)
            {
                var nextTrack = NextItem(_albumTracks, _currentTrack, _playedTracks);
                if (nextTrack != null)
                {
                    await PlayTrackAsync(nextTrack);
                    return;
                }
            }
            if (_currentResult != null && _results != null && !repeatOne)
            {
                var nextResult = NextItem(_results, _currentResult, _playedResults);
                if (nextResult != null)
                {
                    if (ResultList.ItemsSource == _results)
                    {
                        ResultList.SelectedItem = nextResult;
                        ResultList.ScrollIntoView(nextResult);
                    }
                    await PlayResultAsync(nextResult);
                    return;
                }
            }
            if (YouTubeOn) { HideVideo(); return; }
            var next = _queue.Next(auto);
            if (next == null) { _player.Pause(); _player.PlaybackSession.Position = TimeSpan.Zero; return; }
            await OpenAsync(next, autoplay: true);
        }

        private async void PlayPrevious()
        {
            if (YouTubeOn) { SeekYouTube(0); return; }
            // Like most players: a few seconds in, "previous" restarts the song.
            if (_player.PlaybackSession.Position > TimeSpan.FromSeconds(3) || _queue.Current == null)
            {
                _player.PlaybackSession.Position = TimeSpan.Zero;
                return;
            }
            var prev = _queue.Previous();
            if (prev != null) await OpenAsync(prev, autoplay: true);
        }

        private async void TogglePlayPause()
        {
            if (YouTubeOn)
            {
                YouTube("player.getPlayerState() === 1 ? player.pauseVideo() : player.playVideo()");
                return;
            }
            if (_player.Source == null)
            {
                // Nothing loaded yet: start the selected song, or the first one.
                if (SongList.SelectedIndex < 0 && SongList.Items.Count > 0) SongList.SelectedIndex = 0;
                await PlaySelectedAsync();
                return;
            }
            if (_player.PlaybackSession.PlaybackState == MediaPlaybackState.Playing) _player.Pause();
            else _player.Play();
        }

        private void PlayPause_Click(object sender, RoutedEventArgs e) => TogglePlayPause();
        private void Next_Click(object sender, RoutedEventArgs e) => PlayNext(auto: false);
        private void Previous_Click(object sender, RoutedEventArgs e) => PlayPrevious();

        private void Shuffle_Click(object sender, RoutedEventArgs e)
        {
            _queue.SetShuffle(!_queue.Shuffle);
            _settings.Shuffle = _queue.Shuffle;
            _settings.Save();
            UpdateModeButtons();
        }

        private void Repeat_Click(object sender, RoutedEventArgs e)
        {
            _queue.Repeat = (RepeatMode)(((int)_queue.Repeat + 1) % 3);
            _settings.Repeat = _queue.Repeat;
            _settings.Save();
            UpdateModeButtons();
        }

        private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
        {
            // Space is play/pause everywhere, not "click the focused button" (but still types in the search box).
            if (e.Key != Key.Space || e.OriginalSource is TextBox) return;
            e.Handled = true;
            TogglePlayPause();
        }

        private void Volume_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
        {
            _player.Volume = e.NewValue;
            if (YouTubeOn) YouTube($"player.setVolume({(int)(e.NewValue * 100)})");
            _settings.Volume = e.NewValue;
        }

        private void Seek_MouseDown(object sender, MouseButtonEventArgs e) => _seeking = true;

        private void Seek_MouseUp(object sender, MouseButtonEventArgs e)
        {
            _seeking = false;
            if (YouTubeOn)
            {
                SeekYouTube(SeekSlider.Value * _yt.Total);
                return;
            }
            var session = _player.PlaybackSession;
            if (session.NaturalDuration > TimeSpan.Zero)
                session.Position = TimeSpan.FromSeconds(SeekSlider.Value * session.NaturalDuration.TotalSeconds);
        }

        // =========================
        // UNIDOWN
        // =========================

        private static readonly string UniDownExe = System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "UniDown", "UniDown.exe");

        private void ShowLink(SearchResult? r)
        {
            LinkText.Text = r?.Url ?? "";
            LinkBox.Visibility = r == null ? Visibility.Collapsed : Visibility.Visible;
        }

        private void ResultUniDown_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is SearchResult r) OpenInUniDown(r.Url);
        }

        private void LinkUniDown_Click(object sender, RoutedEventArgs e) => OpenInUniDown(LinkText.Text);

        // UniDown opens with the link already filled in, so you only pick the format and download.
        private static void OpenInUniDown(string url)
        {
            if (url.Length == 0) return;
            try
            {
                if (File.Exists(UniDownExe))
                {
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(UniDownExe) { ArgumentList = { url }, UseShellExecute = false });
                    return;
                }
            }
            catch { } // fall back to the clipboard
            Clipboard.SetText(url);
            MessageBox.Show("UniDown isn't installed, so the link was copied. Paste it wherever you need it.", "UniPlayer");
        }

        // =========================
        // ARTISTS AND ALBUMS
        // =========================

        private UIElement? _beforeArtist; // the list to go back to
        private string _artistName = "";
        private Album? _album;
        private List<AlbumTrack>? _albumTracks; // the album playing now, so Next goes down it
        private AlbumTrack? _currentTrack;
        private readonly HashSet<AlbumTrack> _playedTracks = new();

        private async void Artist_Click(object sender, MouseButtonEventArgs e)
        {
            if (sender is not TextBlock { Text: var name } || string.IsNullOrWhiteSpace(name)) return;
            e.Handled = true;
            await OpenArtistAsync(Covers.CleanArtist(name));
        }

        private async System.Threading.Tasks.Task OpenArtistAsync(string name)
        {
            if (ArtistView.Visibility != Visibility.Visible)
                _beforeArtist = HomeList.Visibility == Visibility.Visible ? HomeList
                    : ResultList.Visibility == Visibility.Visible ? ResultList : SongList;
            SongList.Visibility = ResultList.Visibility = TrackList.Visibility = HomeList.Visibility = Visibility.Collapsed;
            ArtistView.Visibility = AlbumList.Visibility = Visibility.Visible;
            AlbumList.ItemsSource = null;
            _album = null;
            _artistName = ArtistTitle.Text = name;
            EmptyText.Text = $"Looking up albums by {name}...";
            EmptyText.Visibility = Visibility.Visible;
            try
            {
                var (artist, albums) = await Discography.AlbumsAsync(name);
                if (_artistName != name || ArtistView.Visibility != Visibility.Visible) return; // the user moved on
                _artistName = ArtistTitle.Text = artist;
                AlbumList.ItemsSource = albums;
                EmptyText.Text = $"No albums found for {artist}.";
                EmptyText.Visibility = albums.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch (Exception ex)
            {
                if (_artistName == name) EmptyText.Text = "Couldn't load the albums: " + FirstLine(ex.Message);
            }
        }

        private async void AlbumList_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (AlbumList.SelectedItem is not Album album) return;
            _album = album;
            AlbumList.Visibility = Visibility.Collapsed;
            TrackList.Visibility = Visibility.Visible;
            TrackList.ItemsSource = null;
            ArtistTitle.Text = $"{_artistName} · {album.Name}";
            EmptyText.Text = "Loading the songs...";
            EmptyText.Visibility = Visibility.Visible;
            try
            {
                var tracks = await Discography.TracksAsync(album.Id);
                if (_album != album) return;
                TrackList.ItemsSource = tracks;
                EmptyText.Text = "No songs found on this album.";
                EmptyText.Visibility = tracks.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch (Exception ex)
            {
                if (_album == album) EmptyText.Text = "Couldn't load the songs: " + FirstLine(ex.Message);
            }
        }

        private void ArtistBack_Click(object sender, RoutedEventArgs e)
        {
            EmptyText.Visibility = Visibility.Collapsed;
            if (TrackList.Visibility == Visibility.Visible)
            {
                _album = null;
                TrackList.Visibility = Visibility.Collapsed;
                AlbumList.Visibility = Visibility.Visible;
                AlbumList.SelectedItem = null; // so the same album can be opened again
                ArtistTitle.Text = _artistName;
                return;
            }
            ArtistView.Visibility = Visibility.Collapsed;
            (_beforeArtist ?? SongList).Visibility = Visibility.Visible;
        }

        private async void TrackPlay_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is AlbumTrack t) await PlayTrackAsync(t);
        }

        private async void TrackList_MouseDoubleClick(object sender, MouseButtonEventArgs e)
        {
            if (TrackList.SelectedItem is AlbumTrack t) await PlayTrackAsync(t);
        }

        private static async System.Threading.Tasks.Task<SearchResult> FindVideoAsync(AlbumTrack t)
        {
            var found = Discography.PickVideo(await Online.SearchAsync($"{t.Artist} - {t.Title}", 5), t.Duration)
                        ?? throw new Exception("not found on YouTube.");
            var r = new SearchResult { Id = found.Id, Url = found.Url, Title = t.Title, Channel = found.Channel, Artist = t.Artist, Duration = found.Duration };
            r.PropertyChanged += (_, _) => t.Status = r.Status;
            return t.Result = r;
        }

        // Album songs come from the catalog; the music itself is found on YouTube by artist and title.
        private async System.Threading.Tasks.Task PlayTrackAsync(AlbumTrack t)
        {
            if (TrackList.ItemsSource is List<AlbumTrack> shown && shown.Contains(t) && !ReferenceEquals(shown, _albumTracks))
            {
                _albumTracks = shown;
                _playedTracks.Clear();
            }
            _currentTrack = t;
            _results = null; // after the album, don't go on with an old search
            if (TrackList.ItemsSource == _albumTracks) TrackList.SelectedItem = t;
            if (t.Result == null)
            {
                t.Status = "Finding it on YouTube...";
                try
                {
                    await (t.Lookup ??= FindVideoAsync(t));
                    t.Status = "";
                }
                catch (Exception ex)
                {
                    t.Lookup = null; // a later click tries again
                    t.Status = "Couldn't find it: " + FirstLine(ex.Message);
                    return;
                }
            }
            // Look up the next song meanwhile, so Next does not wait for the search.
            var i = _albumTracks?.IndexOf(t) ?? -1;
            if (i >= 0 && i + 1 < _albumTracks!.Count)
            {
                var next = _albumTracks[i + 1];
                next.Lookup ??= FindVideoAsync(next);
                _ = next.Lookup.ContinueWith(_ => { }); // a failure shows when it is played
            }
            if (_currentTrack != t) return; // another song was picked meanwhile
            await PlayResultAsync(t.Result!);
        }

        // =========================
        // DISPLAY
        // =========================

        private void UpdatePosition()
        {
            var s = _player.PlaybackSession;
            var total = s.NaturalDuration;
            var now = s.Position;
            if (YouTubeOn)
            {
                if (!_seeking) PollYouTube();
                (now, total) = (TimeSpan.FromSeconds(_yt.Pos), TimeSpan.FromSeconds(_yt.Total));
                UpdatePlayButton();
            }
            var pos = _seeking && total > TimeSpan.Zero ? TimeSpan.FromSeconds(SeekSlider.Value * total.TotalSeconds) : now;
            PositionText.Text = Format(pos);
            DurationText.Text = Format(total);
            if (!_seeking) SeekSlider.Value = total > TimeSpan.Zero ? pos.TotalSeconds / total.TotalSeconds : 0;
        }

        private void UpdatePlayButton() =>
            PlayButton.Content = (YouTubeOn ? _yt.Playing : _player.PlaybackSession.PlaybackState == MediaPlaybackState.Playing)
                ? PauseGlyph : PlayGlyph;

        private void UpdateModeButtons()
        {
            var on = (Brush)FindResource("AccentHoverBrush");
            var off = (Brush)FindResource("MutedBrush");
            // Off is dimmed too: grey and purple alone look alike on small icons.
            ShuffleButton.Foreground = _queue.Shuffle ? on : off;
            ShuffleButton.Opacity = _queue.Shuffle ? 1 : 0.5;
            RepeatButton.Foreground = _queue.Repeat == RepeatMode.Off ? off : on;
            RepeatButton.Opacity = _queue.Repeat == RepeatMode.Off ? 0.5 : 1;
            RepeatButton.Content = _queue.Repeat == RepeatMode.One ? RepeatOneGlyph : RepeatAllGlyph;
            RepeatButton.ToolTip = _queue.Repeat switch
            {
                RepeatMode.All => "Repeat: all",
                RepeatMode.One => "Repeat: this song",
                _ => "Repeat: off"
            };
        }

        private static string Format(TimeSpan t) => t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss") : t.ToString(@"m\:ss");

        // The tray tooltip is limited to 63 characters.
        private static string Trim(string s) => s.Length <= 63 ? s : s[..60] + "...";

        // =========================
        // TRAY
        // =========================

        private void SetUpTray()
        {
            using (var stream = Application.GetResourceStream(new Uri("pack://application:,,,/Assets/UniPlayer.ico")).Stream)
                _tray.Icon = new System.Drawing.Icon(stream);
            _tray.Text = "UniPlayer";
            _tray.Visible = true;
            _tray.DoubleClick += (_, _) => ShowFromTray();

            var menu = new Forms.ContextMenuStrip();
            menu.Items.Add("Open UniPlayer", null, (_, _) => ShowFromTray());
            menu.Items.Add("Play / pause", null, (_, _) => TogglePlayPause());
            menu.Items.Add("Next", null, (_, _) => PlayNext(auto: false));
            menu.Items.Add("Previous", null, (_, _) => PlayPrevious());
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("Exit", null, (_, _) => ExitApp());
            _tray.ContextMenuStrip = menu;
        }

        private void ShowFromTray()
        {
            Show();
            if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
            Activate();
        }

        // Closing the window keeps the music playing in the tray; Exit in the tray menu quits.
        private void Window_Closing(object? sender, CancelEventArgs e)
        {
            var b = WindowState == WindowState.Normal ? new Rect(Left, Top, Width, Height) : RestoreBounds;
            if (!b.IsEmpty) _settings.Window = new[] { b.Left, b.Top, b.Width, b.Height };
            _settings.Maximized = WindowState == WindowState.Maximized;
            _settings.Save();
            if (_exiting) return;
            e.Cancel = true;
            Hide();
        }

        // Opens where it was last closed, unless that spot is off every screen now (a monitor was unplugged).
        private void RestoreWindow()
        {
            var screens = new Rect(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop,
                                   SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);
            if (_settings.Window is [var left, var top, var width, var height] && screens.IntersectsWith(new Rect(left, top, width, height)))
                (Left, Top, Width, Height) = (left, top, width, height);
            if (_settings.Maximized) WindowState = WindowState.Maximized;
        }

        [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        // Windows 11 draws the title bar in the app's own dark colour, keeping its own buttons; older Windows ignores it.
        private void DarkTitleBar()
        {
            var hwnd = new System.Windows.Interop.WindowInteropHelper(this).Handle;
            int dark = 1, caption = 0x0F0D0D; // COLORREF is 0x00BBGGRR: BgBrush #0D0D0F
            DwmSetWindowAttribute(hwnd, 20, ref dark, sizeof(int));    // DWMWA_USE_IMMERSIVE_DARK_MODE
            DwmSetWindowAttribute(hwnd, 35, ref caption, sizeof(int)); // DWMWA_CAPTION_COLOR
        }

        private void ExitApp()
        {
            _exiting = true;
            _tray.Visible = false;
            _tray.Dispose();
            _player.Dispose();
            Close();
            Application.Current.Shutdown();
        }
    }
}
