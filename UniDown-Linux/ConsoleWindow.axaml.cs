using Avalonia.Controls;
using Avalonia.Interactivity;

namespace UniDown
{
    public partial class ConsoleWindow : Window
    {
        public ConsoleWindow() => InitializeComponent();

        public void AppendLine(string line)
        {
            ConsoleTextBox.Text += line + "\n";
            ConsoleTextBox.CaretIndex = ConsoleTextBox.Text.Length;
        }

        private void ClearConsole_Click(object? sender, RoutedEventArgs e) => ConsoleTextBox.Text = "";
    }
}
