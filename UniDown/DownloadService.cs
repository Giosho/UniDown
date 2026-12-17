using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
#if !AVALONIA
using System.Windows;
#endif

namespace UniDown.Installer
{
    public static class DownloadService
    {
        // e.g. "  42.1% of ~12.34MiB at 3.21MiB/s ETA 00:07"
        private static readonly Regex FullProgressRx = new(
            @"(\d+(\.\d+)?)%\s+of\s+([~\d\.]+[A-Za-z]+)\s+at\s+([\d\.]+[A-Za-z/]+)\s+ETA\s+([\d:]+)",
            RegexOptions.Compiled);

        private static readonly Regex PercentOnlyRx = new(
            @"(\d+(\.\d+)?)%",
            RegexOptions.Compiled);

        // Extra yt-dlp arguments the auto-fixer cycles through when a download fails.
        // Index 0 is the plain default; the index that last worked is remembered.
        // Browser cookies come last: they read the user's logged-in session, so only as a final resort.
        private static readonly string[] FixProfiles = new[]
        {
            "",
            "--extractor-args \"youtube:player_client=tv,web_safari,mweb\"",
            "--extractor-args \"youtube:player_client=ios,web_embedded\"",
            "--force-ipv4 --extractor-args \"youtube:player_client=default,-android_vr\"",
        }.Concat(OperatingSystem.IsWindows()
            ? new[] { "--cookies-from-browser edge", "--cookies-from-browser chrome", "--cookies-from-browser firefox" }
            : new[] { "--cookies-from-browser firefox", "--cookies-from-browser brave", "--cookies-from-browser chromium", "--cookies-from-browser chrome" }
        ).ToArray();

        // Errors no amount of updating or retrying can fix - stop immediately.
        private static readonly string[] HopelessMarkers =
        {
            "Private video", "This video is private", "has been removed",
            "not available in your country", "blocked it in your country", "Unsupported URL",
            "is not a valid URL", "Premieres in", "members-only", "Join this channel",
            "account associated with this video has been terminated",
            "No space left", "Permission denied",
        };

        public record PlaylistInfo(string Title, List<string> Entries);

        // shortcut: only probes URLs that look like playlists (YouTube list=, SoundCloud sets, albums),
        // so single videos don't pay for an extra yt-dlp run; widen the pattern if other sites need it.
        public static bool LooksLikePlaylist(string url) =>
            Regex.IsMatch(url, @"[?&]list=|/playlist|/sets/|/album/", RegexOptions.IgnoreCase);

