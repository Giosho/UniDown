using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using Avalonia.Controls;
using Avalonia.Interactivity;
using UniDown.Installer;

namespace UniDown
{
    // Asks what to do with a playlist link: which songs to get, and whether to put them in their own folder.
    public partial class PlaylistWindow : Window
    {
        public class Entry : INotifyPropertyChanged
        {
            public int Position { get; init; }
            public string Title { get; init; } = "";

            private bool _selected = true;
            public bool Selected
            {
                get => _selected;
                set { _selected = value; PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Selected))); }
            }

            public event PropertyChangedEventHandler? PropertyChanged;
        }

        private readonly List<Entry> _entries = new();

        public bool SingleOnly { get; private set; }
        public bool UseFolder => FolderBox.IsChecked == true;
        public List<int> SelectedPositions => _entries.Where(e => e.Selected).Select(e => e.Position).ToList();

        // For the XAML loader only.
        public PlaylistWindow() => InitializeComponent();

        public PlaylistWindow(DownloadService.PlaylistInfo playlist, bool linkHasSingleVideo) : this()
        {
            _entries = playlist.Entries.Select((t, i) => new Entry { Position = i + 1, Title = t }).ToList();
            foreach (var entry in _entries) entry.PropertyChanged += (_, _) => UpdateCount();
            EntryList.ItemsSource = _entries;

            HeaderText.Text = $"This link is a playlist: {playlist.Title}";
            FolderBox.Content = $"Save them in a new folder called \"{SafeFolderName(playlist.Title)}\"";
            SingleButton.IsVisible = linkHasSingleVideo;
            UpdateCount();
        }

        // Kept Windows-safe (not just '/'-free) so a library copied to a Windows disk or phone still works.
        public static string SafeFolderName(string title)
        {
            const string bad = "<>:\"/\\|?*";
            var name = new string(title.Select(c => bad.Contains(c) || char.IsControl(c) ? '_' : c).ToArray()).Trim().TrimEnd('.');
            return string.IsNullOrWhiteSpace(name) ? "Playlist" : name;
        }

        private void UpdateCount()
        {
            var n = _entries.Count(e => e.Selected);
            CountText.Text = $"{n} of {_entries.Count} selected";
            DownloadButton.Content = n == 1 ? "Download 1 item" : $"Download {n} items";
            DownloadButton.IsEnabled = n > 0;
        }

        private void SelectAll_Click(object? sender, RoutedEventArgs e) => SetAll(true);
        private void SelectNone_Click(object? sender, RoutedEventArgs e) => SetAll(false);

        private void SetAll(bool value)
        {
            foreach (var entry in _entries) entry.Selected = value;
        }

        private void Download_Click(object? sender, RoutedEventArgs e) => Close(true);
        private void Cancel_Click(object? sender, RoutedEventArgs e) => Close(false);

        private void Single_Click(object? sender, RoutedEventArgs e)
        {
            SingleOnly = true;
            Close(false);
        }
    }
}
