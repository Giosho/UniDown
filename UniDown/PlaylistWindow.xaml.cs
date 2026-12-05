using System.Collections.Generic;
using System.ComponentModel;
using System.Linq;
using System.Windows;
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

        private readonly List<Entry> _entries;

        /// <summary>True when the user wants just the single video from a "video inside a playlist" link.</summary>
        public bool SingleOnly { get; private set; }
        public bool UseFolder => FolderBox.IsChecked == true;
        public List<int> SelectedPositions => _entries.Where(e => e.Selected).Select(e => e.Position).ToList();

        public PlaylistWindow(DownloadService.PlaylistInfo playlist, bool linkHasSingleVideo)
        {
            InitializeComponent();

            _entries = playlist.Entries.Select((t, i) => new Entry { Position = i + 1, Title = t }).ToList();
            EntryList.ItemsSource = _entries;

            HeaderText.Text = $"This link is a playlist: {playlist.Title}";
            FolderBox.Content = $"Save them in a new folder called \"{SafeFolderName(playlist.Title)}\"";
            SingleButton.Visibility = linkHasSingleVideo ? Visibility.Visible : Visibility.Collapsed;
            UpdateCount();
        }

        // Windows-safe folder name from a playlist title.
        public static string SafeFolderName(string title)
        {
            var bad = System.IO.Path.GetInvalidFileNameChars();
            var name = new string(title.Select(c => bad.Contains(c) ? '_' : c).ToArray()).Trim().TrimEnd('.');
            return string.IsNullOrWhiteSpace(name) ? "Playlist" : name;
        }

        private void UpdateCount()
        {
            var n = _entries.Count(e => e.Selected);
            CountText.Text = $"{n} of {_entries.Count} selected";
            DownloadButton.Content = n == 1 ? "Download 1 item" : $"Download {n} items";
            DownloadButton.IsEnabled = n > 0;
        }

        private void Entry_Toggled(object sender, RoutedEventArgs e) => UpdateCount();

        private void SelectAll_Click(object sender, RoutedEventArgs e) => SetAll(true);
        private void SelectNone_Click(object sender, RoutedEventArgs e) => SetAll(false);

        private void SetAll(bool value)
        {
            foreach (var entry in _entries) entry.Selected = value;
            UpdateCount();
        }

        private void Download_Click(object sender, RoutedEventArgs e) => DialogResult = true;

        private void Single_Click(object sender, RoutedEventArgs e)
        {
            SingleOnly = true;
            DialogResult = false;
        }
    }
}
