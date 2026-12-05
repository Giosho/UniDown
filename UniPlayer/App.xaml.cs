using System;
using System.IO;
using System.IO.Pipes;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

namespace UniPlayer
{
    // One UniPlayer at a time: a second launch (e.g. "Play in UniPlayer" from UniDown)
    // hands its file or folder to the running copy and exits.
    public partial class App : Application
    {
        private const string PipeName = "UniPlayerOpen";
        private Mutex? _mutex; // same name as AppMutex in UniPlayer.iss, so the installer can tell it's running

        protected override void OnStartup(StartupEventArgs e)
        {
            base.OnStartup(e);
            var path = e.Args.Length > 0 ? e.Args[0] : "";

            _mutex = new Mutex(true, "UniPlayerMutex", out var first);
            if (!first)
            {
                SendToRunningCopy(path);
                Shutdown();
                return;
            }

            var window = new MainWindow(path);
            window.Show();
            _ = ListenAsync(window);
        }

        private static void SendToRunningCopy(string path)
        {
            try
            {
                using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                pipe.Connect(3000);
                using var writer = new StreamWriter(pipe);
                writer.Write(path);
            }
            catch { } // the other copy is closing; nothing useful to do
        }

        private async Task ListenAsync(MainWindow window)
        {
            while (true)
            {
                try
                {
                    using var pipe = new NamedPipeServerStream(PipeName, PipeDirection.In, 1,
                        PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
                    await pipe.WaitForConnectionAsync();
                    using var reader = new StreamReader(pipe);
                    var path = await reader.ReadToEndAsync();
                    await Dispatcher.InvokeAsync(() => window.OpenFromOutside(path));
                }
                catch (Exception)
                {
                    await Task.Delay(1000); // keep listening even if one connection goes wrong
                }
            }
        }
    }
}