        // Lists a playlist's entries without downloading them. Null for a single video or on any failure.
        public static async Task<PlaylistInfo?> ProbePlaylistAsync(string url)
        {
            if (!File.Exists(ToolsUpdater.YtDlpPath)) return null;
            try
            {
                using var p = Process.Start(new ProcessStartInfo
                {
                    FileName = ToolsUpdater.YtDlpPath,
                    Arguments = $"--flat-playlist --yes-playlist -J --no-warnings \"{url}\"",
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    CreateNoWindow = true
                });
                if (p == null) return null;

                using var cts = new System.Threading.CancellationTokenSource(TimeSpan.FromMinutes(2));
                string json;
                try
                {
                    json = await p.StandardOutput.ReadToEndAsync(cts.Token);
                    await p.WaitForExitAsync(cts.Token);
                }
                catch (OperationCanceledException)
                {
                    try { p.Kill(); } catch { }
                    return null;
                }

                using var doc = System.Text.Json.JsonDocument.Parse(json);
                var root = doc.RootElement;
                if (Str(root, "_type") != "playlist" ||
                    !root.TryGetProperty("entries", out var entries) ||
                    entries.ValueKind != System.Text.Json.JsonValueKind.Array)
                    return null;

                var titles = new List<string>();
                foreach (var e in entries.EnumerateArray())
                    titles.Add(Str(e, "title") ?? Str(e, "url") ?? $"Item {titles.Count + 1}");

                return titles.Count == 0 ? null : new PlaylistInfo(Str(root, "title") ?? "Playlist", titles);
            }
            catch
            {
                return null;
            }

            static string? Str(System.Text.Json.JsonElement el, string name) =>
                el.ValueKind == System.Text.Json.JsonValueKind.Object &&
                el.TryGetProperty(name, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String &&
                !string.IsNullOrWhiteSpace(v.GetString())
                    ? v.GetString()
                    : null;
        }

        // 1-based positions to yt-dlp's --playlist-items syntax, e.g. [1,2,3,5,7,8] -> "1-3,5,7-8".
        // Ranges keep the command line short for long playlists.
        public static string ToPlaylistItems(IEnumerable<int> positions)
        {
            var parts = new List<string>();
            int? start = null, prev = null;
            foreach (var n in positions.Distinct().OrderBy(x => x))
            {
                if (prev == n - 1) { prev = n; continue; }
                if (start != null) parts.Add(start == prev ? $"{start}" : $"{start}-{prev}");
                start = prev = n;
            }
            if (start != null) parts.Add(start == prev ? $"{start}" : $"{start}-{prev}");
            return string.Join(",", parts);
        }

        static DownloadService()
        {
            Debug.Assert(ToPlaylistItems(new[] { 8, 1, 2, 3, 5, 7 }) == "1-3,5,7-8");
            Debug.Assert(ToPlaylistItems(new[] { 4 }) == "4");
            Debug.Assert(ToPlaylistItems(Array.Empty<int>()) == "");
        }

        public static async Task StartAsync(
            DownloadItem item,
            string tempDir,
            Action<string> log,
            Action onFinished,
            Action<string>? onError = null,
            string? playlistItems = null)
        {
            var ytDlpPath = ToolsUpdater.YtDlpPath;

            if (!File.Exists(ytDlpPath))
            {
                // Nothing to run - fetch it ourselves instead of asking the user to.
                item.Status = "Installing yt-dlp";
                await ToolsUpdater.UpdateYtDlpAsync(log, AppSettings.LoadUseNightly());

                if (!File.Exists(ytDlpPath))
                {
                    item.Status = "Error";
                    onError?.Invoke("yt-dlp could not be downloaded. Check your internet connection and try again.");
                    return;
                }
            }

            var format = item.Format.ToLowerInvariant();
            var wantsAudio = format is "mp3" or "wav" or "m4a";

            // Audio extraction needs ffmpeg as a post-processor.
            if (wantsAudio && !File.Exists(ToolsUpdater.FfmpegPath))
            {
                item.Status = "Installing ffmpeg";
                await ToolsUpdater.UpdateFfmpegAsync(log);

                if (!File.Exists(ToolsUpdater.FfmpegPath))
                {
                    item.Status = "Error";
                    onError?.Invoke("ffmpeg is missing and could not be downloaded, so audio conversion can't run." +
                        (OperatingSystem.IsLinux() ? " Install it with: sudo apt install ffmpeg" : ""));
                    return;
                }
            }

            var outputTemplate = Path.Combine(tempDir, "%(title)s.%(ext)s");

            // --ignore-errors: one private or removed song shouldn't stop the rest of a playlist.
            var playlistArgs = playlistItems == null
                ? "--no-playlist"
                : $"--yes-playlist --playlist-items {playlistItems} --ignore-errors";

            var baseArgs = wantsAudio
                ? $"{playlistArgs} -x --audio-format {format} --audio-quality 0 -o \"{outputTemplate}\" \"{item.Url}\""
                : $"{playlistArgs} -f bestvideo+bestaudio/best --merge-output-format mp4 -o \"{outputTemplate}\" \"{item.Url}\"";

            baseArgs += " --retries 5 --extractor-retries 3 --fragment-retries 5";

            if (File.Exists(ToolsUpdater.FfmpegPath))
                baseArgs += $" --ffmpeg-location \"{ToolsUpdater.FfmpegPath}\"";

            // NOTE: aria2c is intentionally NOT wired in. YouTube's stream URLs are
            // session-bound to the HTTP client that requested them; aria2c as a separate
            // process gets 403s. yt-dlp's own downloader is used instead.

            // ---- Auto-fix ladder -------------------------------------------------
            // 0. run with the profile that worked last time
            // 1. on a fixable failure: update yt-dlp (stable) and retry
            // 2. clear yt-dlp's cache, switch to the nightly build and retry
            // 3. walk through the remaining profiles (other clients, IPv4, browser cookies)
            // Every step is logged and shown in the item's Status; the user does nothing.
            var startProfile = Math.Clamp(AppSettings.LoadFixProfile(), 0, FixProfiles.Length - 1);
            var order = new List<int> { startProfile };
            for (int i = 0; i < FixProfiles.Length; i++)
                if (i != startProfile) order.Add(i);

            var result = await RunOnceAsync(item, ytDlpPath, baseArgs, FixProfiles[startProfile], tempDir, log);
            var step = 0;

            while (!result.Succeeded)
            {
                if (item.CancelRequested)
                {
                    item.Status = "Cancelled";
                    onError?.Invoke("");
                    return;
                }

                if (result.Exception != null || IsHopeless(result.ErrorText))
                    break;

                if (step == 0)
                {
                    step++;
                    item.Status = "Auto-fixing: updating yt-dlp";
                    log("[auto-fix] Download failed - checking for a yt-dlp update...");
                    var upd = await ToolsUpdater.UpdateYtDlpAsync(log, AppSettings.LoadUseNightly());
                    if (!upd.Changed) continue; // already current: skip the pointless retry

                    log("[auto-fix] Retrying with the updated yt-dlp...");
                    result = await RunOnceAsync(item, ytDlpPath, baseArgs, FixProfiles[startProfile], tempDir, log);
                }
                else if (step == 1)
                {
                    step++;
                    item.Status = "Auto-fixing: trying nightly build";
                    log("[auto-fix] Clearing cache and switching to yt-dlp nightly...");
                    await RunQuickAsync(ytDlpPath, "--rm-cache-dir");
                    var upd = await ToolsUpdater.UpdateYtDlpAsync(log, nightly: true, force: false);
                    if (upd.Changed) AppSettings.SaveUseNightly(true);

                    log("[auto-fix] Retrying...");
                    result = await RunOnceAsync(item, ytDlpPath, baseArgs, FixProfiles[startProfile], tempDir, log);
                    if (result.Succeeded && upd.Changed) AppSettings.SaveUseNightly(true);
                }
                else
                {
                    // order[0] already ran; walk the rest.
                    var next = step - 1;
                    step++;
                    if (next >= order.Count) break;

                    var profile = order[next];
                    item.Status = $"Auto-fixing: method {next}/{order.Count - 1}";
                    log($"[auto-fix] Trying alternate method: {FixProfiles[profile]}");
                    result = await RunOnceAsync(item, ytDlpPath, baseArgs, FixProfiles[profile], tempDir, log);
                    if (result.Succeeded) AppSettings.SaveFixProfile(profile);
                }
            }

            if (!result.Succeeded)
            {
                if (item.CancelRequested)
                {
                    item.Status = "Cancelled";
                    onError?.Invoke("");
                    return;
                }

                item.Status = "Failed";
                var reason = result.Exception?.Message;
                if (string.IsNullOrWhiteSpace(reason)) reason = result.ErrorText;
                if (string.IsNullOrWhiteSpace(reason))
                    reason = $"yt-dlp exited with code {result.ExitCode} and produced no output file.";

                onError?.Invoke($"Download failed: {reason}\n\nUniDown already tried updating itself and every fallback method. " +
                                "Open the console (F5) for the full log.");
                return;
            }

            item.Progress = 100;
            item.Status = "Finished";
            onFinished();
        }

        private static bool IsHopeless(string error) =>
            HopelessMarkers.Any(m => error.Contains(m, StringComparison.OrdinalIgnoreCase));

        private readonly record struct RunResult(bool Succeeded, int ExitCode, string ErrorText, Exception? Exception);

        private static async Task<RunResult> RunOnceAsync(
            DownloadItem item, string ytDlpPath, string baseArgs, string extraArgs,
            string tempDir, Action<string> log)
        {
            if (item.CancelRequested)
                return new(false, -1, "", null);

            item.Status = "Downloading";
            item.Progress = 0;

            var psi = new ProcessStartInfo
            {
                FileName = ytDlpPath,
                Arguments = $"{baseArgs} {extraArgs}".Trim(),
                WorkingDirectory = Path.GetDirectoryName(ytDlpPath),
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };

            var errors = new StringBuilder();
            using var p = new Process { StartInfo = psi };
            item.Process = p;

            p.OutputDataReceived += (_, e) => Parse(e.Data, item, log);
            p.ErrorDataReceived += (_, e) =>
            {
                if (!string.IsNullOrWhiteSpace(e.Data) &&
                    e.Data.Contains("ERROR", StringComparison.OrdinalIgnoreCase))
                    errors.AppendLine(e.Data);
                Parse(e.Data, item, log);
            };

            try
            {
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();

                await p.WaitForExitAsync();

                var hasOutput = Directory.GetFiles(tempDir)
                    .Any(f => !f.EndsWith(".part", StringComparison.OrdinalIgnoreCase));
                // With --ignore-errors yt-dlp exits 1 when only some playlist items failed; keep what we got.
                var exitOk = p.ExitCode == 0 || baseArgs.Contains("--ignore-errors");
                return new(exitOk && hasOutput, p.ExitCode, errors.ToString().Trim(), null);
            }
            catch (Exception ex)
            {
                return new(false, -1, errors.ToString().Trim(), ex);
            }
        }

        private static async Task RunQuickAsync(string exe, string args)
        {
            try
            {
                using var p = Process.Start(new ProcessStartInfo
                {
                    FileName = exe,
                    Arguments = args,
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                if (p != null) await p.WaitForExitAsync();
            }
            catch { }
        }

        private static void Parse(string? line, DownloadItem item, Action<string> log)
        {
            if (string.IsNullOrWhiteSpace(line)) return;

#if AVALONIA
            Avalonia.Threading.Dispatcher.UIThread.Invoke(() =>
#else
            Application.Current?.Dispatcher.Invoke(() =>
#endif
            {
                log?.Invoke(line);

                if (line.StartsWith("[youtube] ") && line.Contains(": Title: "))
                {
                    var parts = line.Split(new[] { ": Title: " }, StringSplitOptions.None);
                    if (parts.Length > 1)
                        item.Title = parts[1].Trim();
                }

                var itemOf = Regex.Match(line, @"Downloading item (\d+) of (\d+)");
                if (itemOf.Success)
                    item.Status = $"Downloading {itemOf.Groups[1].Value} of {itemOf.Groups[2].Value}";

                var full = FullProgressRx.Match(line);
                if (full.Success)
                {
                    if (double.TryParse(full.Groups[1].Value, out var pct))
                        item.Progress = pct;

                    item.Size = full.Groups[3].Value;
                    item.Speed = full.Groups[4].Value;
                    item.ETA = full.Groups[5].Value;
                    return;
                }

                var percentOnly = PercentOnlyRx.Match(line);
                if (percentOnly.Success && double.TryParse(percentOnly.Groups[1].Value, out var p))
                    item.Progress = p;
            });
        }
    }
}
