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
            PlayQueue.SelfCheck();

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
            PlaylistList.ItemsSource = _playlists;
            if (searching) return;
            PlaylistList.SelectedIndex = _playlists.Count > 0 ? 0 : -1;

            if (_playlists.Count == 0 || _playlists[0].Songs.Count == 0)
            {
                EmptyText.Text = $"No music found in {_settings.Folder}.\n\n" +
                                 "Download some with UniDown, or pick another folder with Music folder.";
                return;
            }
            EmptyText.Visibility = Visibility.Collapsed;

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

        private void PlaylistList_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (PlaylistList.SelectedItem is not Playlist list) return;

            // Picking a playlist leaves the search results.
            ResultList.Visibility = Visibility.Collapsed;
            SongList.Visibility = Visibility.Visible;
            EmptyText.Visibility = list.Songs.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

            SongList.ItemsSource = list.Songs;
            SongList.SelectedItem = _queue.Current;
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
            PlaylistList.SelectedIndex = -1;
            SongList.Visibility = Visibility.Collapsed;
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
            if ((sender as Button)?.Tag is SearchResult r) await PlayResultAsync(r);
        }

        private async void ResultList_MouseDoubleClick(object sender, MouseButtonEventArgs e)
        {
            if (ResultList.SelectedItem is SearchResult r) await PlayResultAsync(r);
        }

        private async System.Threading.Tasks.Task PlayResultAsync(SearchResult r)
        {
            r.Status = "Getting the song...";
            try
            {
                var path = await Online.GetPlayableAsync(r);
                r.Status = "";
                var song = new Song(path, r.Title, r.Channel, r.Duration);
                _queue.Load(new List<Song> { song }, 0);
                await OpenAsync(song, autoplay: true);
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
            _queue.Load(list.Songs, SongList.SelectedIndex);
            await OpenAsync(_queue.Current!, autoplay: true);
        }

        private async System.Threading.Tasks.Task OpenAsync(Song song, bool autoplay)
        {
            NowTitle.Text = song.Title;
            NowArtist.Text = song.Artist;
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
                    var art = await file.GetThumbnailAsync(ThumbnailMode.MusicView);
                    if (art != null) props.Thumbnail = RandomAccessStreamReference.CreateFromStream(art);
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
            var next = _queue.Next(auto);
            if (next == null) { _player.Pause(); _player.PlaybackSession.Position = TimeSpan.Zero; return; }
            await OpenAsync(next, autoplay: true);
        }

        private async void PlayPrevious()
        {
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
            _settings.Volume = e.NewValue;
        }

        private void Seek_MouseDown(object sender, MouseButtonEventArgs e) => _seeking = true;

        private void Seek_MouseUp(object sender, MouseButtonEventArgs e)
        {
            _seeking = false;
            var session = _player.PlaybackSession;
            if (session.NaturalDuration > TimeSpan.Zero)
                session.Position = TimeSpan.FromSeconds(SeekSlider.Value * session.NaturalDuration.TotalSeconds);
        }

        // =========================
        // DISPLAY
        // =========================

        private void UpdatePosition()
        {
            var s = _player.PlaybackSession;
            var total = s.NaturalDuration;
            var pos = _seeking && total > TimeSpan.Zero ? TimeSpan.FromSeconds(SeekSlider.Value * total.TotalSeconds) : s.Position;
            PositionText.Text = Format(pos);
            DurationText.Text = Format(total);
            if (!_seeking) SeekSlider.Value = total > TimeSpan.Zero ? pos.TotalSeconds / total.TotalSeconds : 0;
        }

        private void UpdatePlayButton() =>
            PlayButton.Content = _player.PlaybackSession.PlaybackState == MediaPlaybackState.Playing ? PauseGlyph : PlayGlyph;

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
            using (var stream = Application.GetResourceStream(new Uri("pack://application:,,,/Assets/UniDown.ico")).Stream)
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
            _settings.Save();
            if (_exiting) return;
            e.Cancel = true;
            Hide();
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
