using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Discord AI Bot Server")]
[assembly: System.Reflection.AssemblyProduct("Discord AI Bot Server")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        if (Array.IndexOf(args, "--self-test") >= 0)
        {
            try
            {
                ProcessStartInfo info = Launcher.NodeInfo(root, "verify");
                using (Process process = Process.Start(info))
                {
                    string output = process.StandardOutput.ReadToEnd();
                    string errors = process.StandardError.ReadToEnd();
                    process.WaitForExit();
                    if (process.ExitCode == 0)
                    {
                        IntPtr testJob = NativeJobs.CreateKillOnCloseJob();
                        try
                        {
                            ProcessStartInfo idleInfo = Launcher.NodeInfo(root, "verify");
                            idleInfo.Arguments = "-e \"setInterval(function(){},1000)\"";
                            using (Process idle = Process.Start(idleInfo))
                            {
                                if (!NativeJobs.AssignProcessToJobObject(testJob, idle.Handle)) { idle.Kill(); throw new Exception("Windows supervisor assignment failed."); }
                                NativeJobs.CloseHandle(testJob); testJob = IntPtr.Zero;
                                if (!idle.WaitForExit(5000)) { idle.Kill(); throw new Exception("Windows supervisor did not stop its managed process."); }
                            }
                            output += "Windows process supervisor cleanup verified." + Environment.NewLine;
                        }
                        finally { if (testJob != IntPtr.Zero) NativeJobs.CloseHandle(testJob); }
                    }
                    File.WriteAllText(Path.Combine(root, "self-test.txt"), output + errors);
                    return process.ExitCode;
                }
            }
            catch (Exception error) { File.WriteAllText(Path.Combine(root, "self-test.txt"), error.Message); return 1; }
        }
        bool created;
        using (Mutex mutex = new Mutex(true, "Local\\BOT_AI_SERVER_LAUNCHER", out created))
        {
            if (!created) { MessageBox.Show("Discord AI Bot Server is already open. Look for its icon in the system tray.", "Discord AI Bot Server"); return 0; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Launcher(root, Array.IndexOf(args, "--background") >= 0));
        }
        return 0;
    }
}

internal sealed class ManagedService
{
    internal string Name, Mode;
    internal int Port;
    internal Process Process;
    internal Label State;
    internal DateTime LastStart;
    internal readonly Queue<DateTime> Restarts = new Queue<DateTime>();
    internal bool Failed;
}

internal sealed class Launcher : Form
{
    private readonly string root;
    private readonly bool background;
    private readonly List<ManagedService> services = new List<ManagedService>();
    private readonly Color ink = Color.FromArgb(235, 239, 230);
    private readonly Color muted = Color.FromArgb(153, 163, 148);
    private readonly Color panel = Color.FromArgb(29, 34, 28);
    private readonly Color accent = Color.FromArgb(193, 239, 103);
    private readonly HttpClient http = new HttpClient();
    private readonly object logGate = new object();
    private readonly NotifyIcon tray = new NotifyIcon();
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    private Label headline, notice;
    private Button start, stop, dashboard;
    private RichTextBox logs;
    private bool running, stopping, starting, exiting, polling;
    private IntPtr job = IntPtr.Zero;

    internal static ProcessStartInfo NodeInfo(string root, string mode)
    {
        return new ProcessStartInfo {
            FileName = Path.Combine(root, "Server", "runtime", "node.exe"),
            Arguments = "\"" + Path.Combine(root, "Server", "bootstrap.cjs") + "\" " + mode,
            WorkingDirectory = root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true
        };
    }

