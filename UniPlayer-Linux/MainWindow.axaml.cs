using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Interactivity;
using Avalonia.Media;
using Avalonia.Controls.Templates;
using Avalonia.Platform.Storage;
using Avalonia.Threading;
using Avalonia.VisualTree;
using LibVLCSharp.Shared;

namespace UniPlayer
{
    // The Linux face of UniPlayer: same library, playlists, search and queue as the Windows app (shared files),
    // with VLC for sound. Online songs stream straight from YouTube's link, so they start at once.
    // shortcut: no artist pages, found covers, Save as MP3, tray icon or media keys (MPRIS) yet; add them from the
    // Windows app (MainWindow.xaml.cs) when Linux users ask. The phone layout has no full-screen Now playing either.
    public partial class MainWindow : Window
    {
        private readonly LibVLC? _vlc;
        private readonly MediaPlayer? _player;
        private Media? _media;
        private readonly string _vlcProblem = "";
        private readonly PlayQueue _queue = new();
        private readonly Settings _settings = Settings.Load();
        private readonly DispatcherTimer _tick = new() { Interval = TimeSpan.FromMilliseconds(250) };

        private List<Playlist> _playlists = new();
        private List<SearchResult>? _results;   // the search results playing, so Next goes down them
        private SearchResult? _currentResult;  // null while a song from the library plays
        private bool _ticking;                  // the timer, not the user, is moving the seek bar
        private int _searchCount;
        private bool _confirmDelete;
        private bool _phone;                    // the phone layout: tabs along the bottom, a small player
        private string _tab = "home";           // the phone's open tab: home, search or library
        private readonly IDataTemplate? _wideSong, _wideResult;

        public MainWindow()
        {
            InitializeComponent();
            PlayQueue.SelfCheck();
            Online.SelfCheck();

            try
            {
                // Linux's VLC packages (Ubuntu's libvlc5, Fedora's vlc-libs) ship only libvlc.so.5; the plain libvlc.so
                // LibVLCSharp asks for comes with libvlc-dev, which people don't install. Unknown names: the usual search.
                if (OperatingSystem.IsLinux())
                    NativeLibrary.SetDllImportResolver(typeof(LibVLC).Assembly, (name, _, _) =>
                        name == "libvlc" && NativeLibrary.TryLoad("libvlc.so.5", out var vlc) ? vlc :
                        name == "libvlccore" && NativeLibrary.TryLoad("libvlccore.so.9", out var core) ? core : IntPtr.Zero);
                Core.Initialize();
                _vlc = new LibVLC();
                _player = new MediaPlayer(_vlc);
                _player.EndReached += (_, _) => Dispatcher.UIThread.Post(() => PlayNext(auto: true));
                _player.EncounteredError += (_, _) => Dispatcher.UIThread.Post(() => NowArtist.Text = "Couldn't play this song");
            }
            catch (Exception ex)
            {
                // libvlc comes with VLC; Linux has no other way to get it.
                Console.Error.WriteLine("UniPlayer: VLC didn't load: " + ex.Message); // the release check looks for this
                _vlcProblem = "UniPlayer plays sound through VLC, which isn't installed.\n\n" +
                              "Install it (on Ubuntu or Debian: sudo apt install vlc), then open UniPlayer again.\n\n" + ex.Message;
            }

            VolumeSlider.Value = _settings.Volume;
            _queue.SetShuffle(_settings.Shuffle);
            _queue.Repeat = _settings.Repeat;
            UpdateModeButtons();
            RestoreWindow();
            _wideSong = SongList.ItemTemplate;
            _wideResult = ResultList.ItemTemplate;
            SizeChanged += (_, e) => ApplyLayout(e.NewSize.Width);

            // Space plays and pauses anywhere but in a text box (tunnel: before buttons and lists take it).
            AddHandler(KeyDownEvent, (_, e) =>
            {
                if (e.Key != Key.Space || e.Source is TextBox) return;
                PlayPause_Click(this, new RoutedEventArgs());
                e.Handled = true;
            }, RoutingStrategies.Tunnel);

            _tick.Tick += (_, _) => UpdatePosition();
            _tick.Start();
            Closing += Window_Closing;
            Opened += async (_, _) => await LoadLibraryAsync(restoreLastSong: true);
        }

