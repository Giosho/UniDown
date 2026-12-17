using System.Threading.Tasks;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace UniDown
{
    // Avalonia has no MessageBox; this stands in for the WPF MessageBox.Show calls.
    public static class Dialogs
    {
        public static async Task ShowAsync(Window owner, string text, string title) =>
            await Build(text, title, confirm: false).ShowDialog<bool?>(owner);

        public static async Task<bool> ConfirmAsync(Window owner, string text, string title) =>
            await Build(text, title, confirm: true).ShowDialog<bool?>(owner) == true;

        private static Window Build(string text, string title, bool confirm)
        {
            var win = new Window
            {
                Title = title,
                Width = 440,
                SizeToContent = SizeToContent.Height,
                CanResize = false,
                WindowStartupLocation = WindowStartupLocation.CenterOwner,
                ShowInTaskbar = false
            };

            var ok = new Button { Content = confirm ? "Yes" : "OK", MinWidth = 80, IsDefault = true,
                                  HorizontalContentAlignment = HorizontalAlignment.Center };
            ok.Classes.Add("accent");
            ok.Click += (_, _) => win.Close(true);

            var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right,
                                           Spacing = 8, Margin = new(0, 18, 0, 0) };
            if (confirm)
            {
                var no = new Button { Content = "No", MinWidth = 80, IsCancel = true,
                                      HorizontalContentAlignment = HorizontalAlignment.Center };
                no.Classes.Add("btn");
                no.Click += (_, _) => win.Close(false);
                buttons.Children.Add(no);
            }
            buttons.Children.Add(ok);

            win.Content = new StackPanel
            {
                Margin = new(22, 18),
                Children =
                {
                    new SelectableTextBlock { Text = text, TextWrapping = TextWrapping.Wrap, FontSize = 13 },
                    buttons
                }
            };
            return win;
        }
    }
}
