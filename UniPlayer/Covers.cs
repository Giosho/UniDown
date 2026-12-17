using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace UniPlayer
{
    /// <summary>Finds album covers online for songs that have none inside the file, and keeps them on disk.</summary>
    public static class Covers
    {
        private static readonly string Dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UniPlayer", "Covers");
        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(6) };

        /// <summary>The path of the cover image, or null if none was found.</summary>
        public static async Task<string?> FindAsync(string title, string artist)
        {
            var key = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(title + "|" + artist)));
            var file = Path.Combine(Dir, key + ".jpg");
            var none = Path.Combine(Dir, key + ".none"); // remembered misses, so they are not looked up again
            if (File.Exists(file)) return file;
            if (File.Exists(none)) return null;

            var name = Clean(title);
            if (Simple(name).Length < 3) return null;
            try
            {
                // Apple's free iTunes search needs no account or key.
                var term = Uri.EscapeDataString($"{CleanArtist(artist)} {name}".Trim());
                using var doc = JsonDocument.Parse(await Http.GetStringAsync(
                    $"https://itunes.apple.com/search?media=music&entity=song&limit=5&term={term}"));
                var hit = doc.RootElement.GetProperty("results").EnumerateArray()
                    .FirstOrDefault(r => r.TryGetProperty("trackName", out var t) && r.TryGetProperty("artistName", out var a)
                                         && Matches(t.GetString() ?? "", a.GetString() ?? "", title, artist));
                Directory.CreateDirectory(Dir);
                if (hit.ValueKind == JsonValueKind.Undefined || !hit.TryGetProperty("artworkUrl100", out var art))
                {
                    File.WriteAllText(none, "");
                    return null;
                }
                var bytes = await Http.GetByteArrayAsync(art.GetString()!.Replace("100x100", "600x600"));
                await File.WriteAllBytesAsync(file, bytes);
                return file;
            }
            catch
            {
                return null; // offline: try again next time
            }
        }

        // "Artist - Song (Official Video) [HD]" -> "Artist - Song"
        internal static string Clean(string title) =>
            Regex.Replace(Regex.Replace(title, @"\(.*?\)|\[.*?\]", ""), @"\b(official|music|lyric|lyrics|video|audio|hd|4k)\b", "",
                RegexOptions.IgnoreCase).Trim(' ', '-', '|');

        /// <summary>"DeicideVEVO" or "Deicide - Topic" (YouTube channel names) to "Deicide".</summary>
        public static string CleanArtist(string artist) =>
            Regex.Replace(artist, @"VEVO$| - Topic$|Official$", "", RegexOptions.IgnoreCase).Trim();

        internal static string Simple(string s) => new(s.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

        // Both the song name and the artist must appear in what we know, so "song1" never gets a random album's cover.
        private static bool Matches(string foundTitle, string foundArtist, string title, string artist)
        {
            var known = Simple(title + artist);
            var t = Simple(Clean(foundTitle));
            var a = Simple(foundArtist);
            return t.Length >= 3 && a.Length >= 2 && known.Contains(t) && known.Contains(a);
        }

        [Conditional("DEBUG")]
        public static void SelfCheck()
        {
            Debug.Assert(Clean("Daft Punk - Get Lucky (Official Video) [HD]") == "Daft Punk - Get Lucky");
            Debug.Assert(Matches("Get Lucky (feat. Pharrell Williams)", "Daft Punk", "Daft Punk - Get Lucky (Official Audio)", "DaftPunkVEVO"));
            Debug.Assert(Matches("Bohemian Rhapsody", "Queen", "Bohemian Rhapsody", "Queen"));
            Debug.Assert(!Matches("Song", "Some Band", "song1", ""));
            Debug.Assert(!Matches("Yesterday", "The Beatles", "song1", ""));
            Debug.Assert(CleanArtist("DaftPunkVEVO") == "DaftPunk" && CleanArtist("Queen - Topic") == "Queen");
        }
    }
}
