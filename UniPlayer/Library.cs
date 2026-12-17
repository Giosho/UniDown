using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
#if WINDOWS
using Windows.Storage;
using Brush = System.Windows.Media.Brush;
using Picture = System.Windows.Media.ImageSource;
#else
using Brush = Avalonia.Media.IBrush;
using Picture = Avalonia.Media.Imaging.Bitmap;
#endif
// Shared with UniPlayer-Linux: WINDOWS is the WPF app; the rest is Avalonia.

namespace UniPlayer
{
    public record Song(string Path, string Title, string Artist, TimeSpan Duration)
    {
        public string Length => Duration.TotalHours >= 1 ? Duration.ToString(@"h\:mm\:ss") : Duration.ToString(@"m\:ss");
    }

    /// <summary>A folder in the music folder, or (Mine) a playlist you made in UniPlayer.</summary>
    public record Playlist(string Name, List<Song> Songs, bool Mine = false)
    {
        public string Count => Songs.Count == 1 ? "1 song" : $"{Songs.Count} songs";
        public string Section => Mine ? "YOUR PLAYLISTS" : "LIBRARY";
        public string Icon => Mine ? "\uE8FD" : "\uE8B7"; // bulleted list / folder
        public string Initial => Name.Length > 0 ? Name[..1].ToUpperInvariant() : "?";
        public Brush Tint => MyPlaylists.TintOf(Name);
        public Picture? Cover => Mine ? MyPlaylists.LoadCover(Name) : null;

        /// <summary>"12 songs · 48 min" for the header above the songs.</summary>
        public string Summary
        {
            get
            {
                var total = TimeSpan.FromTicks(Songs.Sum(s => s.Duration.Ticks));
                var time = total.TotalHours >= 1 ? $"{(int)total.TotalHours} h {total.Minutes} min" : $"{Math.Max(1, (int)Math.Round(total.TotalMinutes))} min";
                return Songs.Count == 0 ? "No songs yet" : $"{Count} · {time}";
            }
        }
    }

    /// <summary>Playlists you make: one .m3u8 file each (a list of song paths, which other players read too).
    /// Songs stay where they are; a playlist only points at them.</summary>
    public static class MyPlaylists
    {
        public static readonly string Dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "UniPlayer", "Playlists");

        private static string FileOf(string name) => Path.Combine(Dir, name + ".m3u8");

        public static List<(string Name, List<string> Paths)> Load() =>
            Directory.Exists(Dir)
                ? Directory.EnumerateFiles(Dir, "*.m3u8")
                    .OrderBy(f => f, StringComparer.OrdinalIgnoreCase)
                    .Select(f => (Path.GetFileNameWithoutExtension(f),
                                  File.ReadAllLines(f).Where(l => l.Length > 0 && !l.StartsWith('#')).ToList()))
                    .ToList()
                : new();

        /// <summary>Why the name can't be used, or null if it can.</summary>
        public static string? Problem(string name) =>
            name.Length == 0 ? "Type a name."
            : name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ? "A name can't contain \\ / : * ? \" < > |"
            : File.Exists(FileOf(name)) ? $"You already have a playlist called \"{name}\"."
            : null;

        public static void Create(string name)
        {
            Directory.CreateDirectory(Dir);
            File.WriteAllText(FileOf(name), "#EXTM3U\n");
        }

        public static void Add(string name, string path)
        {
            if (!File.Exists(FileOf(name))) Create(name);
            if (!File.ReadAllLines(FileOf(name)).Contains(path, StringComparer.OrdinalIgnoreCase))
                File.AppendAllText(FileOf(name), path + "\n");
        }

        public static void Remove(string name, string path) =>
            File.WriteAllLines(FileOf(name), File.ReadAllLines(FileOf(name))
                .Where(l => !string.Equals(l, path, StringComparison.OrdinalIgnoreCase)));

        public static void Delete(string name)
        {
            File.Delete(FileOf(name));
            File.Delete(CoverOf(name));
        }

        public static void Rename(string name, string newName)
        {
            File.Move(FileOf(name), FileOf(newName));
            if (File.Exists(CoverOf(name))) File.Move(CoverOf(name), CoverOf(newName), overwrite: true);
        }

        // ---- Picture ----
        public static string CoverOf(string name) => Path.Combine(Dir, name + ".cover");