    internal Launcher(string directory, bool hidden)
    {
        root = directory; background = hidden;
        Directory.CreateDirectory(Path.Combine(root, "Logs"));
        Text = "Discord AI Bot Server";
        ClientSize = new Size(850, 610);
        MinimumSize = new Size(866, 649);
        BackColor = Color.FromArgb(18, 22, 17);
        ForeColor = ink;
        Font = new Font("Segoe UI", 10);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = SystemIcons.Application;
        AutoScaleMode = AutoScaleMode.Dpi;

        Label brand = new Label { Text = "Discord AI Bot", Font = new Font("Segoe UI Semibold", 25, FontStyle.Bold), ForeColor = accent, Location = new Point(28, 22), Size = new Size(430, 48) };
        Label subtitle = new Label { Text = "AI SERVER  /  WINDOWS", ForeColor = muted, Location = new Point(31, 74), Size = new Size(400, 24) };
        headline = new Label { Text = "Ready to start", Font = new Font("Segoe UI Semibold", 13), ForeColor = ink, Location = new Point(490, 37), Size = new Size(330, 32), TextAlign = ContentAlignment.MiddleRight, Anchor = AnchorStyles.Top | AnchorStyles.Right };
        Controls.AddRange(new Control[] { brand, subtitle, headline });

        TableLayoutPanel cards = new TableLayoutPanel { Location = new Point(28, 115), Size = new Size(794, 95), ColumnCount = 3, RowCount = 1, Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right };
        string[] names = { "DISCORD BOT", "API", "DASHBOARD" };
        string[] modes = { "bot", "api", "dashboard" };
        int[] ports = { 3002, 3000, 3001 };
        for (int i = 0; i < 3; i++)
        {
            cards.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 33.333F));
            Panel card = new Panel { Dock = DockStyle.Fill, BackColor = panel, Margin = new Padding(i == 0 ? 0 : 6, 0, i == 2 ? 0 : 6, 0) };
            card.Controls.Add(new Label { Text = names[i], ForeColor = muted, Font = new Font("Segoe UI", 9), Location = new Point(16, 14), Size = new Size(210, 22) });
            Label state = new Label { Text = "Stopped", ForeColor = ink, Font = new Font("Segoe UI Semibold", 13), Location = new Point(16, 44), Size = new Size(220, 30) };
            card.Controls.Add(state); cards.Controls.Add(card, i, 0);
            services.Add(new ManagedService { Name = names[i], Mode = modes[i], Port = ports[i], State = state });
        }
        Controls.Add(cards);
        start = MakeButton("Start server", 28, 232, 152, accent, Color.FromArgb(19, 26, 16));
        stop = MakeButton("Stop server", 190, 232, 145, panel, ink);
        dashboard = MakeButton("Open dashboard", 345, 232, 170, panel, ink);
        Button config = MakeButton("Configuration", 525, 232, 145, panel, ink);
        Button logFolder = MakeButton("Logs", 680, 232, 142, panel, ink);
        stop.Enabled = false; dashboard.Enabled = false;
        start.Click += async delegate { await StartServer(); };
        stop.Click += async delegate { await StopServer(); };
        dashboard.Click += delegate { Open("http://localhost:3001/dashboard"); };
        config.Click += delegate {
            try { Process.Start(new ProcessStartInfo("notepad.exe", "\"" + Path.Combine(root, "Data", "config.env") + "\"") { UseShellExecute = true }); }
            catch (Exception error) { ShowError(error.Message); }
        };
        logFolder.Click += delegate { Open(Path.Combine(root, "Logs")); };
        CheckBox autostart = new CheckBox { Text = "Start when I sign in", ForeColor = muted, Location = new Point(29, 290), Size = new Size(255, 28) };
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run"))
            autostart.Checked = key != null && key.GetValue("Discord AI Bot Server") != null;
        autostart.CheckedChanged += delegate {
            try {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey("Software\\Microsoft\\Windows\\CurrentVersion\\Run"))
                {
                    if (autostart.Checked) key.SetValue("Discord AI Bot Server", "\"" + Application.ExecutablePath + "\" --background");
                    else key.DeleteValue("Discord AI Bot Server", false);
                }
                Log("Launcher", autostart.Checked ? "Sign-in startup enabled." : "Sign-in startup disabled.");
            } catch (Exception error) { ShowError(error.Message); }
        };
        Controls.Add(autostart);
        notice = new Label { Text = "Closing this window keeps the server in the tray. Use Exit to stop it.", ForeColor = muted, Location = new Point(29, 327), Size = new Size(790, 32), Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right };
        Controls.Add(notice);
        logs = new RichTextBox { Location = new Point(28, 371), Size = new Size(794, 211), Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right, BackColor = Color.FromArgb(13, 16, 12), ForeColor = muted, Font = new Font("Consolas", 9), BorderStyle = BorderStyle.None, ReadOnly = true, WordWrap = false };
        Controls.Add(logs);

        ContextMenuStrip menu = new ContextMenuStrip();
        menu.Items.Add("Open server", null, delegate { RestoreWindow(); });
        menu.Items.Add("Open dashboard", null, delegate { Open("http://localhost:3001/dashboard"); });
        menu.Items.Add("Exit", null, async delegate { await ExitServer(); });
        tray.Text = "Discord AI Bot Server"; tray.Icon = Icon; tray.ContextMenuStrip = menu; tray.Visible = true;
        tray.DoubleClick += delegate { RestoreWindow(); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (!exiting) { e.Cancel = true; Hide(); } };
        Shown += async delegate { if (background) Hide(); await StartServer(); };
        http.Timeout = TimeSpan.FromMilliseconds(1800);
        timer.Interval = 4000;
        timer.Tick += async delegate { await PollHealth(); };
        timer.Start();
    }

    private Button MakeButton(string text, int x, int y, int width, Color back, Color fore)
    {
        Button button = new Button { Text = text, Location = new Point(x, y), Size = new Size(width, 42), BackColor = back, ForeColor = fore, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, Font = new Font("Segoe UI Semibold", 10) };
        button.FlatAppearance.BorderSize = 0; Controls.Add(button); return button;
    }
    private void Open(string target) { try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); } catch (Exception error) { ShowError(error.Message); } }
    private void RestoreWindow() { Show(); WindowState = FormWindowState.Normal; Activate(); }
    private void ShowError(string message) { notice.Text = message; notice.ForeColor = Color.FromArgb(255, 174, 135); Log("Launcher", message); }
    private void Log(string source, string message)
    {
        if (String.IsNullOrWhiteSpace(message)) return;
        string line = DateTime.Now.ToString("HH:mm:ss") + " [" + source + "] " + message;
        lock (logGate) {
            try {
                string file = Path.Combine(root, "Logs", source.ToLowerInvariant().Replace(' ', '-') + ".log");
                if (File.Exists(file) && new FileInfo(file).Length > 5 * 1024 * 1024) { if (File.Exists(file + ".previous")) File.Delete(file + ".previous"); File.Move(file, file + ".previous"); }
                File.AppendAllText(file, line + Environment.NewLine);
            } catch { }
        }
        if (IsDisposed || !IsHandleCreated) return;
        try { BeginInvoke((Action)delegate { if (logs.TextLength > 60000) logs.Clear(); logs.AppendText(line + Environment.NewLine); logs.SelectionStart = logs.TextLength; logs.ScrollToCaret(); }); } catch { }
    }

    private async Task StartServer()
    {
        if (running || starting) return;
        starting = true; start.Enabled = false; headline.Text = "Checking package...";
        try {
            foreach (ManagedService service in services) {
                TcpListener listener = new TcpListener(IPAddress.Loopback, service.Port);
                try { listener.Start(); } catch (SocketException) { throw new Exception("Port " + service.Port + " is already in use. Stop the other server first."); } finally { listener.Stop(); }
            }
            string validation = await Task.Run(delegate {
                using (Process check = Process.Start(NodeInfo(root, "validate"))) {
                    Task<string> output = check.StandardOutput.ReadToEndAsync();
                    Task<string> errors = check.StandardError.ReadToEndAsync();
                    if (!check.WaitForExit(20000)) { check.Kill(); throw new Exception("Package validation timed out. Check the Logs folder."); }
                    Task.WaitAll(output, errors);
                    if (check.ExitCode != 0) throw new Exception(errors.Result + output.Result);
                    return output.Result.Trim();
                }
            });
            Log("Launcher", validation);
            job = NativeJobs.CreateKillOnCloseJob();
            foreach (ManagedService service in services) { service.Restarts.Clear(); service.Failed = false; StartService(service); }
            running = true; stop.Enabled = true; dashboard.Enabled = true;
            headline.Text = "Starting services..."; notice.Text = "Internet is required for Discord and AI. Keep this laptop awake while hosting."; notice.ForeColor = muted;
        } catch (Exception error) {
            if (job != IntPtr.Zero) { NativeJobs.CloseHandle(job); job = IntPtr.Zero; }
            running = false; ShowError(error.Message); headline.Text = "Could not start"; start.Enabled = true;
            if (!background) MessageBox.Show(this, error.Message, "Discord AI Bot Server", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        } finally { starting = false; }
    }

    private void StartService(ManagedService service)
    {
        if (service.Process != null) { service.Process.Dispose(); service.Process = null; }
        Process process = new Process { StartInfo = NodeInfo(root, service.Mode) };
        process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { Log(service.Mode, e.Data); };
        process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { Log(service.Mode, e.Data); };
        process.Start();
        if (!NativeJobs.AssignProcessToJobObject(job, process.Handle)) { process.Kill(); throw new Exception("Windows could not supervise " + service.Name + "."); }
        process.BeginOutputReadLine(); process.BeginErrorReadLine();
        service.Process = process; service.LastStart = DateTime.UtcNow; service.State.Text = "Starting..."; service.State.ForeColor = muted;
        Log("Launcher", "Started " + service.Name + " (PID " + process.Id + ").");
    }

    private async Task StopServer()
    {
        if (stopping || starting) return;
        stopping = true; running = false; stop.Enabled = false; dashboard.Enabled = false; headline.Text = "Stopping...";
        foreach (ManagedService service in services) {
            try { if (service.Process != null && !service.Process.HasExited) { service.Process.StandardInput.WriteLine("shutdown"); service.Process.StandardInput.Flush(); } } catch { }
        }
        await Task.Delay(1200);
        if (job != IntPtr.Zero) { NativeJobs.CloseHandle(job); job = IntPtr.Zero; }
        foreach (ManagedService service in services) { if (service.Process != null) { service.Process.Dispose(); service.Process = null; } service.State.Text = "Stopped"; service.State.ForeColor = muted; }
        start.Enabled = true; stopping = false; headline.Text = "Stopped"; Log("Launcher", "All managed services stopped.");
    }

    private async Task PollHealth()
    {
        if (!running || stopping || polling) return;
        polling = true;
        try {
            foreach (ManagedService service in services) {
                if (service.Failed) continue;
                if (service.Process == null || service.Process.HasExited) {
                    while (service.Restarts.Count > 0 && DateTime.UtcNow - service.Restarts.Peek() > TimeSpan.FromMinutes(2)) service.Restarts.Dequeue();
                    if (service.Restarts.Count >= 5) { service.Failed = true; service.State.Text = "Needs attention"; service.State.ForeColor = Color.Salmon; ShowError(service.Name + " stopped repeatedly. Open Logs, fix configuration, then Stop / Start."); continue; }
                    if (DateTime.UtcNow - service.LastStart > TimeSpan.FromSeconds(8)) { service.Restarts.Enqueue(DateTime.UtcNow); StartService(service); }
                }
            }
            Task<bool>[] checks = new Task<bool>[services.Count];
            for (int i = 0; i < services.Count; i++) checks[i] = IsHealthy(services[i]);
            bool[] healthy = await Task.WhenAll(checks);
            if (!running) return;
            int online = 0;
            for (int i = 0; i < services.Count; i++) {
                if (healthy[i]) { online++; services[i].State.Text = "Online"; services[i].State.ForeColor = accent; }
                else if (!services[i].Failed) { services[i].State.Text = "Connecting..."; services[i].State.ForeColor = muted; }
            }
            headline.Text = online == 3 ? "Server is running" : "Services online: " + online + " / 3";
        } catch (Exception error) { ShowError(error.Message); } finally { polling = false; }
    }
    private async Task<bool> IsHealthy(ManagedService service)
    {
        if (service.Failed || service.Process == null || service.Process.HasExited) return false;
        string route = service.Mode == "bot" ? "/status" : service.Mode == "api" ? "/health" : "/dashboard";
        try { string body = await http.GetStringAsync("http://127.0.0.1:" + service.Port + route); return service.Mode != "bot" || System.Text.RegularExpressions.Regex.IsMatch(body, "\"online\"\\s*:\\s*true"); } catch { return false; }
    }
    private async Task ExitServer()
    {
        if (starting) return;
        await StopServer(); exiting = true; timer.Stop(); tray.Visible = false; tray.Dispose(); http.Dispose(); Close();
    }
    protected override void Dispose(bool disposing)
    {
        if (job != IntPtr.Zero) { NativeJobs.CloseHandle(job); job = IntPtr.Zero; }
        if (disposing) { timer.Dispose(); tray.Dispose(); }
        base.Dispose(disposing);
    }
}

internal static class NativeJobs
{
    [StructLayout(LayoutKind.Sequential)] private struct BasicLimit {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] private struct IoCounters { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] private struct ExtendedLimit { public BasicLimit Basic; public IoCounters Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int informationClass, IntPtr information, uint size);
    [DllImport("kernel32.dll", SetLastError = true)] internal static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] internal static extern bool CloseHandle(IntPtr handle);
    internal static IntPtr CreateKillOnCloseJob()
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Exception("Could not create a Windows process supervisor.");
        ExtendedLimit info = new ExtendedLimit(); info.Basic.LimitFlags = 0x2000;
        int size = Marshal.SizeOf(typeof(ExtendedLimit)); IntPtr memory = Marshal.AllocHGlobal(size);
        try { Marshal.StructureToPtr(info, memory, false); if (!SetInformationJobObject(job, 9, memory, (uint)size)) { CloseHandle(job); throw new Exception("Could not set Windows process cleanup policy."); } } finally { Marshal.FreeHGlobal(memory); }
        return job;
    }
}
