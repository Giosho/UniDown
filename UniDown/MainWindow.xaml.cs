using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using UniDown.Installer;
using Forms = System.Windows.Forms;

namespace UniDown
{
    public partial class MainWindow : Window
    {
        public ObservableCollection<DownloadItem> ActiveDownloads { get; } = new();
        public ObservableCollection<DownloadItem> CompletedDownloads { get; } = new();

        private bool _isDarkTheme = true;
        private bool _isDownloading = false;

        private ConsoleWindow? _consoleWindow;

        public ICommand ToggleConsoleMenuCommand { get; }

        private const string CompletedFile = "completed.json";
        private static readonly string CompletedPath =
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                         "UniDown",
                         CompletedFile);

        public MainWindow()
        {
            InitializeComponent();
            DataContext = this;

            ToggleConsoleMenuCommand = new RelayCommand(ToggleConsoleMenu);

            LoadCompletedDownloads();
            ApplyTheme();

            // Kick off a background tool check so yt-dlp doesn't go stale silently.
            _ = InitializeToolsAsync();
        }

        // =========================
        // TOOL UPDATES (yt-dlp / ffmpeg / aria2c)
        // =========================

        private readonly DispatcherTimer _autoUpdateTimer = new() { Interval = TimeSpan.FromHours(3) };

        private async Task InitializeToolsAsync()
        {
            SetToolsChip("Checking tools...", busy: true);
            SetStatus("Checking tools (yt-dlp, ffmpeg, aria2c)...");

            var report = await ToolsUpdater.UpdateAllAsync(
                line => Dispatcher.Invoke(() => _consoleWindow?.AppendLine(line)));

            await RefreshToolsChipAsync();
            SetStatus(File.Exists(ToolsUpdater.YtDlpPath)
                ? "Tools ready."
                : "yt-dlp is missing - UniDown will retry automatically.");

            _consoleWindow?.AppendLine("---- Tool check complete ----");
            _consoleWindow?.AppendLine(report);

            // Keep yt-dlp fresh while the app stays open, with no user action.
            _autoUpdateTimer.Tick += async (_, _) =>
            {
                var r = await ToolsUpdater.UpdateYtDlpAsync(
                    line => Dispatcher.Invoke(() => _consoleWindow?.AppendLine(line)),
                    AppSettings.LoadUseNightly());
                if (r.Changed) SetStatus(r.Message);
                await RefreshToolsChipAsync();
            };
            _autoUpdateTimer.Start();
        }

        private async Task RefreshToolsChipAsync()
        {
            var v = await ToolsUpdater.GetInstalledYtDlpVersionAsync();
            if (v == null)
                SetToolsChip("yt-dlp missing", busy: true);
            else
                SetToolsChip($"yt-dlp {v}" + (AppSettings.LoadUseNightly() ? " (nightly)" : ""), busy: false);
        }

        private void SetToolsChip(string text, bool busy)
        {
            Dispatcher.Invoke(() =>
            {
                ToolsText.Text = text;
                ToolsDot.Fill = (Brush)Application.Current.Resources[busy ? "AccentBrush" : "OkBrush"];
            });
        }

        private async void UpdateTools_Click(object sender, RoutedEventArgs e)
        {
            EnsureConsoleWindowOpen();

            SetStatus("Updating tools...");
            var report = await ToolsUpdater.UpdateAllAsync(
                line => Dispatcher.Invoke(() => _consoleWindow?.AppendLine(line)));

            await RefreshToolsChipAsync();
            SetStatus("Tool update finished.");
            MessageBox.Show(report, "Tool Update Report", MessageBoxButton.OK, MessageBoxImage.Information);
        }

        private void SetStatus(string text)
        {
            Dispatcher.Invoke(() =>
            {
                if (StatusText != null)
                    StatusText.Text = text;
            });
        }

        // =========================
        // CONSOLE MENU ONLY
        // =========================

        private void ToggleConsoleMenu()
        {
            ConsoleMenuItem.Visibility =
                ConsoleMenuItem.Visibility == Visibility.Visible
                    ? Visibility.Collapsed
                    : Visibility.Visible;
        }