        /// <summary>Copies the picture next to the playlist (any format WPF reads), or removes it when null.</summary>
        public static void SetCover(string name, string? picture)
        {
            Directory.CreateDirectory(Dir);
            if (picture == null) File.Delete(CoverOf(name));
            else File.Copy(picture, CoverOf(name), overwrite: true);
        }

        /// <summary>Loads without locking the file, so it can be replaced later.</summary>
        public static Picture? LoadCover(string name, string? file = null)
        {
            file ??= CoverOf(name);
            if (!File.Exists(file)) return null;
            try
            {
#if WINDOWS
                var img = new System.Windows.Media.Imaging.BitmapImage();
                img.BeginInit();
                img.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
                img.CreateOptions = System.Windows.Media.Imaging.BitmapCreateOptions.IgnoreImageCache;
                img.DecodePixelWidth = 300;
                img.UriSource = new Uri(file);
                img.EndInit();
                img.Freeze();
                return img;
#else
                using var stream = File.OpenRead(file);
                return Avalonia.Media.Imaging.Bitmap.DecodeToWidth(stream, 300);
#endif
            }
            catch { return null; } // not a picture after all: show the letter tile
        }

        // A gradient picked from the name, so each playlist without a picture still looks its own.
        private static readonly (string, string)[] Tints =
        {
            ("#7C5CFF", "#C45CFF"), ("#FF5C8A", "#FF9A5C"), ("#2FB8FF", "#5C7CFF"),
            ("#3DD68C", "#2FB8C8"), ("#FFB02E", "#FF5C5C"), ("#5C5CFF", "#2F2F8F"),
        };

        public static Brush TintOf(string name)
        {
            var (a, b) = Tints[(int)((uint)StableHash(name) % Tints.Length)];
#if !WINDOWS
            return new Avalonia.Media.LinearGradientBrush
            {
                StartPoint = new Avalonia.RelativePoint(0, 0, Avalonia.RelativeUnit.Relative),
                EndPoint = new Avalonia.RelativePoint(1, 1, Avalonia.RelativeUnit.Relative),
                GradientStops = { new(Avalonia.Media.Color.Parse(a), 0), new(Avalonia.Media.Color.Parse(b), 1) },
            };
#else
            var brush = new System.Windows.Media.LinearGradientBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(a),
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(b), 45);
            brush.Freeze();
            return brush;
#endif
        }

        // string.GetHashCode changes every run; the colour shouldn't.
        private static int StableHash(string s) => s.ToLowerInvariant().Aggregate(17, (h, c) => unchecked(h * 31 + c));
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
                .Where(s => !string.Equals(Path.GetDirectoryName(s.Path), folder.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
                .GroupBy(s => Path.GetRelativePath(folder, s.Path).Split(Path.DirectorySeparatorChar)[0],
                         StringComparer.OrdinalIgnoreCase)
                .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase)
                .Select(g => new Playlist(g.Key, g.ToList())));

            // Your own playlists last; a song that was deleted or moved just drops out.
            var byPath = songs.GroupBy(s => s.Path, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
            playlists.AddRange(MyPlaylists.Load().Select(p =>
                new Playlist(p.Name, p.Paths.Where(byPath.ContainsKey).Select(x => byPath[x]).ToList(), Mine: true)));
            return playlists;
        }

        private static async Task<Song> ReadSongAsync(string path)
        {
            var fallback = Path.GetFileNameWithoutExtension(path);
            try
            {
#if WINDOWS
                var file = await StorageFile.GetFileFromPathAsync(path);
                var props = await file.Properties.GetMusicPropertiesAsync();
                return new Song(path,
                    string.IsNullOrWhiteSpace(props.Title) ? fallback : props.Title,
                    props.Artist ?? "",
                    props.Duration);
#else
                using var tags = await Task.Run(() => TagLib.File.Create(path));
                return new Song(path,
                    string.IsNullOrWhiteSpace(tags.Tag.Title) ? fallback : tags.Tag.Title,
                    tags.Tag.FirstPerformer ?? "",
                    tags.Properties.Duration);
#endif
            }
            catch
            {
                return new Song(path, fallback, "", TimeSpan.Zero);
            }
        }
    }
}
