using System;
using System.IO;
using System.Text.Json;

namespace UniPlayer
{
    public class Settings
    {
        public string Folder { get; set; } = "";
        public double Volume { get; set; } = 0.8;
        public string LastSong { get; set; } = "";
        public bool Shuffle { get; set; }
        public RepeatMode Repeat { get; set; }
        public double[]? Window { get; set; } // left, top, width, height when last closed
        public bool Maximized { get; set; }

        private static readonly string Dir =
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "UniPlayer");
        private static string FilePath => Path.Combine(Dir, "settings.json");

        public static Settings Load()
        {
            Settings s;
            try { s = JsonSerializer.Deserialize<Settings>(File.ReadAllText(FilePath)) ?? new(); }
            catch { s = new(); }

            if (string.IsNullOrWhiteSpace(s.Folder)) s.Folder = DefaultFolder();
            return s;
        }

        public void Save()
        {
            try
            {
                Directory.CreateDirectory(Dir);
                File.WriteAllText(FilePath, JsonSerializer.Serialize(this));
            }
            catch { }
        }

        // Start where UniDown saves downloads, so new playlists show up without setup.
        private static string DefaultFolder()
        {
            try
            {
                var uniDown = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "UniDown", "settings.txt");
                if (File.Exists(uniDown))
                {
                    var folder = File.ReadAllText(uniDown).Trim();
                    if (Directory.Exists(folder)) return folder;
                }
            }
            catch { }
            return Environment.GetFolderPath(Environment.SpecialFolder.MyMusic);
        }
    }
}