        // =========================
        // LIBRARY
        // =========================

        private async Task LoadLibraryAsync(bool restoreLastSong = false)
        {
            FolderText.Text = _settings.Folder;
            ShowOnly(null, "Loading your music...");
            _playlists = await Library.ScanAsync(_settings.Folder);
            PlaylistList.ItemsSource = _playlists;
            HomeList.ItemsSource = _playlists;

            if (_vlcProblem != "") { ShowOnly(null, _vlcProblem); return; }
            if (_playlists.Count == 0 || _playlists[0].Songs.Count == 0)
            {
                ShowOnly(null, $"No music found in {_settings.Folder}.\n\n" +
                               "Pick the folder your music is in with Music folder, or search for music online.");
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
                    PlaySong(all[i], autoplay: false);
                }
            }
        }

        /// <summary>Shows one of Home, a playlist's songs or the search results (or none), with an optional message.</summary>
        private void ShowOnly(Control? view, string message = "")
        {
            foreach (var v in new Control[] { HomeList, SongList, ResultList }) v.IsVisible = v == view;
            PlaylistHeader.IsVisible = view == SongList;
            EmptyText.Text = message;
            EmptyText.IsVisible = message != "";
        }

        private void ShowHome()
        {
            PlaylistList.SelectedItem = null;
            ShowOnly(HomeList);
        }

        private void Home_Click(object? sender, RoutedEventArgs e)
        {
            _tab = "home";
            ShowHome();
            ShowTab();
        }

        private void SearchNav_Click(object? sender, RoutedEventArgs e)
        {
            _tab = "search";
            if (_phone)
            {
                PlaylistList.SelectedItem = null;
                ShowOnly(ResultList, ResultList.ItemsSource is List<SearchResult> { Count: > 0 } ? "" : "Search for music online.");
                ShowTab();
            }
            SearchBox.Focus();
            SearchBox.SelectAll();
        }

        // The phone's Library tab: your playlists and folders, full width; one opens its songs.
        private void LibraryTab_Click(object? sender, RoutedEventArgs e)
        {
            _tab = "library";
            PlaylistList.SelectedItem = null;
            ShowTab();
        }

        // Narrow (a phone, or a small window): the phone app's layout, with tabs along the bottom and a small player.
        private void ApplyLayout(double width)
        {
            FolderText.IsVisible = width >= 1100;
            var phone = width < 700;
            if (phone == _phone) return;
            _phone = phone;
            if (phone) _tab = ResultList.IsVisible ? "search" : "home";

            foreach (var c in new Control[] { HomeNav, SearchNav, FolderBar, ShuffleButton, RepeatButton, VolumeBar }) c.IsVisible = !phone;
            TabBar.IsVisible = PhoneFolderButton.IsVisible = phone;
            Grid.SetColumnSpan(Sidebar, phone ? 2 : 1);
            Grid.SetColumn(MainArea, phone ? 0 : 1);
            Grid.SetColumnSpan(MainArea, phone ? 2 : 1);
            MainArea.Margin = phone ? new Thickness(12, 12, 12, 0) : new Thickness(24, 16, 16, 0);
            DockPanel.SetDock(HeaderButtons, phone ? Dock.Bottom : Dock.Right);
            HeaderButtons.Margin = new Thickness(0, phone ? 12 : 0, 0, 0);
            Resources["CardSize"] = phone ? 140.0 : 160.0;
            SongList.ItemTemplate = phone ? (IDataTemplate)Resources["PhoneSong"]! : _wideSong;
            ResultList.ItemTemplate = phone ? (IDataTemplate)Resources["PhoneResult"]! : _wideResult;

            // The player: song and buttons on one line, the seek bar under them across the whole width.
            PlayerGrid.ColumnDefinitions[0].Width = phone ? GridLength.Star : new GridLength(260);
            PlayerGrid.ColumnDefinitions[1].Width = phone ? GridLength.Auto : GridLength.Star;
            PlayerGrid.ColumnDefinitions[2].Width = new GridLength(phone ? 0 : 180);
            Grid.SetRowSpan(NowInfo, phone ? 1 : 2);
            Grid.SetColumn(SeekRow, phone ? 0 : 1);
            Grid.SetColumnSpan(SeekRow, phone ? 2 : 1);
            ShowTab();
        }

