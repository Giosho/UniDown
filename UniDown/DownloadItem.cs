using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Text.Json.Serialization;

namespace UniDown
{
    public class DownloadItem : INotifyPropertyChanged
    {
        public string Url { get; set; } = "";
        public string Format { get; set; } = "MP3";
        public string SaveFolder { get; set; } = "";
        /// <summary>Where the finished files ended up (empty for downloads from before this was saved).</summary>
        public System.Collections.Generic.List<string> Files { get; set; } = new();

        private string _title = "";
        public string Title
        {
            get => string.IsNullOrEmpty(_title) ? Url : _title;
            set { _title = value; OnPropertyChanged(nameof(Title)); }
        }

        public void Start()
        {
            try
            {
                Status = "Starting";

                var psi = new ProcessStartInfo
                {
                    FileName = "yt-dlp.exe",
                    Arguments =
                        $"-x --audio-format mp3 \"{Url}\"",
                    WorkingDirectory = SaveFolder,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };

                Process = new Process { StartInfo = psi };

                Process.OutputDataReceived += (s, e) =>
                {
                    if (string.IsNullOrWhiteSpace(e.Data)) return;

                    if (e.Data.Contains("%"))
                    {
                        var percent = e.Data.Split('%')[0];
                        if (double.TryParse(
                            percent[^Math.Min(5, percent.Length)..],
                            out var p))
                        {
                            Progress = p;
                        }
                    }

                    Status = "Downloading";
                };

                Process.ErrorDataReceived += (s, e) =>
                {
                    if (!string.IsNullOrWhiteSpace(e.Data))
                        Status = "Error";
                };

                Process.Start();
                Process.BeginOutputReadLine();
                Process.BeginErrorReadLine();

                Process.WaitForExit();

                Status = Process.ExitCode == 0 ? "Completed" : "Failed";
            }
            catch
            {
                Status = "Crashed";
            }
        }

        // Ignore Process during serialization
        [JsonIgnore]
        public Process? Process { get; set; }

        private string _status = "Waiting";
        public string Status
        {
            get => _status;
            set { _status = value; OnPropertyChanged(nameof(Status)); }
        }

        private double _progress = 0;
        public double Progress
        {
            get => _progress;
            set { _progress = value; OnPropertyChanged(nameof(Progress)); }
        }

        private string _speed = "-";
        public string Speed
        {
            get => _speed;
            set { _speed = value; OnPropertyChanged(nameof(Speed)); }
        }

        private string _eta = "-";
        public string ETA
        {
            get => _eta;
            set { _eta = value; OnPropertyChanged(nameof(ETA)); }
        }

        private string _size = "-";
        public string Size
        {
            get => _size;
            set { _size = value; OnPropertyChanged(nameof(Size)); }
        }

        [JsonIgnore]
        public bool CancelRequested { get; private set; }

        public void Cancel()
        {
            CancelRequested = true;
            try
            {
                if (Process != null && !Process.HasExited)
                {
                    Process.Kill();
                    Status = "Cancelled";
                }
            }
            catch { }
        }

        public event PropertyChangedEventHandler? PropertyChanged;
        private void OnPropertyChanged(string name) =>
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
    }
}