        private void EnsureConsoleWindowOpen()
        {
            if (_consoleWindow == null || !_consoleWindow.IsVisible)
            {
                _consoleWindow = new ConsoleWindow
                {
                    Owner = this
                };
                _consoleWindow.Show();
            }
            else
            {
                _consoleWindow.Activate();
            }
        }

        private void OpenConsoleWindow_Click(object sender, RoutedEventArgs e) =>
            EnsureConsoleWindowOpen();

        // =========================
        // LOAD / SAVE
        // =========================

        private void LoadCompletedDownloads()
        {
            try
            {
                if (!File.Exists(CompletedPath)) return;

                var json = File.ReadAllText(CompletedPath);
                var items = JsonSerializer.Deserialize<List<DownloadItem>>(json);

                if (items == null) return;

                foreach (var item in items)
                {
                    item.Process = null;
                    CompletedDownloads.Add(item);
                }
            }
            catch { }
        }

        private void SaveCompletedDownloads()
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(CompletedPath)!);
                var json = JsonSerializer.Serialize(CompletedDownloads.ToList());
                File.WriteAllText(CompletedPath, json);
            }
            catch { }
        }

        // =========================
        // THEME
        // =========================

        private void ApplyTheme()
        {
            static SolidColorBrush B(string hex) =>
                new((Color)ColorConverter.ConvertFromString(hex));

            var r = Application.Current.Resources;

            if (_isDarkTheme)
            {
                r["BgBrush"] = B("#16161C");
                r["SurfaceBrush"] = B("#20202A");
                r["SurfaceHoverBrush"] = B("#2B2B38");
                r["BorderBrushX"] = B("#32323F");
                r["TextBrush"] = B("#F2F2F7");
                r["MutedBrush"] = B("#9A9AAE");
                r["TrackBrush"] = B("#33333F");
            }
            else
            {
                r["BgBrush"] = B("#F4F4F8");
                r["SurfaceBrush"] = B("#FFFFFF");
                r["SurfaceHoverBrush"] = B("#ECECF3");
                r["BorderBrushX"] = B("#DCDCE6");
                r["TextBrush"] = B("#1B1B22");
                r["MutedBrush"] = B("#6B6B80");
                r["TrackBrush"] = B("#E1E1EA");
            }
        }

        private static IEnumerable<T> FindVisualChildren<T>(DependencyObject obj) where T : DependencyObject
        {
            if (obj == null) yield break;

            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(obj); i++)
            {
                var child = VisualTreeHelper.GetChild(obj, i);
                if (child is T t) yield return t;

                foreach (var sub in FindVisualChildren<T>(child))
                    yield return sub;
            }
        }

        // =========================
        // DOWNLOAD
        // =========================

        private static string? ExtractUrl(string input)
        {
            if (string.IsNullOrWhiteSpace(input)) return null;

            // Clean paste: the whole thing is already a valid http(s) URL.
            if (Uri.TryCreate(input, UriKind.Absolute, out var direct) &&
                (direct.Scheme == Uri.UriSchemeHttp || direct.Scheme == Uri.UriSchemeHttps))
            {
                return input;
            }

            // Messy paste (e.g. a copied log/console line with a URL buried in it):
            // pull out the first http(s) link instead of sending garbage to yt-dlp.
            var match = Regex.Match(input, @"https?://\S+");
            if (match.Success &&
                Uri.TryCreate(match.Value, UriKind.Absolute, out var found) &&
                (found.Scheme == Uri.UriSchemeHttp || found.Scheme == Uri.UriSchemeHttps))
            {
                return match.Value;
            }

            return null;
        }

        private void UrlBox_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter)
                Download_Click(sender, new RoutedEventArgs());
        }

        private async void Download_Click(object sender, RoutedEventArgs e)
        {
            if (string.IsNullOrWhiteSpace(UrlBox.Text)) return;
            if (_isDownloading) return;

            _isDownloading = true;

            var saveFolder = AppSettings.LoadFolder();

            if (string.IsNullOrWhiteSpace(saveFolder) || !Directory.Exists(saveFolder))
            {
                Dispatcher.Invoke(() =>
                {
                    MessageBox.Show(
                        "Please choose a download folder in Settings first.",
                        "Save folder not set",
                        MessageBoxButton.OK,
                        MessageBoxImage.Warning);
                });
                _isDownloading = false;
                return;
            }

            try
            {
                var rawInput = UrlBox.Text.Trim();
                var url = ExtractUrl(rawInput);

                if (url == null)
                {
                    MessageBox.Show(
                        "That doesn't look like a valid link. Paste the URL from your browser's " +
                        "address bar, not text copied from the console.",
                        "Invalid URL",
                        MessageBoxButton.OK,
                        MessageBoxImage.Warning);
                    _isDownloading = false;
                    return;
                }
                var format = FmtMp4.IsChecked == true ? "MP4"
                    : FmtWav.IsChecked == true ? "WAV"
                    : FmtM4a.IsChecked == true ? "M4A"
                    : "MP3";

                var item = new DownloadItem
                {
                    Url = url,
                    Format = format,
                    SaveFolder = AppSettings.LoadFolder(),
                    Status = "Waiting"
                };

                // Playlist link: let the user pick the songs and whether they get their own folder.
                string? playlistItems = null;
                var selectedCount = 0;
                if (DownloadService.LooksLikePlaylist(url))
                {
                    SetStatus("Reading playlist...");
                    var playlist = await DownloadService.ProbePlaylistAsync(url);
                    if (playlist != null)
                    {
                        var hasSingleVideo = Regex.IsMatch(url, @"[?&]v=", RegexOptions.IgnoreCase);
                        var dlg = new PlaylistWindow(playlist, hasSingleVideo) { Owner = this };
                        if (dlg.ShowDialog() == true)
                        {
                            var positions = dlg.SelectedPositions;
                            selectedCount = positions.Count;
                            playlistItems = DownloadService.ToPlaylistItems(positions);
                            item.Title = $"{playlist.Title} ({selectedCount} of {playlist.Entries.Count})";
                            if (dlg.UseFolder)
                                item.SaveFolder = Path.Combine(item.SaveFolder, PlaylistWindow.SafeFolderName(playlist.Title));
                        }
                        else if (!dlg.SingleOnly)
                        {
                            SetStatus("Cancelled.");
                            return;
                        }
                    }
                }

                ActiveDownloads.Add(item);
                SetStatus($"Downloading {url}...");

                var tempDir = Path.Combine(Path.GetTempPath(), "UniDown", Guid.NewGuid().ToString());
                Directory.CreateDirectory(tempDir);

                await DownloadService.StartAsync(
                    item,
                    tempDir,
                    log: line =>
                    {
                        Dispatcher.Invoke(() =>
                        {
                            _consoleWindow?.AppendLine(line);

                            var m = Regex.Match(line, @"(\d+(\.\d+)?)%");
                            if (m.Success && double.TryParse(m.Groups[1].Value, out var p))
                                item.Progress = p;
                        });
                    },
                    onFinished: () =>
                    {
                        Dispatcher.Invoke(() =>
                        {
                            // The auto-fixer may have changed yt-dlp underneath us.
                            _ = RefreshToolsChipAsync();
                            var got = Directory.GetFiles(tempDir).Length;
                            item.Files = MoveFilesAndOpenFolder(tempDir, item.SaveFolder);

                            ActiveDownloads.Remove(item);
                            CompletedDownloads.Add(item);
                            SaveCompletedDownloads();
                            SetStatus($"Finished: {item.Title}");
                            if (playlistItems != null && got < selectedCount)
                                MessageBox.Show(
                                    $"Downloaded {got} of {selectedCount}. The rest couldn't be downloaded " +
                                    "(they may be private, removed or blocked). Open the console (F5) for details.",
                                    "Some items were skipped", MessageBoxButton.OK, MessageBoxImage.Information);
                        });
                    },
                    onError: reason =>
                    {
                        Dispatcher.Invoke(() =>
                        {
                            ActiveDownloads.Remove(item);
                            if (string.IsNullOrEmpty(reason))
                                SetStatus($"Cancelled: {item.Title}");
                            else
                            {
                                SetStatus($"Failed: {item.Title}");
                                MessageBox.Show(reason, "Download Failed", MessageBoxButton.OK, MessageBoxImage.Error);
                            }

                            try { Directory.Delete(tempDir, true); } catch { }
                        });
                    },
                    playlistItems);
            }
            finally
            {
                _isDownloading = false;
                UrlBox.Clear();
            }
        }

        private List<string> MoveFilesAndOpenFolder(string tempDir, string saveFolder)
        {
            var moved = new List<string>();
            try
            {
                Directory.CreateDirectory(saveFolder); // a playlist's own folder may not exist yet
                foreach (var file in Directory.GetFiles(tempDir))
                {
                    var name = Path.GetFileName(file);
                    var dest = Path.Combine(saveFolder, name);

                    int i = 1;
                    while (File.Exists(dest))
                    {
                        dest = Path.Combine(
                            saveFolder,
                            $"{Path.GetFileNameWithoutExtension(name)} ({i++}){Path.GetExtension(name)}");
                    }

                    File.Move(file, dest);
                    moved.Add(dest);
                }

                Directory.Delete(tempDir, true);
                Process.Start("explorer.exe", saveFolder);
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message);
            }
            return moved;
        }

        // =========================
        // UNIPLAYER
        // =========================

        private static readonly string UniPlayerExe = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "UniPlayer", "UniPlayer.exe");

        public Visibility UniPlayerButton => File.Exists(UniPlayerExe) ? Visibility.Visible : Visibility.Collapsed;

        // Hands the first downloaded song (or, for older history, the folder) to UniPlayer.
        private void PlayInUniPlayer_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is not DownloadItem item) return;
            var target = item.Files.FirstOrDefault(File.Exists) ?? item.SaveFolder;
            try
            {
                Process.Start(new ProcessStartInfo(UniPlayerExe) { ArgumentList = { target }, UseShellExecute = false });
            }
            catch (Exception ex)
            {
                MessageBox.Show("Couldn't start UniPlayer: " + ex.Message, "UniPlayer", MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }

        // =========================
        // UI ACTIONS
        // =========================

        private void ToggleTheme_Click(object sender, RoutedEventArgs e)
        {
            _isDarkTheme = !_isDarkTheme;
            ApplyTheme();
        }

        private void Settings_Click(object sender, RoutedEventArgs e)
        {
            using var dlg = new Forms.FolderBrowserDialog();
            if (dlg.ShowDialog() == Forms.DialogResult.OK)
            {
                AppSettings.SaveFolder(dlg.SelectedPath);
                SetStatus($"Save folder set to {dlg.SelectedPath}");
            }
        }

        private void RemoveActiveButton_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item)
                item.Cancel();
        }

        private void RemoveCompletedButton_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item)
            {
                CompletedDownloads.Remove(item);
                SaveCompletedDownloads();
            }
        }

        private void OpenFolder_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item && Directory.Exists(item.SaveFolder))
                Process.Start("explorer.exe", item.SaveFolder);
        }

        private void CopyUrl_Click(object sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item)
            {
                Clipboard.SetText(item.Url);
                SetStatus("URL copied to clipboard.");
            }
        }

        private void ClearCompleted_Click(object sender, RoutedEventArgs e)
        {
            if (CompletedDownloads.Count == 0) return;

            var result = MessageBox.Show(
                "Clear the entire completed downloads history?",
                "Clear History",
                MessageBoxButton.YesNo,
                MessageBoxImage.Question);

            if (result == MessageBoxResult.Yes)
            {
                CompletedDownloads.Clear();
                SaveCompletedDownloads();
                SetStatus("Completed history cleared.");
            }
        }

        private void About_Click(object sender, RoutedEventArgs e)
        {
            MessageBox.Show(
                "Hey 👋\nJust a heads up — UniDown has a built-in console.\n" +
                "Press F5 to reveal it in the menu if you're interested.",
                "Debug Tips",
                MessageBoxButton.OK,
                MessageBoxImage.Information
            );
        }

        private void NewDownload_Click(object sender, RoutedEventArgs e) =>
            Download_Click(sender, e);

        private void Exit_Click(object sender, RoutedEventArgs e)
        {
            SaveCompletedDownloads();
            Application.Current.Shutdown();
        }

        protected override void OnClosed(EventArgs e)
        {
            SaveCompletedDownloads();
            base.OnClosed(e);
        }
    }

    public class RelayCommand : ICommand
    {
        private readonly Action _execute;
        public RelayCommand(Action execute) => _execute = execute;
        public event EventHandler? CanExecuteChanged;
        public bool CanExecute(object? parameter) => true;
        public void Execute(object? parameter) => _execute();
    }
}