        // On a phone the Library tab shows the playlists in place of everything else, until one is opened.
        private void ShowTab()
        {
            var lists = _phone && _tab == "library" && PlaylistList.SelectedItem == null;
            Sidebar.IsVisible = !_phone || lists;
            MainArea.IsVisible = !lists;
            TopBar.IsVisible = !_phone || _tab == "search";
            HomeTab.Classes.Set("on", _tab == "home");
            SearchTab.Classes.Set("on", _tab == "search");
            LibraryTab.Classes.Set("on", _tab == "library");
        }

        // A tap on a song itself (not the scroll bar).
        private static bool OnItem(RoutedEventArgs e) => (e.Source as Visual)?.FindAncestorOfType<ListBoxItem>(includeSelf: true) != null;

        // A card on Home opens that playlist, as if picked in the side bar.
        private void HomeList_SelectionChanged(object? sender, SelectionChangedEventArgs e)
        {
            if (HomeList.SelectedItem is not Playlist list) return;
            HomeList.SelectedItem = null;
            PlaylistList.SelectedItem = list;
        }

        private void PlaylistList_SelectionChanged(object? sender, SelectionChangedEventArgs e)
        {
            if (PlaylistList.SelectedItem is not Playlist list) return;
            ShowOnly(SongList, list.Songs.Count > 0 ? ""
                : list.Mine ? "This playlist is empty.\n\nRight-click a song in All songs and add it here." : "No songs here.");
            SongList.ItemsSource = list.Songs.ToList(); // a copy, so adding or removing a song shows on the next refresh
            SongList.SelectedItem = _currentResult == null ? _queue.Current : null;

            PlaylistTitle.Text = list.Name;
            PlaylistKind.Text = list.Mine ? "PLAYLIST" : "FOLDER";
            PlaylistSummary.Text = list.Summary;
            HeaderArt.Content = list;
            DeletePlaylistButton.IsVisible = list.Mine;
            _confirmDelete = false;
            DeletePlaylistButton.Content = "Delete playlist";
            ShowTab();
        }

        private async void ChooseFolder_Click(object? sender, RoutedEventArgs e)
        {
            var picked = await StorageProvider.OpenFolderPickerAsync(new FolderPickerOpenOptions
            {
                Title = "Pick the folder your music is in",
                AllowMultiple = false,
            });
            var path = picked.Count > 0 ? picked[0].TryGetLocalPath() : null;
            if (path == null) return;
            _settings.Folder = path;
            _settings.Save();
            await LoadLibraryAsync();
        }

        private async void Rescan_Click(object? sender, RoutedEventArgs e) => await LoadLibraryAsync();

        // Counts and lists change after adding, removing or making a playlist; keep what is selected.
        private void RefreshLists()
        {
            var selected = PlaylistList.SelectedItem;
            PlaylistList.ItemsSource = null;
            PlaylistList.ItemsSource = _playlists;
            HomeList.ItemsSource = null;
            HomeList.ItemsSource = _playlists;
            PlaylistList.SelectedItem = selected;
        }

        // ---- Your playlists ----

        private void NewPlaylist_Click(object? sender, RoutedEventArgs e)
        {
            NewName.Text = "";
            NewName.IsVisible = true;
            NewProblem.IsVisible = false;
            NewName.Focus();
        }

