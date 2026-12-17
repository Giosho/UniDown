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
        /// <summary>Who made the song (not who uploaded it): the "Artist" in "Artist - Song", or the channel.</summary>
        public string Artist { get; init; } = "";
        /// <summary>Uploaded by someone other than the artist.</summary>
        public bool Reupload { get; init; }
        public string UploadedBy => Reupload ? $"Uploaded by {Channel}" : Channel;
        public TimeSpan Duration { get; init; }
        public string Thumb => $"https://i.ytimg.com/vi/{Id}/mqdefault.jpg";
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

        private static readonly System.Net.Http.HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(6) };

        /// <summary>Searches straight through YouTube's own search (well under a second); yt-dlp, which takes
        /// several seconds to start, only if that fails.</summary>
        public static async Task<List<SearchResult>> SearchAsync(string query, int count = 20)
        {
            List<(string Id, string Title, string Channel, double Seconds)> found;
            try
            {
                found = (await QuickSearchAsync(query)).Take(count).ToList();
                if (found.Count == 0) found = await YtdlpSearchAsync(query, count);
            }
            catch (Exception)
            {
                found = await YtdlpSearchAsync(query, count); // YouTube changed something or is unreachable
            }

            var creators = Creators(found.Select(f => (f.Title, f.Channel)).ToList());
            var results = found.Zip(creators, (f, c) => new SearchResult
            {
                Id = f.Id,
                Url = $"https://www.youtube.com/watch?v={f.Id}",
                Title = f.Title,
                Channel = f.Channel,
                Artist = c.Artist,
                Reupload = c.Reupload,
                Duration = TimeSpan.FromSeconds(f.Seconds)
            }).ToList();
            return WithoutReuploads(results);
        }

        private static async Task<List<(string, string, string, double)>> YtdlpSearchAsync(string query, int count)
        {
            var (ok, json, error) = await RunAsync($"ytsearch{count}:{query}", "--flat-playlist", "-J", "--no-warnings");
            if (!ok) throw new Exception(error);
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("entries", out var entries)) return new();
            return entries.EnumerateArray().Where(e => Str(e, "id") != null).Select(e => (
                Str(e, "id")!,
                Str(e, "title") ?? Str(e, "id")!,
                Str(e, "channel") ?? Str(e, "uploader") ?? "",
                e.TryGetProperty("duration", out var d) && d.ValueKind == JsonValueKind.Number ? d.GetDouble() : 0)).ToList();
        }

        private static async Task<List<(string, string, string, double)>> QuickSearchAsync(string query)
        {
            // params: videos only (no channels, playlists or shorts shelves)
            var body = JsonSerializer.Serialize(new
            {
                context = new { client = new { clientName = "WEB", clientVersion = "2.20250101.00.00", hl = "en" } },
                query,
                @params = "EgIQAQ=="
            });
            using var answer = await Http.PostAsync("https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                new System.Net.Http.StringContent(body, System.Text.Encoding.UTF8, "application/json"));
            answer.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStreamAsync());
            if (doc.RootElement.TryGetProperty("responseContext", out var rc) && Str(rc, "visitorData") is { } visitor)
                _visitorData = visitor;
            return ParseQuick(doc.RootElement);
        }

        /// <summary>Every video in YouTube's search answer, wherever it sits in the page layout; live streams (no length) left out.</summary>
        public static List<(string, string, string, double)> ParseQuick(JsonElement root)
        {
            var found = new List<(string, string, string, double)>();
            static string Text(JsonElement v, string name) =>
                !v.TryGetProperty(name, out var t) ? ""
                : t.TryGetProperty("simpleText", out var s) ? s.GetString() ?? ""
                : t.TryGetProperty("runs", out var runs) ? string.Concat(runs.EnumerateArray().Select(r => Str(r, "text")))
                : "";
            void Walk(JsonElement node)
            {
                if (node.ValueKind == JsonValueKind.Array) foreach (var x in node.EnumerateArray()) Walk(x);
                else if (node.ValueKind != JsonValueKind.Object) return;
                else if (node.TryGetProperty("videoRenderer", out var v))
                {
                    var id = Str(v, "videoId");
                    var length = Text(v, "lengthText");
                    if (id == null || length == "") return;
                    var channel = Text(v, "ownerText");
                    var seconds = length.Split(':').Aggregate(0.0, (a, p) => a * 60 + (double.TryParse(p, out var n) ? n : 0));
                    found.Add((id, Text(v, "title"), channel == "" ? Text(v, "longBylineText") : channel, seconds));
                }
                else foreach (var p in node.EnumerateObject()) Walk(p.Value);
            }
            Walk(root);
            return found;
        }

        /// <summary>The song's artist, and whether the channel is someone else (a reupload).</summary>
        public static (string Artist, bool Reupload) Creator(string title, string channel)
        {
            var owner = Covers.CleanArtist(channel);
            // "Artist - Song": the part before the dash names the artist.
            var dash = System.Text.RegularExpressions.Regex.Match(title, @"^(.{1,60}?)\s+[-–—]\s+\S");
            if (!dash.Success || channel.EndsWith(" - Topic")) return (owner, false); // a Topic channel is the label's own upload
            var artist = dash.Groups[1].Value.Trim();
            var a = Covers.Simple(artist);
            var o = Covers.Simple(owner);
            var own = o.Length >= 3 && a.Length >= 3 && (o.Contains(a) || a.Contains(o)) || LabelUpload(title);
            return (artist, !own);
        }

        // Record labels upload as "Artist - Song (Official Video)": theirs, not a fan's copy.
        private static bool LabelUpload(string title) =>
            System.Text.RegularExpressions.Regex.IsMatch(title, @"\bofficial\s+(music\s+|lyric\s+)?(video|audio)\b",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);

        /// <summary>Creator() for a whole search, then: a title naming an artist who uploads officially
        /// ("DEICIDE Serpents Of The Light (Full Album)" by a fan channel) is that artist's song, reuploaded.</summary>
        public static List<(string Artist, bool Reupload)> Creators(List<(string Title, string Channel)> found)
        {
            var first = found.Select(f => Creator(f.Title, f.Channel)).ToList();
            // Known artists: a Topic channel, or an own upload whose title names the artist (not just any channel).
            var known = found.Zip(first)
                .Where(x => !x.Second.Reupload && Covers.Simple(x.Second.Artist).Length >= 3
                            && (x.First.Channel.EndsWith(" - Topic") || Covers.Simple(x.First.Title).Contains(Covers.Simple(x.Second.Artist))))
                .Select(x => x.Second.Artist.Any(char.IsUpper)
                    ? x.Second.Artist
                    : System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(x.Second.Artist)) // "deicide - Topic"
                .GroupBy(Covers.Simple)
                .Select(g => g.OrderByDescending(a => a.Any(char.IsUpper) && a.Any(char.IsLower)).First()) // "Deicide" over "deicide"
                .ToList();
            return found.Zip(first, (f, c) =>
            {
                var match = known.FirstOrDefault(k => Covers.Simple(f.Title).Contains(Covers.Simple(k)) || Covers.Simple(c.Artist) == Covers.Simple(k));
                if (match == null) return c;
                var owner = Covers.Simple(Covers.CleanArtist(f.Channel));
                var own = f.Channel.EndsWith(" - Topic") || owner.Contains(Covers.Simple(match)) || Covers.Simple(match).Contains(owner) && owner.Length >= 3
                          || LabelUpload(f.Title);
                return (match, !own);
            }).ToList();
        }

        // A reupload of a song that the artist uploaded too is left out; reuploads of anything else stay.
        private static List<SearchResult> WithoutReuploads(List<SearchResult> results)
        {
            var official = results.Where(r => !r.Reupload).Select(r => (Artist: Covers.Simple(r.Artist), Song: Song(r))).ToList();
            // "Serpents Of The Light 2016" or "... Live" by a fan still counts as a copy of "Serpents of the Light".
            return results.Where(r => !r.Reupload || !official.Any(o =>
                o.Artist == Covers.Simple(r.Artist) && o.Song.Length >= 3 && Song(r).StartsWith(o.Song))).ToList();

            // The song name alone: title without the artist and without "(Official Video)"-style extras.
            static string Song(SearchResult r)
            {
                var song = Covers.Simple(Covers.Clean(r.Title));
                var artist = Covers.Simple(r.Artist);
                var at = artist.Length >= 3 ? song.IndexOf(artist, StringComparison.Ordinal) : -1;
                return at >= 0 ? song.Remove(at, artist.Length) : song;
            }
        }

        [System.Diagnostics.Conditional("DEBUG")]
        public static void SelfCheck()
        {
            System.Diagnostics.Debug.Assert(Creator("Deicide - Serpents of the Light", "DeathMetalByDawn") == ("Deicide", true));
            System.Diagnostics.Debug.Assert(Creator("Blame It on God", "deicide - Topic") == ("deicide", false));
            System.Diagnostics.Debug.Assert(Creator("Daft Punk - Get Lucky (Official Video)", "DaftPunkVEVO") == ("Daft Punk", false));
            System.Diagnostics.Debug.Assert(Creator("Some live show", "Queen Official") == ("Queen", false));
            SearchResult R(string title, string channel)
            {
                var (artist, re) = Creator(title, channel);
                return new SearchResult { Title = title, Channel = channel, Artist = artist, Reupload = re };
            }
            var kept = WithoutReuploads(new()
            {
                R("Deicide - Dead by Dawn (Official)", "Deicide"),
                R("Deicide - Dead by Dawn", "MetalFan99"),     // reupload of an official song: out
                R("Deicide - Rare Demo 1987", "MetalFan99"),   // nobody else has it: stays
            });
            System.Diagnostics.Debug.Assert(kept.Count == 2 && kept.All(r => r.Channel == "Deicide" || r.Title.Contains("Rare")));
            var c = Creators(new()
            {
                ("Serpents of the Light", "deicide - Topic"),
                ("Deicide - Scars Of The Crucifix", "DeicideVEVO"),
                ("DEICIDE Serpents Of The Light (Full Album)", "Death Metal Backup"),
                ("SERPENTS OF THE LIGHT - DEICIDE - DRUM COVER", "Mauricio Weimar - EXTREME DRUMS"),
                ("Bohemian Rhapsody", "Queen Official"),
                ("DEICIDE LIVE NOTTINGHAM", "valderamma1"),
            });
            System.Diagnostics.Debug.Assert(c[5] == ("Deicide", true));
            System.Diagnostics.Debug.Assert(Creator("Deicide - Homage for Satan (Official Video)", "Earache Records") == ("Deicide", false));
            var noDash = WithoutReuploads(new()
            {
                new() { Title = "Serpents of the Light", Channel = "deicide - Topic", Artist = "Deicide" },
                new() { Title = "Deicide Serpents of the light. HD (audio)", Channel = "Fan", Artist = "Deicide", Reupload = true },
                new() { Title = "Deicide - Serpents Of The Light 2016", Channel = "Fan2", Artist = "Deicide", Reupload = true },
                new() { Title = "Deicide - Rare Demo", Channel = "Fan3", Artist = "Deicide", Reupload = true },
            });
            System.Diagnostics.Debug.Assert(noDash.Count == 2 && noDash[1].Title.Contains("Rare"));
            System.Diagnostics.Debug.Assert(Creators(new() { ("Blame It on God", "deicide - Topic") })[0] == ("Deicide", false));
            System.Diagnostics.Debug.Assert(c[0] == ("Deicide", false) && c[1] == ("Deicide", false));
            System.Diagnostics.Debug.Assert(c[2] == ("Deicide", true) && c[3] == ("Deicide", true));
            System.Diagnostics.Debug.Assert(c[4] == ("Queen", false));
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

        /// <summary>True when the song is downloaded and the app's own player can start it with no wait.</summary>
        public static bool IsReady(SearchResult r)
        {
            lock (Fetching)
                if (Fetching.TryGetValue(r.Id, out var t)) return t.IsCompletedSuccessfully;
            return FindCached(r.Id) != null;
        }

        private static async Task<string> FetchAsync(SearchResult r)
        {
            var cached = FindCached(r.Id);
            if (cached != null) return cached;

            // ffmpeg must fix YouTube's file: Windows' player sees the raw one as already finished (tested).
            await EnsureFfmpegAsync();
            Directory.CreateDirectory(CacheDir);
            // Measured: link 0.2-0.4 s + file 3-4 s this way, against 13-27 s through yt-dlp, which stays the fallback.
            var (link, _) = await PlayerLinkAsync(r.Id);
            if (link != null)
            {
                try { return await DownloadAsync(link, r.Id); }
                catch { } // yt-dlp below gets its own chance
            }
            var (ok, _, error) = await RunAsync(r.Url, "--no-playlist", "--no-warnings",
                "-f", "bestaudio[ext=m4a]/bestaudio",
                "--ffmpeg-location", ToolsUpdater.FfmpegPath,
                "-o", Path.Combine(CacheDir, "%(id)s.%(ext)s"));
            return (ok ? FindCached(r.Id) : null) ?? throw new Exception(error);
        }

        // YouTube's player API hands back a direct audio link in a few tenths of a second, so a song is ready long
        // before yt-dlp would have started. visionOS is the client yt-dlp itself uses without a JS engine: it needs no
        // JS player and no anti-bot token. The phone app does the same (UniPlayer-Android/src/online.ts).
        // shortcut: YouTube retires clients every few months; when "(API: ...)" shows up next to songs again, copy
        // the current visionos entry from INNERTUBE_CLIENTS in yt-dlp's yt_dlp/extractor/youtube/_base.py.
        internal const string PlayerUa =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
        // YouTube's anonymous visitor id, kept from search: without it the player API answers "sign in, you may be a bot".
        private static string _visitorData = "";
        private static readonly System.Net.Http.HttpClient Downloads = new() { Timeout = TimeSpan.FromMinutes(5) };

        /// <summary>The direct audio link, or null and why YouTube wouldn't give one.</summary>
        internal static async Task<(string? Link, string Why)> PlayerLinkAsync(string id)
        {
            try
            {
                var client = new Dictionary<string, string>
                {
                    ["clientName"] = "VISIONOS", ["clientVersion"] = "1.02", ["deviceMake"] = "Apple",
                    ["deviceModel"] = "RealityDevice17,1", ["osName"] = "visionOS", ["osVersion"] = "26.5.23O471", ["hl"] = "en"
                };
                if (_visitorData != "") client["visitorData"] = _visitorData;
                var body = JsonSerializer.Serialize(new { videoId = id, context = new { client }, contentCheckOk = true, racyCheckOk = true });
                using var ask = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Post,
                    "https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                {
                    Content = new System.Net.Http.StringContent(body, System.Text.Encoding.UTF8, "application/json")
                };
                ask.Headers.TryAddWithoutValidation("User-Agent", PlayerUa);
                ask.Headers.Add("X-YouTube-Client-Name", "101");
                ask.Headers.Add("X-YouTube-Client-Version", "1.02");
                if (_visitorData != "") ask.Headers.Add("X-Goog-Visitor-Id", _visitorData);
                using var answer = await Http.SendAsync(ask);
                if (!answer.IsSuccessStatusCode) return (null, $"HTTP {(int)answer.StatusCode}");
                using var doc = JsonDocument.Parse(await answer.Content.ReadAsStreamAsync());
                var root = doc.RootElement;
                if (!root.TryGetProperty("playabilityStatus", out var playable) || Str(playable, "status") != "OK")
                    return (null, $"{(playable.ValueKind == JsonValueKind.Object ? Str(playable, "status") + " " + Str(playable, "reason") : "no status")}".Trim());
                // m4a only: the fixup below and Windows' player both handle it.
                var link = root.TryGetProperty("streamingData", out var data) && data.TryGetProperty("adaptiveFormats", out var formats)
                    ? formats.EnumerateArray()
                        .Where(f => Str(f, "url") != null && (Str(f, "mimeType") ?? "").StartsWith("audio/mp4"))
                        .OrderByDescending(f => f.TryGetProperty("bitrate", out var b) && b.ValueKind == JsonValueKind.Number ? b.GetInt64() : 0)
                        .Select(f => Str(f, "url"))
                        .FirstOrDefault()
                    : null;
                return link != null ? (link, "") : (null, "no plain audio link");
            }
            catch (Exception ex)
            {
                return (null, ex.Message.Split('\n')[0]);
            }
        }

        /// <summary>Downloads the audio from the link and has ffmpeg rewrite it the way yt-dlp's fixup does.</summary>
        private static async Task<string> DownloadAsync(string link, string id)
        {
            var raw = Path.Combine(CacheDir, id + ".raw.part"); // ".part": FindCached skips it until it is done
            var done = Path.Combine(CacheDir, id + ".m4a");
            try
            {
                // YouTube holds one long request to about playback speed (measured: ~35 KB/s); pieces of at most
                // 10 MB asked for with the link's own "range" parameter come at full speed, as yt-dlp does (a Range
                // header got 403). The link's "clen" is the file size; most songs fit in one piece.
                const long Piece = 10 << 20;
                var size = System.Text.RegularExpressions.Regex.Match(link, @"[?&]clen=(\d+)");
                var total = size.Success ? long.Parse(size.Groups[1].Value) : -1;
                await using (var file = File.Create(raw))
                {
                    do
                    {
                        var from = file.Length;
                        var url = total < 0 ? link : $"{link}&range={from}-{Math.Min(from + Piece, total) - 1}";
                        using var ask = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Get, url);
                        ask.Headers.TryAddWithoutValidation("User-Agent", PlayerUa);
                        using var answer = await Downloads.SendAsync(ask, System.Net.Http.HttpCompletionOption.ResponseHeadersRead);
                        answer.EnsureSuccessStatusCode();
                        await answer.Content.CopyToAsync(file);
                        if (file.Length == from) throw new IOException("YouTube sent no data");
                    } while (file.Length < total);
                }
                var (ok, _, error) = await RunOnceAsync(ToolsUpdater.FfmpegPath,
                    new[] { "-y", "-loglevel", "error", "-i", raw, "-map", "0", "-dn", "-c", "copy", "-f", "mp4", done + ".part" });
                if (!ok) throw new Exception(error);
                File.Move(done + ".part", done, overwrite: true);
                return done;
            }
            finally
            {
                File.Delete(raw);
                File.Delete(done + ".part");
            }
        }

        /// <summary>Saves the song as an MP3 with its title and artist into the folder.</summary>
        public static async Task SaveAsync(SearchResult r, string folder)
        {
            await EnsureFfmpegAsync();
            Directory.CreateDirectory(folder);
            var (ok, _, error) = await RunAsync(r.Url, "--no-playlist", "--no-warnings",
                "-x", "--audio-format", "mp3", "--audio-quality", "0", "--embed-metadata", "--embed-thumbnail",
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

            var first = await RunOnceAsync(ToolsUpdater.YtDlpPath, args);
            if (first.Ok) return first;

            var update = await ToolsUpdater.UpdateYtDlpAsync(nightly: AppSettings.LoadUseNightly());
            return update.Changed ? await RunOnceAsync(ToolsUpdater.YtDlpPath, args) : first;
        }

        private static async Task<(bool Ok, string Output, string Error)> RunOnceAsync(string exe, string[] args)
        {
            var psi = new ProcessStartInfo
            {
                FileName = exe,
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
                var all = (await error).Trim();
                var err = string.Join("\n", all.Split('\n').Where(l => l.Contains("ERROR"))).Trim(); // yt-dlp's errors
                return (p.ExitCode == 0, await output,
                    err.Length > 0 ? err : all.Length > 0 ? all.Split('\n')[0] : $"{Path.GetFileName(exe)} exited with code {p.ExitCode}.");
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
