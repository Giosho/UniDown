using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace UniDown
{
    /// <summary>
    /// Keeps the external tools (yt-dlp, ffmpeg, aria2c) in the Tools folder
    /// up to date. yt-dlp is always refreshed since it ships small, updates
    /// often, and breaks silently against YouTube when stale. ffmpeg / aria2c
    /// are only fetched if missing, since they're large and change rarely.
    /// </summary>
    public static class ToolsUpdater
    {
        private static readonly HttpClient Http = CreateClient();

        private static HttpClient CreateClient()
        {
            var client = new HttpClient();
            client.DefaultRequestHeaders.UserAgent.ParseAdd("UniDown/1.0 (+https://github.com)");
            client.Timeout = TimeSpan.FromMinutes(5);
            return client;
        }

        public static string ToolsDir =>
            Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Tools");

        // The unpacked yt-dlp build starts ~1-2 s faster per run than the single yt-dlp.exe,
        // which unpacks itself every time. Older installs keep using yt-dlp.exe until the next update.
        private static bool Win => OperatingSystem.IsWindows();
        private static bool Arm64 => RuntimeInformation.OSArchitecture == Architecture.Arm64;

        // yt-dlp's onedir zips hold one launcher named after the zip, e.g. yt-dlp_linux.zip -> yt-dlp_linux.
        private static string YtDlpZip => Win ? "yt-dlp_win.zip" : Arm64 ? "yt-dlp_linux_aarch64.zip" : "yt-dlp_linux.zip";
        private static string YtDlpExeName => Win ? "yt-dlp.exe" : Path.GetFileNameWithoutExtension(YtDlpZip);

        private static string FastYtDlpDir => Path.Combine(ToolsDir, "yt-dlp");
        private static string FastYtDlpPath => Path.Combine(FastYtDlpDir, YtDlpExeName);
        private static string OldYtDlpPath => Path.Combine(ToolsDir, "yt-dlp.exe");
        public static string YtDlpPath =>
            File.Exists(FastYtDlpPath) || !File.Exists(OldYtDlpPath) ? FastYtDlpPath : OldYtDlpPath;

        // On Linux a distro ffmpeg is the norm and gets security updates, so it wins over our own copy.
        public static string FfmpegPath => Win
            ? Path.Combine(ToolsDir, "ffmpeg.exe")
            : FindOnPath("ffmpeg") ?? Path.Combine(ToolsDir, "ffmpeg");
        public static string Aria2cPath => Win
            ? Path.Combine(ToolsDir, "aria2c.exe")
            : FindOnPath("aria2c") ?? Path.Combine(ToolsDir, "aria2c");

        private static string? FindOnPath(string name) =>
            (Environment.GetEnvironmentVariable("PATH") ?? "")
                .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
                .Select(d => Path.Combine(d, name))
                .FirstOrDefault(File.Exists);

        private static string YtDlpDownloadUrl =>
            $"https://github.com/yt-dlp/yt-dlp/releases/latest/download/{YtDlpZip}";

        private const string FfmpegZipUrl =
            "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

        private const string Aria2ReleasesApi =
            "https://api.github.com/repos/aria2/aria2/releases/latest";

        /// <summary>Runs all three updates and returns a short human-readable report.</summary>
        public static async Task<string> UpdateAllAsync(Action<string>? log = null)
        {
            Directory.CreateDirectory(ToolsDir);

            var report = new StringBuilder();
            report.AppendLine((await UpdateYtDlpAsync(log, AppSettings.LoadUseNightly())).Message);
            report.AppendLine(await UpdateFfmpegAsync(log));
            report.AppendLine(await UpdateAria2Async(log));
            return report.ToString().TrimEnd();
        }

        public readonly record struct YtDlpUpdateResult(bool Changed, string Message);

        private static readonly SemaphoreSlim YtDlpLock = new(1, 1);

        private const string YtDlpStableApi =
            "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest";
        private const string YtDlpNightlyApi =
            "https://api.github.com/repos/yt-dlp/yt-dlp-nightly-builds/releases/latest";
        private static string YtDlpNightlyDownloadUrl =>
            $"https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/{YtDlpZip}";

        /// <summary>Returns the installed yt-dlp version (e.g. "2026.10.22"), or null if it can't run.</summary>
        public static async Task<string?> GetInstalledYtDlpVersionAsync()
        {
            if (!File.Exists(YtDlpPath)) return null;
            try
            {
                using var p = Process.Start(new ProcessStartInfo
                {
                    FileName = YtDlpPath,
                    Arguments = "--version",
                    RedirectStandardOutput = true,
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                if (p == null) return null;

                var read = p.StandardOutput.ReadToEndAsync();
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
                await p.WaitForExitAsync(cts.Token);
                var v = (await read).Trim();
                return v.Length == 0 ? null : v;
            }
            catch { return null; }
        }

        /// <summary>
        /// Updates yt-dlp.exe only if a newer build exists on the chosen channel
        /// (or <paramref name="force"/> is set). Safe to call from several places at once.
        /// </summary>
        public static async Task<YtDlpUpdateResult> UpdateYtDlpAsync(
            Action<string>? log = null, bool nightly = false, bool force = false)
        {
            await YtDlpLock.WaitAsync();
            try
            {
                Directory.CreateDirectory(ToolsDir);
                var channel = nightly ? "nightly" : "stable";
                log?.Invoke($"[update] Checking yt-dlp ({channel})...");

                var installed = await GetInstalledYtDlpVersionAsync();
                string? latest = null;
                try { latest = await GetLatestTagAsync(nightly ? YtDlpNightlyApi : YtDlpStableApi); }
                catch (Exception ex) { log?.Invoke($"[update] Could not read latest version: {ex.Message}"); }

                if (!force && installed != null && latest != null && !IsNewer(latest, installed) && File.Exists(FastYtDlpPath))
                {
                    log?.Invoke($"[update] yt-dlp {installed} is already current.");
                    return new(false, $"yt-dlp: up to date ({installed})");
                }

                log?.Invoke($"[update] Downloading yt-dlp {latest ?? "latest"} ({channel})...");
                var bytes = await Http.GetByteArrayAsync(nightly ? YtDlpNightlyDownloadUrl : YtDlpDownloadUrl);

                // Unpack beside the target then swap folders, so a half-written copy never breaks yt-dlp.
                // If a yt-dlp run still holds the old folder, the move throws and the old copy stays in use.
                DeleteDir(FastYtDlpDir + ".new");
                DeleteDir(FastYtDlpDir + ".old");
                using (var zip = new ZipArchive(new MemoryStream(bytes)))
                    zip.ExtractToDirectory(FastYtDlpDir + ".new");
                var newExe = Path.Combine(FastYtDlpDir + ".new", YtDlpExeName);
                if (!File.Exists(newExe))
                    throw new Exception($"{YtDlpExeName} not found inside downloaded archive.");
                if (!OperatingSystem.IsWindows())
                    File.SetUnixFileMode(newExe, File.GetUnixFileMode(newExe) |
                        UnixFileMode.UserExecute | UnixFileMode.GroupExecute | UnixFileMode.OtherExecute);
                if (Directory.Exists(FastYtDlpDir)) Directory.Move(FastYtDlpDir, FastYtDlpDir + ".old");
                Directory.Move(FastYtDlpDir + ".new", FastYtDlpDir);
                DeleteDir(FastYtDlpDir + ".old");
                try { File.Delete(OldYtDlpPath); } catch { } // replaced by the folder; may still be running

                var now = await GetInstalledYtDlpVersionAsync() ?? latest ?? "?";
                log?.Invoke($"[update] yt-dlp is now {now}.");
                return new(installed != now, $"yt-dlp: updated to {now} ({channel})");
            }
            catch (Exception ex)
            {
                log?.Invoke($"[update] yt-dlp update failed: {ex.Message}");
                return new(false, File.Exists(YtDlpPath)
                    ? $"yt-dlp: using existing copy (update failed: {ex.Message})"
                    : $"yt-dlp: MISSING, download failed ({ex.Message})");
            }
            finally
            {
                DeleteDir(FastYtDlpDir + ".new");
                YtDlpLock.Release();
            }
        }

        private static void DeleteDir(string dir)
        {
            try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); } catch { }
        }

        private static async Task<string> GetLatestTagAsync(string api)
        {
            var json = await Http.GetStringAsync(api);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.GetProperty("tag_name").GetString() ?? "";
        }

        /// <summary>Compares yt-dlp date versions like 2026.10.22 or 2026.10.22.123456.</summary>
        private static bool IsNewer(string latest, string installed)
        {
            static int[] Parts(string v) => v.Trim().Split('.')
                .Select(x => int.TryParse(x, out var n) ? n : 0).ToArray();

            var a = Parts(latest);
            var b = Parts(installed);
            for (int i = 0; i < Math.Max(a.Length, b.Length); i++)
            {
                int x = i < a.Length ? a[i] : 0;
                int y = i < b.Length ? b[i] : 0;
                if (x != y) return x > y;
            }
            return false;
        }

        public static async Task<string> UpdateFfmpegAsync(Action<string>? log = null)
        {
            if (!Win) return await UpdateFfmpegLinuxAsync(log);
            try
            {
                if (File.Exists(FfmpegPath))
                {
                    log?.Invoke("[update] ffmpeg.exe already present, skipping.");
                    return "ffmpeg.exe: OK (already installed)";
                }

                Directory.CreateDirectory(ToolsDir);
                log?.Invoke("[update] Downloading ffmpeg (first run only, this is large)...");

                var zipPath = Path.Combine(Path.GetTempPath(), $"ffmpeg_{Guid.NewGuid():N}.zip");
                var bytes = await Http.GetByteArrayAsync(FfmpegZipUrl);
                await File.WriteAllBytesAsync(zipPath, bytes);

                using (var archive = ZipFile.OpenRead(zipPath))
                {
                    var entry = archive.Entries.FirstOrDefault(e =>
                        e.Name.Equals("ffmpeg.exe", StringComparison.OrdinalIgnoreCase) &&
                        e.FullName.Contains("bin", StringComparison.OrdinalIgnoreCase));

                    if (entry == null)
                        throw new Exception("ffmpeg.exe not found inside downloaded archive.");

                    entry.ExtractToFile(FfmpegPath, overwrite: true);
                }

                File.Delete(zipPath);
                log?.Invoke("[update] ffmpeg.exe installed.");
                return "ffmpeg.exe: OK (installed)";
            }
            catch (Exception ex)
            {
                log?.Invoke($"[update] ffmpeg.exe install failed: {ex.Message}");
                return $"ffmpeg.exe: not installed ({ex.Message})";
            }
        }

        // yt-dlp's own static builds; the release ships them as .tar.xz, which only the system tar unpacks.
        private static string FfmpegLinuxUrl =>
            "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-" +
            (Arm64 ? "linuxarm64" : "linux64") + "-gpl.tar.xz";

        private static async Task<string> UpdateFfmpegLinuxAsync(Action<string>? log)
        {
            if (File.Exists(FfmpegPath))
            {
                log?.Invoke($"[update] ffmpeg found at {FfmpegPath}, skipping.");
                return $"ffmpeg: OK ({FfmpegPath})";
            }

            var work = Path.Combine(Path.GetTempPath(), $"ffmpeg_{Guid.NewGuid():N}");
            try
            {
                Directory.CreateDirectory(ToolsDir);
                Directory.CreateDirectory(work);
                log?.Invoke("[update] Downloading ffmpeg (first run only, this is large)...");

                var archive = Path.Combine(work, "ffmpeg.tar.xz");
                await File.WriteAllBytesAsync(archive, await Http.GetByteArrayAsync(FfmpegLinuxUrl));

                using (var tar = Process.Start(new ProcessStartInfo("tar")
                       { ArgumentList = { "-xJf", archive, "-C", work }, UseShellExecute = false }))
                {
                    if (tar == null) throw new Exception("tar could not be started.");
                    await tar.WaitForExitAsync();
                    if (tar.ExitCode != 0) throw new Exception($"tar exited with code {tar.ExitCode}.");
                }

                foreach (var name in new[] { "ffmpeg", "ffprobe" })
                {
                    var found = Directory.GetFiles(work, name, SearchOption.AllDirectories)
                        .FirstOrDefault(f => Path.GetFileName(Path.GetDirectoryName(f)) == "bin")
                        ?? throw new Exception($"{name} not found inside downloaded archive.");
                    File.Move(found, Path.Combine(ToolsDir, name), overwrite: true);
                }

                log?.Invoke("[update] ffmpeg installed.");
                return "ffmpeg: OK (installed)";
            }
            catch (Exception ex)
            {
                log?.Invoke($"[update] ffmpeg install failed: {ex.Message}");
                return $"ffmpeg: not installed ({ex.Message}). Install it with: sudo apt install ffmpeg";
            }
            finally
            {
                DeleteDir(work);
            }
        }

        public static async Task<string> UpdateAria2Async(Action<string>? log = null)
        {
            if (!Win)
            {
                // aria2 publishes no Linux builds, and downloads don't use it (see DownloadService).
                var msg = File.Exists(Aria2cPath) ? $"aria2c: OK ({Aria2cPath})" : "aria2c: not installed (optional, not used)";
                log?.Invoke($"[update] {msg}");
                return msg;
            }
            try
            {
                if (File.Exists(Aria2cPath))
                {
                    log?.Invoke("[update] aria2c.exe already present, skipping.");
                    return "aria2c.exe: OK (already installed)";
                }

                Directory.CreateDirectory(ToolsDir);
                log?.Invoke("[update] Looking up latest aria2 release...");

                var json = await Http.GetStringAsync(Aria2ReleasesApi);
                using var doc = JsonDocument.Parse(json);
                var assets = doc.RootElement.GetProperty("assets");

                string? assetUrl = null;
                foreach (var asset in assets.EnumerateArray())
                {
                    var name = asset.GetProperty("name").GetString() ?? "";
                    if (name.Contains("win-64bit", StringComparison.OrdinalIgnoreCase) &&
                        name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                    {
                        assetUrl = asset.GetProperty("browser_download_url").GetString();
                        break;
                    }
                }

                if (assetUrl == null)
                    throw new Exception("No Windows 64-bit build found in latest aria2 release.");

                log?.Invoke("[update] Downloading aria2c...");
                var zipPath = Path.Combine(Path.GetTempPath(), $"aria2_{Guid.NewGuid():N}.zip");
                var bytes = await Http.GetByteArrayAsync(assetUrl);
                await File.WriteAllBytesAsync(zipPath, bytes);

                using (var archive = ZipFile.OpenRead(zipPath))
                {
                    var entry = archive.Entries.FirstOrDefault(e =>
                        e.Name.Equals("aria2c.exe", StringComparison.OrdinalIgnoreCase));

                    if (entry == null)
                        throw new Exception("aria2c.exe not found inside downloaded archive.");

                    entry.ExtractToFile(Aria2cPath, overwrite: true);
                }

                File.Delete(zipPath);
                log?.Invoke("[update] aria2c.exe installed.");
                return "aria2c.exe: OK (installed)";
            }
            catch (Exception ex)
            {
                log?.Invoke($"[update] aria2c.exe install failed: {ex.Message}");
                return $"aria2c.exe: not installed ({ex.Message})";
            }
        }
    }
}