        private void NewName_KeyDown(object? sender, KeyEventArgs e)
        {
            if (e.Key == Key.Escape) { NewName.IsVisible = NewProblem.IsVisible = false; return; }
            if (e.Key != Key.Enter) return;
            var name = (NewName.Text ?? "").Trim();
            var problem = MyPlaylists.Problem(name);
            NewProblem.Text = problem ?? "";
            NewProblem.IsVisible = problem != null;
            if (problem != null) return;

            MyPlaylists.Create(name);
            var list = new Playlist(name, new List<Song>(), Mine: true);
            _playlists.Add(list);
            NewName.IsVisible = false;
            RefreshLists();
            PlaylistList.SelectedItem = list;
        }

        private void DeletePlaylist_Click(object? sender, RoutedEventArgs e)
        {
            if (PlaylistList.SelectedItem is not Playlist { Mine: true } list) return;
            // Two clicks, since there is no undo. The songs themselves stay.
            if (!_confirmDelete)
            {
                _confirmDelete = true;
                DeletePlaylistButton.Content = "Click again to delete";
                return;
            }
            MyPlaylists.Delete(list.Name);
            _playlists.Remove(list);
            RefreshLists();
            ShowHome();
        }

        private void SongMenu_Opening(object? sender, CancelEventArgs e)
        {
            if (sender is not ContextMenu menu || SongList.SelectedItem is not Song song) { e.Cancel = true; return; }
            var items = new List<MenuItem>();
            foreach (var list in _playlists.Where(p => p.Mine && !p.Songs.Contains(song)))
            {
                var add = new MenuItem { Header = $"Add to {list.Name}" };
                add.Click += (_, _) =>
                {
                    MyPlaylists.Add(list.Name, song.Path);
                    list.Songs.Add(song);
                    RefreshLists();
                };
                items.Add(add);
            }
            if (PlaylistList.SelectedItem is Playlist { Mine: true } current)
            {
                var remove = new MenuItem { Header = $"Remove from {current.Name}" };
                remove.Click += (_, _) =>
                {
                    MyPlaylists.Remove(current.Name, song.Path);
                    current.Songs.Remove(song);
                    RefreshLists();
                };
                items.Add(remove);
            }
            if (items.Count == 0) items.Add(new MenuItem { Header = "Make a playlist first: New playlist", IsEnabled = false });
            menu.ItemsSource = items;
        }

        // =========================
        // SEARCH
        // =========================

        private async void SearchBox_KeyDown(object? sender, KeyEventArgs e)
        {
            var query = (SearchBox.Text ?? "").Trim();
            if (e.Key != Key.Enter || query.Length == 0) return;

            var mine = ++_searchCount;
            PlaylistList.SelectedItem = null;
            ResultList.ItemsSource = null;
            ShowOnly(ResultList, $"Searching for \"{query}\"...");
            try
            {
                var results = await Online.SearchAsync(query);
                if (mine != _searchCount || !ResultList.IsVisible) return; // a newer search, or the user moved on
                ResultList.ItemsSource = results;
                ShowOnly(ResultList, results.Count == 0 ? $"Nothing found for \"{query}\"." : "");
            }
            catch (Exception ex)
            {
                if (mine == _searchCount) ShowOnly(ResultList, $"Search failed: {ex.Message}\n\nCheck your internet connection.");
            }
        }

        // On a phone one tap plays, as in the phone app.
        private async void ResultList_Tapped(object? sender, TappedEventArgs e)
        {
            if (_phone && OnItem(e) && ResultList.SelectedItem is SearchResult r)
                await PlayResultAsync(r, ResultList.ItemsSource as List<SearchResult>);
        }

