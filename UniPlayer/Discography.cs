using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;

namespace UniPlayer
{
    public record Album(long Id, string Name, string Year, string Cover);

    public class AlbumTrack : INotifyPropertyChanged
    {
        public int Number { get; init; }
        public string Title { get; init; } = "";
        public string Artist { get; init; } = "";
        public TimeSpan Duration { get; init; }
        public string Length => new Song("", "", "", Duration).Length;
        /// <summary>The YouTube video found for this track, once looked up.</summary>
        public SearchResult? Result { get; set; }
        /// <summary>The running or finished YouTube lookup, so a click and the look-ahead share one search.</summary>
        public Task<SearchResult>? Lookup { get; set; }

        private string _status = "";
        public string Status
        {
            get => _status;
            set { _status = value; PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Status))); }
        }

        public event PropertyChangedEventHandler? PropertyChanged;
    }

    /// <summary>An artist's albums and their songs, from Apple's free iTunes catalog (official releases).</summary>
    public static class Discography
    {
        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
        private const string Api = "https://itunes.apple.com";

        /// <summary>The artist's name as the catalog spells it, and their albums, newest first.</summary>
        public static async Task<(string Artist, List<Album> Albums)> AlbumsAsync(string name)
        {
            using var found = JsonDocument.Parse(await Http.GetStringAsync(
                $"{Api}/search?media=music&entity=musicArtist&limit=5&term={Uri.EscapeDataString(name)}"));
            var artists = found.RootElement.GetProperty("results").EnumerateArray().ToList();
            if (artists.Count == 0) throw new Exception($"No artist called \"{name}\" was found.");
            // Prefer the exact name: "Deicide" over a band whose name only contains it.
            var artist = artists.FirstOrDefault(a => Simple(a.GetProperty("artistName").GetString()) == Simple(name));
            if (artist.ValueKind == JsonValueKind.Undefined) artist = artists[0];

            var json = await Http.GetStringAsync($"{Api}/lookup?entity=album&limit=200&id={artist.GetProperty("artistId").GetInt64()}");
            return (artist.GetProperty("artistName").GetString() ?? name, ParseAlbums(json));
        }

        public static async Task<List<AlbumTrack>> TracksAsync(long albumId) =>
            ParseTracks(await Http.GetStringAsync($"{Api}/lookup?entity=song&limit=200&id={albumId}"));

        /// <summary>The video as long as the song (within 15 s), so a title song does not pick the full album video.</summary>
        public static SearchResult? PickVideo(List<SearchResult> found, TimeSpan length)
        {
            found = found.OrderBy(r => r.Reupload).ToList(); // the artist's own upload first
            return found.FirstOrDefault(r => length > TimeSpan.Zero && Math.Abs((r.Duration - length).TotalSeconds) <= 15)
            ?? found.FirstOrDefault(r => r.Duration < length * 2 || length == TimeSpan.Zero)
            ?? found.FirstOrDefault();
        }

        public static List<Album> ParseAlbums(string json)
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.GetProperty("results").EnumerateArray()
                .Where(r => Str(r, "wrapperType") == "collection")
                .Select(r => new Album(
                    r.GetProperty("collectionId").GetInt64(),
                    Str(r, "collectionName"),
                    Str(r, "releaseDate").Length >= 4 ? Str(r, "releaseDate")[..4] : "",
                    Str(r, "artworkUrl100").Replace("100x100", "300x300")))
                .GroupBy(a => Simple(a.Name)) // the explicit and clean editions are the same album
                .Select(g => g.First())
                .OrderByDescending(a => a.Year)
                .ToList();
        }

        public static List<AlbumTrack> ParseTracks(string json)
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.GetProperty("results").EnumerateArray()
                .Where(r => Str(r, "wrapperType") == "track")
                .OrderBy(r => Num(r, "discNumber")).ThenBy(r => Num(r, "trackNumber"))
                .Select(r => new AlbumTrack
                {
                    Number = (int)Num(r, "trackNumber"),
                    Title = Str(r, "trackName"),
                    Artist = Str(r, "artistName"),
                    Duration = TimeSpan.FromMilliseconds(Num(r, "trackTimeMillis")),
                })
                .ToList();
        }

        private static string Str(JsonElement e, string name) =>
            e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

        private static double Num(JsonElement e, string name) =>
            e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;

        private static string Simple(string? s) => new((s ?? "").ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

        [Conditional("DEBUG")]
        public static void SelfCheck()
        {
            var albums = ParseAlbums("""
                {"results":[{"wrapperType":"artist","artistName":"X"},
                 {"wrapperType":"collection","collectionId":1,"collectionName":"Old","releaseDate":"1990-01-01T00:00:00Z","artworkUrl100":"a/100x100bb.jpg"},
                 {"wrapperType":"collection","collectionId":2,"collectionName":"New","releaseDate":"2008-01-01T00:00:00Z","artworkUrl100":"b/100x100bb.jpg"},
                 {"wrapperType":"collection","collectionId":3,"collectionName":"New","releaseDate":"2008-01-01T00:00:00Z","artworkUrl100":"c/100x100bb.jpg"}]}
                """);
            Debug.Assert(albums.Count == 2 && albums[0].Name == "New" && albums[0].Year == "2008" && albums[1].Cover == "a/300x300bb.jpg");
            var tracks = ParseTracks("""
                {"results":[{"wrapperType":"collection"},
                 {"wrapperType":"track","trackNumber":2,"discNumber":1,"trackName":"B","artistName":"X","trackTimeMillis":61000},
                 {"wrapperType":"track","trackNumber":1,"discNumber":1,"trackName":"A","artistName":"X","trackTimeMillis":1000}]}
                """);
            Debug.Assert(tracks.Count == 2 && tracks[0].Title == "A" && tracks[1].Length == "1:01");
            SearchResult V(string id, int sec) => new() { Id = id, Duration = TimeSpan.FromSeconds(sec) };
            var song = TimeSpan.FromSeconds(184);
            Debug.Assert(PickVideo(new() { V("album", 2100), V("live", 230), V("song", 190) }, song)?.Id == "song");
            Debug.Assert(PickVideo(new() { V("album", 2100), V("live", 230) }, song)?.Id == "live");
            Debug.Assert(PickVideo(new() { V("album", 2100) }, song)?.Id == "album");
        }
    }
}
