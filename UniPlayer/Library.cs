using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Windows.Storage;

namespace UniPlayer
{
    public record Song(string Path, string Title, string Artist, TimeSpan Duration)
    {
        public string Length => Duration.TotalHours >= 1 ? Duration.ToString(@"h\:mm\:ss") : Duration.ToString(@"m\:ss");
    }

    public record Playlist(string Name, List<Song> Songs)
    {
        public string Count => Songs.Count == 1 ? "1 song" : $"{Songs.Count} songs";
    }

    // The library is just the music folder: every subfolder (like a playlist UniDown saved) becomes a playlist.
    public static class Library
    {
        private static readonly HashSet<string> AudioExtensions =
            new(StringComparer.OrdinalIgnoreCase) { ".mp3", ".m4a", ".wav", ".flac", ".aac", ".wma" };

        public static async Task<List<Playlist>> ScanAsync(string folder)
        {
            if (!Directory.Exists(folder)) return new();

            var paths = Directory.EnumerateFiles(folder, "*", new EnumerationOptions
                {
                    RecurseSubdirectories = true,
                    IgnoreInaccessible = true
                })
                .Where(p => AudioExtensions.Contains(Path.GetExtension(p)))
                .OrderBy(p => p, StringComparer.OrdinalIgnoreCase)
                .ToList();

            // Read tags a few files at a time; Windows' tag reader is slow one by one.
            var songs = new Song[paths.Count];
            for (int i = 0; i < paths.Count; i += 16)
            {
                var batch = Enumerable.Range(i, Math.Min(16, paths.Count - i));
                await Task.WhenAll(batch.Select(async j => songs[j] = await ReadSongAsync(paths[j])));
            }

            var playlists = new List<Playlist> { new("All songs", songs.ToList()) };
            playlists.AddRange(songs
                .Where(s => !string.Equals(Path.GetDirectoryName(s.Path), folder.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                .GroupBy(s => Path.GetRelativePath(folder, s.Path).Split(Path.DirectorySeparatorChar)[0],
                         StringComparer.OrdinalIgnoreCase)
                .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase)
                .Select(g => new Playlist(g.Key, g.ToList())));
            return playlists;
        }

        private static async Task<Song> ReadSongAsync(string path)
        {
            var fallback = Path.GetFileNameWithoutExtension(path);
            try
            {
                var file = await StorageFile.GetFileFromPathAsync(path);
                var props = await file.Properties.GetMusicPropertiesAsync();
                return new Song(path,
                    string.IsNullOrWhiteSpace(props.Title) ? fallback : props.Title,
                    props.Artist ?? "",
                    props.Duration);
            }
            catch
            {
                return new Song(path, fallback, "", TimeSpan.Zero);
            }
        }
    }
}