        private async void ResultPlay_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is not SearchResult r) return;
            await PlayResultAsync(r, ResultList.ItemsSource as List<SearchResult>);
        }

        private async void ResultList_DoubleTapped(object? sender, TappedEventArgs e)
        {
            if (!_phone && ResultList.SelectedItem is SearchResult r) await PlayResultAsync(r, ResultList.ItemsSource as List<SearchResult>);
        }

        // =========================
        // PLAYBACK
        // =========================

        private void PlaySong(Song song, bool autoplay = true)
        {
            _currentResult = null;
            NowTitle.Text = song.Title;
            NowArtist.Text = song.Artist;
            WebImage.SetUrl(BarCover, null);
            DurationText.Text = song.Length;
            if (SongList.ItemsSource is List<Song> shown && shown.Contains(song)) SongList.SelectedItem = song;
            _settings.LastSong = song.Path;
            Start(_vlc == null ? null : new Media(_vlc, song.Path, FromType.FromPath), autoplay);
        }

        private async Task PlayResultAsync(SearchResult r, List<SearchResult>? list)
        {
            if (_vlc == null) { ShowOnly(null, _vlcProblem); return; }
            _results = list;
            _currentResult = r;
            NowTitle.Text = r.Title;
            NowArtist.Text = r.Artist;
            DurationText.Text = r.Length;
            WebImage.SetUrl(BarCover, r.Thumb);
            ResultList.SelectedItem = r;
            Start(null, false); // stop the song before while this one is found
            r.Status = "Loading...";

            var (link, why) = await Online.PlayerLinkAsync(r.Id);
            if (_currentResult != r) return; // the user picked another meanwhile
            if (link == null) { r.Status = $"YouTube won't play this one here ({why})"; return; }
            r.Status = "";
            // shortcut: no yt-dlp fallback on Linux; when YouTube changes its player API, update the client in Online.cs.
            Start(new Media(_vlc, new Uri(link), ":http-user-agent=" + Online.PlayerUa), autoplay: true);
        }

        private void Start(Media? media, bool autoplay)
        {
            if (_player == null) return;
            var old = _media;
            _media = media;
            if (media == null) _player.Stop();
            else
            {
                _player.Media = media;
                if (autoplay) _player.Play();
            }
            old?.Dispose();
            UpdatePlayIcon(autoplay && media != null);
        }

        private void PlayNext(bool auto)
        {
            if (_currentResult != null && _results != null)
            {
                var i = _results.IndexOf(_currentResult) + (auto && _queue.Repeat == RepeatMode.One ? 0 : 1);
                if (i >= _results.Count)
                {
                    if (_queue.Repeat == RepeatMode.Off) { Start(null, false); return; }
                    i = 0;
                }
                _ = PlayResultAsync(_results[i], _results);
                return;
            }
            var next = _queue.Next(auto);
            if (next != null) PlaySong(next);
            else Start(null, false);
        }

        private void PlayPrevious()
        {
            // Past the first seconds, "previous" means "from the start", like every player.
            if (_player != null && _player.Time > 3000) { _player.Time = 0; return; }
            if (_currentResult != null && _results != null)
            {
                var i = Math.Max(0, _results.IndexOf(_currentResult) - 1);
                _ = PlayResultAsync(_results[i], _results);
                return;
            }
            var previous = _queue.Previous();
            if (previous != null) PlaySong(previous);
        }

        private void SongList_DoubleTapped(object? sender, TappedEventArgs e)
        {
            if (!_phone) PlaySelectedSong();
        }

        private void SongList_Tapped(object? sender, TappedEventArgs e)
        {
            if (_phone && OnItem(e)) PlaySelectedSong();
        }

        private void SongList_KeyDown(object? sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter) PlaySelectedSong();
        }

        private void PlaySelectedSong()
        {
            if (SongList.SelectedItem is not Song song || PlaylistList.SelectedItem is not Playlist list) return;
            _queue.Load(list.Songs, list.Songs.IndexOf(song));
            PlaySong(song);
        }

        private void PlayPlaylist_Click(object? sender, RoutedEventArgs e) => PlayPlaylist(shuffle: false);
        private void ShufflePlaylist_Click(object? sender, RoutedEventArgs e) => PlayPlaylist(shuffle: true);

        private void PlayPlaylist(bool shuffle)
        {
            if (PlaylistList.SelectedItem is not Playlist list || list.Songs.Count == 0) return;
            if (shuffle != _queue.Shuffle) Shuffle_Click(this, new RoutedEventArgs());
            _queue.Load(list.Songs, shuffle ? Random.Shared.Next(list.Songs.Count) : 0);
            PlaySong(_queue.Current!);
        }

        private void PlayPause_Click(object? sender, RoutedEventArgs e)
        {
            if (_player == null || _media == null) return;
            if (_player.IsPlaying) _player.SetPause(true);
            else _player.Play();
            UpdatePlayIcon(!_player.IsPlaying);
        }

        private void Next_Click(object? sender, RoutedEventArgs e) => PlayNext(auto: false);
        private void Previous_Click(object? sender, RoutedEventArgs e) => PlayPrevious();

        private void Shuffle_Click(object? sender, RoutedEventArgs e)
        {
            _queue.SetShuffle(!_queue.Shuffle);
            _settings.Shuffle = _queue.Shuffle;
            UpdateModeButtons();
        }

        private void Repeat_Click(object? sender, RoutedEventArgs e)
        {
            _queue.Repeat = _queue.Repeat switch { RepeatMode.Off => RepeatMode.All, RepeatMode.All => RepeatMode.One, _ => RepeatMode.Off };
            _settings.Repeat = _queue.Repeat;
            UpdateModeButtons();
        }

        private void UpdateModeButtons()
        {
            ShuffleButton.Classes.Set("on", _queue.Shuffle);
            RepeatButton.Classes.Set("on", _queue.Repeat != RepeatMode.Off);
            RepeatOneMark.IsVisible = _queue.Repeat == RepeatMode.One;
            ToolTip.SetTip(RepeatButton, _queue.Repeat switch { RepeatMode.All => "Repeat all", RepeatMode.One => "Repeat one", _ => "Repeat off" });
        }

        private void UpdatePlayIcon(bool playing) =>
            PlayIcon.Data = (Geometry)this.FindResource(playing ? "PauseGlyph" : "PlayGlyph")!;

        private void UpdatePosition()
        {
            if (_player == null || _media == null) return;
            var length = _player.Length;
            if (length <= 0) return;
            _ticking = true;
            SeekSlider.Value = (double)_player.Time / length;
            _ticking = false;
            PositionText.Text = Clock(_player.Time);
            DurationText.Text = Clock(length);
            UpdatePlayIcon(_player.IsPlaying);
        }

        private static string Clock(long ms) => new Song("", "", "", TimeSpan.FromMilliseconds(ms)).Length;

        private void Seek_Changed(object? sender, Avalonia.Controls.Primitives.RangeBaseValueChangedEventArgs e)
        {
            if (!_ticking && _player is { IsSeekable: true }) _player.Position = (float)e.NewValue;
        }

        private void Volume_Changed(object? sender, Avalonia.Controls.Primitives.RangeBaseValueChangedEventArgs e)
        {
            if (_player != null) _player.Volume = (int)Math.Round(e.NewValue * 100);
            _settings.Volume = e.NewValue;
        }

        // =========================
        // WINDOW
        // =========================

        // Opens where it was last closed, unless that spot is on no screen now (a monitor was unplugged).
        private void RestoreWindow()
        {
            if (_settings.Window is [var left, var top, var width, var height])
            {
                var spot = new PixelPoint((int)left, (int)top);
                if (Screens.All.Any(s => s.Bounds.Contains(spot)))
                {
                    WindowStartupLocation = WindowStartupLocation.Manual;
                    Position = spot;
                    Width = width;
                    Height = height;
                }
            }
            if (_settings.Maximized) WindowState = WindowState.Maximized;
        }

        private void Window_Closing(object? sender, WindowClosingEventArgs e)
        {
            if (WindowState == WindowState.Normal) _settings.Window = new double[] { Position.X, Position.Y, Width, Height };
            _settings.Maximized = WindowState == WindowState.Maximized;
            _settings.Save();
            _tick.Stop();
            _player?.Stop();
            _player?.Dispose();
            _media?.Dispose();
            _vlc?.Dispose();
        }
    }
}
