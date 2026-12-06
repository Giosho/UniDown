using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using UniDown;

namespace UniPlayer
{
    public class SearchResult : INotifyPropertyChanged
    {
        public string Url { get; init; } = "";
        public string Id { get; init; } = "";
        public string Title { get; init; } = "";
        public string Channel { get; init; } = "";
        public TimeSpan Duration { get; init; }
        public string Length => Duration == TimeSpan.Zero ? "" : new Song("", "", "", Duration).Length;

        private string _status = "";
        public string Status
        {
            get => _status;
            set { _status = value; PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Status))); }
        }

        public event PropertyChangedEventHandler? PropertyChanged;
    }

    // Search, play and save music from the web with yt-dlp.
    public static class Online
    {
        private static readonly string CacheDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UniPlayer", "Cache");

        public static async Task<List<SearchResult>> SearchAsync(string query)
        {
            var (ok, json, error) = await RunAsync($"ytsearch20:{query}", "--flat-playlist", "-J", "--no-warnings");
            if (!ok) throw new Exception(error);

            using var doc = JsonDocument.Parse(json);
            var results = new List<SearchResult>();
            if (!doc.RootElement.TryGetProperty("entries", out var entries)) return results;

            foreach (var e in entries.EnumerateArray())
            {
                var id = Str(e, "id");
                if (id == null) continue;
                results.Add(new SearchResult
                {
                    Id = id,
                    Url = Str(e, "url") ?? $"https://www.youtube.com/watch?v={id}",
                    Title = Str(e, "title") ?? id,
                    Channel = Str(e, "channel") ?? Str(e, "uploader") ?? "",
                    Duration = e.TryGetProperty("duration", out var d) && d.ValueKind == JsonValueKind.Number
                        ? TimeSpan.FromSeconds(d.GetDouble())
                        : TimeSpan.Zero
                });
            }
            return results;
        }

        /// <summary>Downloads the audio to the cache (once) and returns the file to play.</summary>
        // Download first instead of streaming: YouTube's links refuse any program but yt-dlp (tested: 403, even with curl).
        public static Task<string> GetPlayableAsync(SearchResult r)
        {
            // A click on a song that is being pre-loaded joins that download instead of starting a second one.
            lock (Fetching)
            {
                if (!Fetching.TryGetValue(r.Id, out var t) || t.IsCompleted)
                    Fetching[r.Id] = t = FetchAsync(r);
                return t;
            }
        }

        private static readonly Dictionary<string, Task<string>> Fetching = new();

        private static async Task<string> FetchAsync(SearchResult r)
        {
            var cached = FindCached(r.Id);
            if (cached != null) return cached;

            // ffmpeg must fix YouTube's file: Windows' player sees the raw one as already finished (tested).
            await EnsureFfmpegAsync();
            Directory.CreateDirectory(CacheDir);
            var (ok, _, error) = await RunAsync(r.Url, "--no-playlist", "--no-warnings",
                "-f", "bestaudio[ext=m4a]/bestaudio",
                "--ffmpeg-location", ToolsUpdater.FfmpegPath,
                "-o", Path.Combine(CacheDir, "%(id)s.%(ext)s"));
            return (ok ? FindCached(r.Id) : null) ?? throw new Exception(error);
        }

        /// <summary>Saves the song as an MP3 with its title and artist into the folder.</summary>
        public static async Task SaveAsync(SearchResult r, string folder)
        {
            await EnsureFfmpegAsync();
            Directory.CreateDirectory(folder);
            var (ok, _, error) = await RunAsync(r.Url, "--no-playlist", "--no-warnings",
                "-x", "--audio-format", "mp3", "--audio-quality", "0", "--embed-metadata",
                "--ffmpeg-location", ToolsUpdater.FfmpegPath,
                "-o", Path.Combine(folder, "%(title)s.%(ext)s"));
            if (!ok) throw new Exception(error);
        }

        private static async Task EnsureFfmpegAsync()
        {
            if (!File.Exists(ToolsUpdater.FfmpegPath))
                await ToolsUpdater.UpdateFfmpegAsync();
            if (!File.Exists(ToolsUpdater.FfmpegPath))
                throw new Exception("ffmpeg could not be downloaded. Check your internet connection.");
        }

        /// <summary>Forgets songs played from search more than a week ago.</summary>
        public static void CleanCache()
        {
            try
            {
                foreach (var f in Directory.EnumerateFiles(CacheDir))
                    if (File.GetLastWriteTime(f) < DateTime.Now.AddDays(-7)) File.Delete(f);
            }
            catch { }
        }

        private static string? FindCached(string id) =>
            Directory.Exists(CacheDir)
                ? Directory.EnumerateFiles(CacheDir, id + ".*")
                    .FirstOrDefault(f => !f.EndsWith(".part", StringComparison.OrdinalIgnoreCase) &&
                                         !f.EndsWith(".ytdl", StringComparison.OrdinalIgnoreCase))
                : null;

        // Runs yt-dlp; if it fails, updates yt-dlp once and tries again (sites change often).
        private static async Task<(bool Ok, string Output, string Error)> RunAsync(params string[] args)
        {
            if (!File.Exists(ToolsUpdater.YtDlpPath))
                await ToolsUpdater.UpdateYtDlpAsync(nightly: AppSettings.LoadUseNightly());
            if (!File.Exists(ToolsUpdater.YtDlpPath))
                return (false, "", "yt-dlp could not be downloaded. Check your internet connection.");

            var first = await RunOnceAsync(args);
            if (first.Ok) return first;

            var update = await ToolsUpdater.UpdateYtDlpAsync(nightly: AppSettings.LoadUseNightly());
            return update.Changed ? await RunOnceAsync(args) : first;
        }

        private static async Task<(bool Ok, string Output, string Error)> RunOnceAsync(string[] args)
        {
            var psi = new ProcessStartInfo
            {
                FileName = ToolsUpdater.YtDlpPath,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };
            foreach (var a in args) psi.ArgumentList.Add(a); // no quoting bugs with odd search text

            try
            {
                using var p = Process.Start(psi)!;
                var output = p.StandardOutput.ReadToEndAsync();
                var error = p.StandardError.ReadToEndAsync();
                await p.WaitForExitAsync();
                var err = string.Join("\n", (await error).Split('\n').Where(l => l.Contains("ERROR"))).Trim();
                return (p.ExitCode == 0, await output, err.Length > 0 ? err : $"yt-dlp exited with code {p.ExitCode}.");
            }
            catch (Exception ex)
            {
                return (false, "", ex.Message);
            }
        }

        private static string? Str(JsonElement el, string name) =>
            el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(v.GetString())
                ? v.GetString()
                : null;
    }
}
