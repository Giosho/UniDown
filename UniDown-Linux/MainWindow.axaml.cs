using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Data.Converters;
using Avalonia.Input;
using Avalonia.Input.Platform;
using Avalonia.Interactivity;
using Avalonia.Media;
using Avalonia.Platform.Storage;
using Avalonia.Styling;
using Avalonia.Threading;
using UniDown.Installer;

namespace UniDown
{
    // Port of UniDown/MainWindow.xaml.cs; the flow is kept the same so fixes can be copied between the two.
    public partial class MainWindow : Window
    {
        public ObservableCollection<DownloadItem> ActiveDownloads { get; } = new();
        public ObservableCollection<DownloadItem> CompletedDownloads { get; } = new();

        private bool _isDownloading;
        private ConsoleWindow? _consoleWindow;

        private static readonly string CompletedPath =
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData, Environment.SpecialFolderOption.Create), "UniDown", "completed.json");

        public MainWindow()
        {
            InitializeComponent();
            DataContext = this;
            LoadCompletedDownloads();
            _ = InitializeToolsAsync();
        }

        // F5 shows the Console button, as on Windows.
        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.Key == Key.F5)
            {
                ConsoleMenuItem.IsVisible = !ConsoleMenuItem.IsVisible;
                e.Handled = true;
            }
            base.OnKeyDown(e);
        }

        // =========================
        // TOOL UPDATES
        // =========================

        private readonly DispatcherTimer _autoUpdateTimer = new() { Interval = TimeSpan.FromHours(3) };

        private void ConsoleLog(string line) => Dispatcher.UIThread.Invoke(() => _consoleWindow?.AppendLine(line));

        private async Task InitializeToolsAsync()
        {
            SetToolsChip("Checking tools...", busy: true);
            SetStatus("Checking tools (yt-dlp, ffmpeg)...");

            var report = await ToolsUpdater.UpdateAllAsync(ConsoleLog);

            await RefreshToolsChipAsync();
            SetStatus(File.Exists(ToolsUpdater.YtDlpPath)
                ? "Tools ready."
                : "yt-dlp is missing - UniDown will retry automatically.");

            _consoleWindow?.AppendLine("---- Tool check complete ----");
            _consoleWindow?.AppendLine(report);

            _autoUpdateTimer.Tick += async (_, _) =>
            {
                var r = await ToolsUpdater.UpdateYtDlpAsync(ConsoleLog, AppSettings.LoadUseNightly());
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

        private static readonly IBrush BusyBrush = new SolidColorBrush(Color.Parse("#7C5CFF"));
        private static readonly IBrush OkBrush = new SolidColorBrush(Color.Parse("#3DD68C"));

        private void SetToolsChip(string text, bool busy) => Dispatcher.UIThread.Invoke(() =>
        {
            ToolsText.Text = text;
            ToolsDot.Fill = busy ? BusyBrush : OkBrush;
        });

        private async void UpdateTools_Click(object? sender, RoutedEventArgs e)
        {
            EnsureConsoleWindowOpen();
            SetStatus("Updating tools...");
            var report = await ToolsUpdater.UpdateAllAsync(ConsoleLog);
            await RefreshToolsChipAsync();
            SetStatus("Tool update finished.");
            await Dialogs.ShowAsync(this, report, "Tool Update Report");
        }

        private void SetStatus(string text) => Dispatcher.UIThread.Invoke(() => StatusText.Text = text);

        // =========================
        // CONSOLE
        // =========================

        private void EnsureConsoleWindowOpen()
        {
            if (_consoleWindow == null || !_consoleWindow.IsVisible)
            {
                _consoleWindow = new ConsoleWindow();
                _consoleWindow.Show(this);
            }
            else
            {
                _consoleWindow.Activate();
            }
        }

        private void OpenConsoleWindow_Click(object? sender, RoutedEventArgs e) => EnsureConsoleWindowOpen();

        // =========================
        // LOAD / SAVE
        // =========================

        private void LoadCompletedDownloads()
        {
            try
            {
                if (!File.Exists(CompletedPath)) return;
                var items = JsonSerializer.Deserialize<List<DownloadItem>>(File.ReadAllText(CompletedPath));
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
                File.WriteAllText(CompletedPath, JsonSerializer.Serialize(CompletedDownloads.ToList()));
            }
            catch { }
        }

        // =========================
        // DOWNLOAD
        // =========================

        private static string? ExtractUrl(string input)
        {
            if (string.IsNullOrWhiteSpace(input)) return null;

            if (Uri.TryCreate(input, UriKind.Absolute, out var direct) &&
                (direct.Scheme == Uri.UriSchemeHttp || direct.Scheme == Uri.UriSchemeHttps))
                return input;

            // Messy paste (a copied log line with a URL buried in it): take the first http(s) link.
            var match = Regex.Match(input, @"https?://\S+");
            if (match.Success &&
                Uri.TryCreate(match.Value, UriKind.Absolute, out var found) &&
                (found.Scheme == Uri.UriSchemeHttp || found.Scheme == Uri.UriSchemeHttps))
                return match.Value;

            return null;
        }

        private void UrlBox_KeyDown(object? sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter)
                Download_Click(sender, new RoutedEventArgs());
        }

        private async void Download_Click(object? sender, RoutedEventArgs e)
        {
            if (string.IsNullOrWhiteSpace(UrlBox.Text)) return;
            if (_isDownloading) return;

            _isDownloading = true;

            var saveFolder = AppSettings.LoadFolder();
            if (string.IsNullOrWhiteSpace(saveFolder) || !Directory.Exists(saveFolder))
            {
                await Dialogs.ShowAsync(this, "Please choose a download folder with \"Save folder\" first.", "Save folder not set");
                _isDownloading = false;
                return;
            }

            try
            {
                var url = ExtractUrl(UrlBox.Text.Trim());
                if (url == null)
                {
                    await Dialogs.ShowAsync(this,
                        "That doesn't look like a valid link. Paste the URL from your browser's " +
                        "address bar, not text copied from the console.", "Invalid URL");
                    return;
                }

                var format = FmtMp4.IsChecked == true ? "MP4"
                    : FmtWav.IsChecked == true ? "WAV"
                    : FmtM4a.IsChecked == true ? "M4A"
                    : "MP3";

                var item = new DownloadItem { Url = url, Format = format, SaveFolder = saveFolder, Status = "Waiting" };

                string? playlistItems = null;
                var selectedCount = 0;
                if (DownloadService.LooksLikePlaylist(url))
                {
                    SetStatus("Reading playlist...");
                    var playlist = await DownloadService.ProbePlaylistAsync(url);
                    if (playlist != null)
                    {
                        var hasSingleVideo = Regex.IsMatch(url, @"[?&]v=", RegexOptions.IgnoreCase);
                        var dlg = new PlaylistWindow(playlist, hasSingleVideo);
                        if (await dlg.ShowDialog<bool?>(this) == true)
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
                    log: line => Dispatcher.UIThread.Invoke(() =>
                    {
                        _consoleWindow?.AppendLine(line);
                        var m = Regex.Match(line, @"(\d+(\.\d+)?)%");
                        if (m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var p))
                            item.Progress = p;
                    }),
                    onFinished: () => Dispatcher.UIThread.Invoke(() =>
                    {
                        _ = RefreshToolsChipAsync();
                        var got = Directory.GetFiles(tempDir).Length;
                        item.Files = MoveFilesAndOpenFolder(tempDir, item.SaveFolder);

                        ActiveDownloads.Remove(item);
                        CompletedDownloads.Add(item);
                        SaveCompletedDownloads();
                        SetStatus($"Finished: {item.Title}");
                        if (playlistItems != null && got < selectedCount)
                            _ = Dialogs.ShowAsync(this,
                                $"Downloaded {got} of {selectedCount}. The rest couldn't be downloaded " +
                                "(they may be private, removed or blocked). Press F5, then Console, for details.",
                                "Some items were skipped");
                    }),
                    onError: reason => Dispatcher.UIThread.Invoke(() =>
                    {
                        ActiveDownloads.Remove(item);
                        if (string.IsNullOrEmpty(reason))
                            SetStatus($"Cancelled: {item.Title}");
                        else
                        {
                            SetStatus($"Failed: {item.Title}");
                            _ = Dialogs.ShowAsync(this, reason, "Download Failed");
                        }
                        try { Directory.Delete(tempDir, true); } catch { }
                    }),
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
                Directory.CreateDirectory(saveFolder);
                foreach (var file in Directory.GetFiles(tempDir))
                {
                    var name = Path.GetFileName(file);
                    var dest = Path.Combine(saveFolder, name);

                    int i = 1;
                    while (File.Exists(dest))
                        dest = Path.Combine(saveFolder,
                            $"{Path.GetFileNameWithoutExtension(name)} ({i++}){Path.GetExtension(name)}");

                    // File.Move copies across file systems (/tmp is often tmpfs), unlike rename(2).
                    File.Move(file, dest);
                    moved.Add(dest);
                }

                Directory.Delete(tempDir, true);
                OpenInFileManager(saveFolder);
            }
            catch (Exception ex)
            {
                _ = Dialogs.ShowAsync(this, ex.Message, "UniDown");
            }
            return moved;
        }

        private static void OpenInFileManager(string path)
        {
            try { Process.Start(new ProcessStartInfo("xdg-open") { ArgumentList = { path }, UseShellExecute = false }); }
            catch { }
        }

        // =========================
        // UNIPLAYER (where UniPlayer-Linux/install.sh puts it)
        // =========================

        internal static readonly string UniPlayerExe = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UniPlayer", "UniPlayer");

        private async void PlayInUniPlayer_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is not DownloadItem item) return;
            var target = item.Files.FirstOrDefault(File.Exists) ?? item.SaveFolder;
            try
            {
                Process.Start(new ProcessStartInfo(UniPlayerExe) { ArgumentList = { target }, UseShellExecute = false });
            }
            catch (Exception ex)
            {
                await Dialogs.ShowAsync(this, "Couldn't start UniPlayer: " + ex.Message, "UniPlayer");
            }
        }

        // =========================
        // UI ACTIONS
        // =========================

        private void ToggleTheme_Click(object? sender, RoutedEventArgs e)
        {
            var app = Application.Current!;
            app.RequestedThemeVariant = app.ActualThemeVariant == ThemeVariant.Dark ? ThemeVariant.Light : ThemeVariant.Dark;
        }

        private async void Settings_Click(object? sender, RoutedEventArgs e)
        {
            var current = await StorageProvider.TryGetFolderFromPathAsync(AppSettings.LoadFolder());
            var picked = await StorageProvider.OpenFolderPickerAsync(new FolderPickerOpenOptions
            {
                Title = "Where should downloads be saved?",
                SuggestedStartLocation = current,
                AllowMultiple = false
            });
            var path = picked.FirstOrDefault()?.TryGetLocalPath();
            if (path == null) return;
            AppSettings.SaveFolder(path);
            SetStatus($"Save folder set to {path}");
        }

        private void RemoveActiveButton_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item)
                item.Cancel();
        }

        private void RemoveCompletedButton_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item)
            {
                CompletedDownloads.Remove(item);
                SaveCompletedDownloads();
            }
        }

        private void OpenFolder_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item && Directory.Exists(item.SaveFolder))
                OpenInFileManager(item.SaveFolder);
        }

        private async void CopyUrl_Click(object? sender, RoutedEventArgs e)
        {
            if ((sender as Button)?.Tag is DownloadItem item && Clipboard != null)
            {
                await Clipboard.SetTextAsync(item.Url);
                SetStatus("URL copied to clipboard.");
            }
        }

        private async void ClearCompleted_Click(object? sender, RoutedEventArgs e)
        {
            if (CompletedDownloads.Count == 0) return;
            if (await Dialogs.ConfirmAsync(this, "Clear the entire completed downloads history?", "Clear History"))
            {
                CompletedDownloads.Clear();
                SaveCompletedDownloads();
                SetStatus("Completed history cleared.");
            }
        }

        private async void About_Click(object? sender, RoutedEventArgs e) =>
            await Dialogs.ShowAsync(this,
                "Hey 👋\nJust a heads up: UniDown has a built-in console.\n" +
                "Press F5 to reveal it in the menu if you're interested.",
                "Debug Tips");

        protected override void OnClosed(EventArgs e)
        {
            SaveCompletedDownloads();
            foreach (var item in ActiveDownloads.ToList()) item.Cancel();
            base.OnClosed(e);
        }
    }

    // "Play in UniPlayer" shows only when UniPlayer is installed, and not for MP4 (it plays music only).
    public class PlayButtonVisible : IValueConverter
    {
        public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
            File.Exists(MainWindow.UniPlayerExe) && value as string != "MP4";

        public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
            throw new NotSupportedException();
    }
}
