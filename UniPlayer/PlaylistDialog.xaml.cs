using System;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;

namespace UniPlayer
{
    /// <summary>Make a playlist, or change one's name and picture.</summary>
    public partial class PlaylistDialog : Window
    {
        private readonly string? _original;   // null when making a new one
        private ImageSource? _cover;

        public string PlaylistName => NameBox.Text.Trim();
        /// <summary>Whether the picture changed; then PicturePath is the new one, or null to remove it.</summary>
        public bool PictureChanged { get; private set; }
        public string? PicturePath { get; private set; }

        public PlaylistDialog(Window owner, Playlist? existing = null)
        {
            InitializeComponent();
            Owner = owner;
            if (existing != null)
            {
                _original = existing.Name;
                _cover = existing.Cover;
                Title = Heading.Text = "Edit playlist";
                OkButton.Content = "Save";
                NameBox.Text = existing.Name;
            }
            Refresh();
            Loaded += (_, _) => { NameBox.Focus(); NameBox.SelectAll(); };
        }

        private void Refresh()
        {
            var name = PlaylistName;
            DataContext = new
            {
                Tint = MyPlaylists.TintOf(name),
                Initial = name.Length > 0 ? name[..1].ToUpperInvariant() : "♪",
                Cover = _cover,
            };
            RemovePicture.Text = _cover != null ? "Remove picture" : "Choose picture";

            var same = string.Equals(name, _original, StringComparison.OrdinalIgnoreCase);
            var problem = same && name.Length > 0 ? null : MyPlaylists.Problem(name);
            Problem.Text = name.Length == 0 ? "" : problem ?? ""; // don't nag before anything is typed
            OkButton.IsEnabled = problem == null;
        }

        private void NameBox_TextChanged(object sender, System.Windows.Controls.TextChangedEventArgs e)
        {
            if (IsLoaded) Refresh();
        }

        private void ChoosePicture_Click(object sender, RoutedEventArgs e)
        {
            var pick = new Microsoft.Win32.OpenFileDialog
            {
                Title = "Choose a picture for the playlist",
                Filter = "Pictures|*.jpg;*.jpeg;*.png;*.bmp;*.gif;*.webp|All files|*.*",
            };
            if (pick.ShowDialog(this) != true) return;
            if (MyPlaylists.LoadCover("", pick.FileName) is not ImageSource img)
            {
                MessageBox.Show(this, "That file couldn't be opened as a picture.", "Choose picture",
                    MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            _cover = img;
            PictureChanged = true;
            PicturePath = pick.FileName;
            Refresh();
        }

        private void RemovePicture_Click(object sender, MouseButtonEventArgs e)
        {
            if (_cover == null) { ChoosePicture_Click(sender, e); return; }
            _cover = null;
            PictureChanged = true;
            PicturePath = null;
            Refresh();
        }

        private void Ok_Click(object sender, RoutedEventArgs e) => DialogResult = true;

        private void Window_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e.ButtonState == MouseButtonState.Pressed) DragMove();
        }
    }
}
