using System.Windows;

namespace UniDown
{
    public partial class ConsoleWindow : Window
    {
        public ConsoleWindow()
        {
            InitializeComponent();
        }

        public void AppendLine(string line)
        {
            ConsoleTextBox.AppendText(line + "\n");
            ConsoleTextBox.ScrollToEnd();
        }

        public void ClearConsole()
        {
            ConsoleTextBox.Clear();
        }

        private void ClearConsole_Click(object sender, RoutedEventArgs e)
        {
            ClearConsole();
        }
    }
}