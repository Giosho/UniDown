using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net.Http;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Media.Imaging;

namespace UniPlayer
{
    /// <summary>local:WebImage.Url="https://..." on an Image: Avalonia only shows pictures it already has, so fetch it.</summary>
    public static class WebImage
    {
        public static readonly AttachedProperty<string?> UrlProperty =
            AvaloniaProperty.RegisterAttached<Image, string?>("Url", typeof(WebImage));

        public static string? GetUrl(Image image) => image.GetValue(UrlProperty);
        public static void SetUrl(Image image, string? url) => image.SetValue(UrlProperty, url);

        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };
        // shortcut: kept for the whole run (a search is ~20 small pictures), fine until people search for hours.
        private static readonly ConcurrentDictionary<string, Task<Bitmap?>> Loaded = new();

        static WebImage() => UrlProperty.Changed.AddClassHandler<Image>(async (image, _) =>
        {
            var url = GetUrl(image);
            image.Source = null;
            if (string.IsNullOrEmpty(url)) return;
            var picture = await Loaded.GetOrAdd(url, LoadAsync);
            if (GetUrl(image) == url) image.Source = picture; // the row may show another song by now
        });

        private static async Task<Bitmap?> LoadAsync(string url)
        {
            try
            {
                var bytes = await Http.GetByteArrayAsync(url);
                return Bitmap.DecodeToWidth(new MemoryStream(bytes), 160);
            }
            catch { return null; } // no picture is fine
        }
    }
}
