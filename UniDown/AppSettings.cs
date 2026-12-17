using System;
using System.IO;

namespace UniDown
{
    public static class AppSettings
    {
        private static readonly string ConfigDir =
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData, Environment.SpecialFolderOption.Create),
                "UniDown");

        private static readonly string ConfigFile =
            Path.Combine(ConfigDir, "settings.txt");

        public static void SaveFolder(string path)
        {
            Directory.CreateDirectory(ConfigDir);
            File.WriteAllText(ConfigFile, path);
        }

        public static string LoadFolder()
        {
            if (File.Exists(ConfigFile))
                return File.ReadAllText(ConfigFile);

            return Environment.GetFolderPath(
                Environment.SpecialFolder.Desktop);
        }

        // The auto-fixer remembers what worked so the next download starts there.
        private static string StateFile(string name) => Path.Combine(ConfigDir, name);

        public static bool LoadUseNightly() => ReadState("channel.txt") == "nightly";
        public static void SaveUseNightly(bool nightly) => WriteState("channel.txt", nightly ? "nightly" : "stable");

        public static int LoadFixProfile() =>
            int.TryParse(ReadState("fixprofile.txt"), out var n) && n >= 0 ? n : 0;
        public static void SaveFixProfile(int index) => WriteState("fixprofile.txt", index.ToString());

        private static string? ReadState(string name)
        {
            try { var f = StateFile(name); return File.Exists(f) ? File.ReadAllText(f).Trim() : null; }
            catch { return null; }
        }

        private static void WriteState(string name, string value)
        {
            try { Directory.CreateDirectory(ConfigDir); File.WriteAllText(StateFile(name), value); }
            catch { }
        }
    }
}
