using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("Webex Cowork")]
[assembly: AssemblyDescription("Launcher for Webex Cowork")]
[assembly: AssemblyCompany("Codex")]
[assembly: AssemblyProduct("Webex Cowork")]
[assembly: AssemblyCopyright("Copyright (c) Codex")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace WebexCoworkLauncher
{
    internal static class Program
    {
        [STAThread]
        private static int Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            using (LauncherSplash splash = new LauncherSplash(Environment.GetCommandLineArgs()))
            {
                Application.Run(splash);
                return splash.ExitCode;
            }
        }
    }

    internal sealed class LauncherSplash : Form
    {
        private const int PollIntervalMs = 120;
        private const int MaxWaitMs = 25000;
        private const int SwRestore = 9;

        private readonly string[] _commandLineArgs;
        private readonly string[] _statusMessages =
        {
            "Preparing local tools...",
            "Loading threads and session state...",
            "Connecting the toolchain...",
            "Opening your workspace..."
        };

        private readonly Timer _statusTimer;
        private readonly Timer _windowTimer;
        private readonly Stopwatch _stopwatch;
        private readonly Label _statusLabel;

        private int _statusIndex;
        private Process _childProcess;

        public LauncherSplash(string[] commandLineArgs)
        {
            _commandLineArgs = commandLineArgs ?? Array.Empty<string>();
            _statusTimer = new Timer { Interval = 900 };
            _windowTimer = new Timer { Interval = PollIntervalMs };
            _stopwatch = new Stopwatch();

            _statusTimer.Tick += HandleStatusTick;
            _windowTimer.Tick += HandleWindowTick;

            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.FromArgb(246, 240, 230);
            ClientSize = new Size(420, 300);
            DoubleBuffered = true;
            FormBorderStyle = FormBorderStyle.None;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowIcon = false;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.CenterScreen;
            Text = "Webex Cowork";
            TopMost = true;

            Panel shell = new Panel
            {
                Dock = DockStyle.Fill,
                BackColor = Color.FromArgb(252, 248, 242),
                Padding = new Padding(26)
            };
            Controls.Add(shell);

            TableLayoutPanel layout = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                ColumnCount = 1,
                RowCount = 4
            };
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 96));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 58));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 28));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            shell.Controls.Add(layout);

            FlowLayoutPanel brand = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = false,
                FlowDirection = FlowDirection.LeftToRight,
                WrapContents = false,
                Margin = new Padding(0)
            };
            layout.Controls.Add(brand, 0, 0);

            Panel mark = new Panel
            {
                Size = new Size(64, 64),
                Margin = new Padding(0, 0, 16, 0),
                BackColor = Color.FromArgb(235, 226, 213)
            };
            mark.Paint += PaintMark;
            brand.Controls.Add(mark);

            TableLayoutPanel brandCopy = new TableLayoutPanel
            {
                AutoSize = true,
                ColumnCount = 1,
                RowCount = 2,
                Margin = new Padding(0, 4, 0, 0)
            };
            brand.Controls.Add(brandCopy);

            Label eyebrow = new Label
            {
                AutoSize = true,
                ForeColor = Color.FromArgb(114, 144, 122),
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                Text = "AI COWORK",
                Margin = new Padding(0, 0, 0, 4)
            };
            brandCopy.Controls.Add(eyebrow, 0, 0);

            Label title = new Label
            {
                AutoSize = true,
                ForeColor = Color.FromArgb(58, 66, 56),
                Font = new Font("Segoe UI", 21f, FontStyle.Bold),
                Text = "Webex Cowork",
                Margin = new Padding(0)
            };
            brandCopy.Controls.Add(title, 0, 1);

            Label description = new Label
            {
                AutoSize = false,
                Dock = DockStyle.Fill,
                ForeColor = Color.FromArgb(122, 128, 111),
                Font = new Font("Segoe UI", 10.5f, FontStyle.Regular),
                Text = "Preparing local tools, session state, and your workspace.",
                Margin = new Padding(0),
                TextAlign = ContentAlignment.MiddleLeft
            };
            layout.Controls.Add(description, 0, 1);

            ProgressBar progressBar = new ProgressBar
            {
                Dock = DockStyle.Fill,
                Margin = new Padding(0),
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28
            };
            layout.Controls.Add(progressBar, 0, 2);

            _statusLabel = new Label
            {
                AutoSize = false,
                Dock = DockStyle.Fill,
                ForeColor = Color.FromArgb(122, 128, 111),
                Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                Text = "Starting up...",
                Margin = new Padding(0, 16, 0, 0),
                TextAlign = ContentAlignment.TopLeft
            };
            layout.Controls.Add(_statusLabel, 0, 3);
        }

        public int ExitCode { get; private set; }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            BeginLaunch();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _statusTimer.Dispose();
                _windowTimer.Dispose();
                _stopwatch.Stop();
                if (_childProcess != null)
                {
                    _childProcess.Dispose();
                    _childProcess = null;
                }
            }

            base.Dispose(disposing);
        }

        private void BeginLaunch()
        {
            string baseDirectory = AppDomain.CurrentDomain.BaseDirectory;
            string corePath = Path.Combine(baseDirectory, "Webex Cowork Core.exe");

            if (!File.Exists(corePath))
            {
                Fail("Webex Cowork Core.exe was not found next to the launcher.");
                return;
            }

            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo
                {
                    FileName = corePath,
                    Arguments = BuildArgumentString(_commandLineArgs),
                    WorkingDirectory = baseDirectory,
                    UseShellExecute = false
                };

                _childProcess = Process.Start(startInfo);
                if (_childProcess == null)
                {
                    Fail("Webex Cowork could not be started.");
                    return;
                }

                _statusLabel.Text = "Opening Webex Cowork...";
                _stopwatch.Start();
                _statusTimer.Start();
                _windowTimer.Start();
            }
            catch (Exception ex)
            {
                Fail(ex.Message);
            }
        }

        private void Fail(string message)
        {
            ExitCode = 1;
            _statusTimer.Stop();
            _windowTimer.Stop();
            MessageBox.Show(
                this,
                "Webex Cowork could not start.\r\n\r\n" + message,
                "Webex Cowork",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            Close();
        }

        private void HandleStatusTick(object sender, EventArgs e)
        {
            _statusLabel.Text = _statusMessages[_statusIndex % _statusMessages.Length];
            _statusIndex += 1;
        }

        private void HandleWindowTick(object sender, EventArgs e)
        {
            if (_childProcess == null)
            {
                return;
            }

            if (_childProcess.HasExited)
            {
                ExitCode = _childProcess.ExitCode;
                Close();
                return;
            }

            _childProcess.Refresh();
            if (_childProcess.MainWindowHandle != IntPtr.Zero)
            {
                ShowWindowAsync(_childProcess.MainWindowHandle, SwRestore);
                SetForegroundWindow(_childProcess.MainWindowHandle);
                ExitCode = 0;
                Close();
                return;
            }

            if (_stopwatch.ElapsedMilliseconds >= MaxWaitMs)
            {
                ExitCode = 0;
                Close();
            }
        }

        private static string BuildArgumentString(string[] commandLineArgs)
        {
            if (commandLineArgs == null || commandLineArgs.Length <= 1)
            {
                return string.Empty;
            }

            StringBuilder builder = new StringBuilder();
            for (int index = 1; index < commandLineArgs.Length; index += 1)
            {
                if (builder.Length > 0)
                {
                    builder.Append(' ');
                }

                builder.Append(QuoteArgument(commandLineArgs[index]));
            }

            return builder.ToString();
        }

        private static string QuoteArgument(string value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "\"\"";
            }

            bool requiresQuotes = value.IndexOfAny(new[] { ' ', '\t', '"' }) >= 0;
            if (!requiresQuotes)
            {
                return value;
            }

            return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }

        private static void PaintMark(object sender, PaintEventArgs e)
        {
            Graphics graphics = e.Graphics;
            graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

            using (SolidBrush background = new SolidBrush(Color.FromArgb(236, 228, 215)))
            using (SolidBrush accent = new SolidBrush(Color.FromArgb(114, 144, 122)))
            using (SolidBrush accentStrong = new SolidBrush(Color.FromArgb(198, 135, 105)))
            using (Font font = new Font("Segoe UI", 25f, FontStyle.Bold))
            {
                graphics.FillRectangle(background, new Rectangle(0, 0, 64, 64));
                graphics.FillEllipse(accentStrong, 42, 10, 10, 10);
                graphics.FillEllipse(accent, 46, 24, 8, 8);
                graphics.DrawString("W", font, accent, new PointF(10, 11));
            }
        }

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
    }
}
