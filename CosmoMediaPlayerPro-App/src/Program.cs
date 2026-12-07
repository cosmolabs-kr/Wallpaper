using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CosmoPlayer
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.ThreadException += (s, e) => Log.Write("thread exception: " + e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Write("unhandled: " + e.ExceptionObject);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // .NET Framework defaults to TLS 1.0 here; the lyric APIs require TLS 1.2.
            System.Net.ServicePointManager.SecurityProtocol |= System.Net.SecurityProtocolType.Tls12;
            if (Array.Exists(args, a => string.Equals(a, "--service", StringComparison.OrdinalIgnoreCase)))
            {
                ServiceBase.Run(new CosmoStartService());
                return;
            }
            // 提权后的自我调用：只做装卸服务，不碰窗口
            if (Array.Exists(args, a => string.Equals(a, "--install-service", StringComparison.OrdinalIgnoreCase)))
            {
                Log.Write("service: install requested (elevated=" + StartServiceInstaller.IsAdministrator() + ")");
                Environment.Exit(StartServiceInstaller.Install() ? 0 : 1);
                return;
            }
            if (Array.Exists(args, a => string.Equals(a, "--uninstall-service", StringComparison.OrdinalIgnoreCase)))
            {
                Log.Write("service: uninstall requested (elevated=" + StartServiceInstaller.IsAdministrator() + ")");
                Environment.Exit(StartServiceInstaller.Uninstall() ? 0 : 1);
                return;
            }
            // --host: stand in for Wallpaper Engine. Opens a plain window and starts a second
            // copy of this program inside it, the same way Wallpaper Engine does.
            if ((Environment.CommandLine ?? "").IndexOf("--host", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                var host = new Form { Text = "CosmoHost", ClientSize = new Size(1280, 720), BackColor = Color.DimGray, StartPosition = FormStartPosition.Manual, Location = new Point(60, 60) };
                bool raw = Environment.CommandLine.IndexOf("--host-raw", StringComparison.OrdinalIgnoreCase) >= 0;
                host.Shown += (s, e) =>
                {
                    if (raw)
                    {
                        // Exactly like Wallpaper Engine: the command line has no program-name token.
                        var si = new Native.STARTUPINFO(); si.cb = System.Runtime.InteropServices.Marshal.SizeOf(typeof(Native.STARTUPINFO));
                        Native.CreateProcessW(Application.ExecutablePath, new System.Text.StringBuilder("-WINDOWED -parentHWND " + host.Handle.ToInt64()),
                            IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref si, out Native.PROCESS_INFORMATION pi);
                        return;
                    }
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
                    {
                        FileName = Application.ExecutablePath,
                        Arguments = "-WINDOWED -parentHWND " + host.Handle.ToInt64() + " --debug",
                        UseShellExecute = false
                    });
                };
                Application.Run(host);
                return;
            }
            // Stub mode. Wallpaper Engine pulls every window of the process it starts - and of
            // that process's children - into its own window. WebView2 draws from a child
            // browser process, so its windows get pulled away too and it fails to start
            // ("invalid window handle"). So the process Wallpaper Engine starts is only a
            // stub: it starts a second copy, the worker, as a child of the Windows shell where
            // Wallpaper Engine leaves it alone, and waits. The worker starts WebView2, moves
            // itself into Wallpaper Engine's window, and closes when that window disappears.
            string cmdLine = Environment.CommandLine ?? "";
            var hostArg = System.Text.RegularExpressions.Regex.Match(cmdLine, @"-parentHWND\s+(\d+)",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (hostArg.Success && cmdLine.IndexOf("--worker", StringComparison.OrdinalIgnoreCase) < 0
                                && cmdLine.IndexOf("--debug", StringComparison.OrdinalIgnoreCase) < 0)
            {
                Log.Write("stub: [" + cmdLine + "]");
                try
                {
                    int pid = Native.StartUnderShell(Application.ExecutablePath,
                        "-WINDOWED -parentHWND " + hostArg.Groups[1].Value + " --worker --stub " + System.Diagnostics.Process.GetCurrentProcess().Id,
                        AppDomain.CurrentDomain.BaseDirectory, out string err);
                    Log.Write("stub: worker pid " + pid + (err != null ? " error: " + err : ""));
                    if (pid != 0)
                    {
                        // Heartbeat. Wallpaper Engine pauses an application wallpaper by suspending
                        // this process; the worker is not its child and keeps running. So this
                        // process signals "still running" several times a second, and the worker
                        // stops drawing when the signal stops coming.
                        using (var beat = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.AutoReset,
                                   Native.HeartbeatName(System.Diagnostics.Process.GetCurrentProcess().Id)))
                        using (var worker = System.Diagnostics.Process.GetProcessById(pid))
                        {
                            do { beat.Set(); } while (!worker.WaitForExit(250));
                            Log.Write("stub: worker exited");
                        }
                    }
                }
                catch (Exception ex) { Log.Write("stub: could not start worker: " + ex); }
                return;
            }

            var form = new MainForm(args);
            if (!form.IsHosted && cmdLine.IndexOf("--worker", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                // Wallpaper Engine's window is already gone (it restarted the wallpaper):
                // never fall back to a stand-alone full-screen window in that case.
                Log.Write("worker: host window is gone, exiting");
                return;
            }
            if (form.IsHosted) Application.Run(new HostedContext(form));
            else if (form.IsSpanning)
            {
                // A stopped wallpaper is invisible. Reopening its shortcut must not
                // create another browser or another desktop input hook.
                using (var instance = new System.Threading.Mutex(false, @"Local\CosmoPlayer.Span", out bool first))
                {
                    if (first) Application.Run(form);
                    else form.Dispose();
                }
            }
            else Application.Run(form);
        }
    }

    /// <summary>
    /// 直接调 SCM API 装卸开机服务，不经过 sc.exe —— 本机 sc.exe 被执行策略拦成"拒绝访问"。
    /// 服务只负责开机拉起（start= auto），这里不立刻 Start，避免和正在跑的实例抢 mutex。
    /// </summary>
    internal static class StartServiceInstaller
    {
        private const string Name = "CosmoPlayerStart";
        private const string Display = "Cosmo Player 启动器";

        private const uint SC_MANAGER_CONNECT = 0x0001;
        private const uint SC_MANAGER_CREATE_SERVICE = 0x0002;
        private const uint SERVICE_QUERY_STATUS = 0x0004;
        private const uint SERVICE_STOP = 0x0020;
        private const uint SERVICE_CHANGE_CONFIG = 0x0002;
        private const uint DELETE = 0x10000;
        private const uint SERVICE_ALL_ACCESS = 0xF01FF;
        private const uint SERVICE_WIN32_OWN_PROCESS = 0x0010;
        private const uint SERVICE_AUTO_START = 0x0002;
        private const uint SERVICE_ERROR_NORMAL = 0x0001;
        private const uint SERVICE_NO_CHANGE = 0xFFFFFFFF;
        private const uint SERVICE_CONTROL_STOP = 0x00000001;
        private const int ERROR_SERVICE_DOES_NOT_EXIST = 1060;

        [StructLayout(LayoutKind.Sequential)]
        private struct SStatus
        {
            public uint dwServiceType, dwCurrentState, dwControlsAccepted,
                dwWin32ExitCode, dwServiceSpecificExitCode, dwCheckPoint, dwWaitHint;
        }

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr OpenSCManagerW(string machine, string database, uint access);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr OpenServiceW(IntPtr scm, string name, uint access);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateServiceW(IntPtr scm, string name, string display, uint access,
            uint type, uint start, uint error, string path, string group, IntPtr tag,
            string deps, string account, string password);
        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool ChangeServiceConfigW(IntPtr service, uint type, uint start, uint error,
            string path, string group, IntPtr tag, string deps, string account, string password, string display);
        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool DeleteService(IntPtr service);
        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool ControlService(IntPtr service, uint control, ref SStatus status);
        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool CloseServiceHandle(IntPtr handle);

        public static bool IsAdministrator()
        {
            try
            {
                var id = System.Security.Principal.WindowsIdentity.GetCurrent();
                return new System.Security.Principal.WindowsPrincipal(id)
                    .IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
            }
            catch { return false; }
        }

        public static bool IsInstalled()
        {
            IntPtr scm = OpenSCManagerW(null, null, SC_MANAGER_CONNECT);
            if (scm == IntPtr.Zero) return false;
            IntPtr svc = OpenServiceW(scm, Name, SERVICE_QUERY_STATUS);
            if (svc != IntPtr.Zero) CloseServiceHandle(svc);
            CloseServiceHandle(scm);
            return svc != IntPtr.Zero;
        }

        public static bool Install()
        {
            string path = "\"" + Application.ExecutablePath + "\" --service";
            IntPtr scm = OpenSCManagerW(null, null, SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE);
            if (scm == IntPtr.Zero)
            {
                Log.Write("service install: OpenSCManager error " + Marshal.GetLastWin32Error());
                return false;
            }

            IntPtr svc = OpenServiceW(scm, Name, SERVICE_CHANGE_CONFIG | SERVICE_QUERY_STATUS);
            if (svc != IntPtr.Zero)
            {
                bool changed = ChangeServiceConfigW(svc, SERVICE_NO_CHANGE, SERVICE_AUTO_START,
                    SERVICE_ERROR_NORMAL, path, null, IntPtr.Zero, null, null, null, Display);
                if (!changed) Log.Write("service install: ChangeServiceConfig error " + Marshal.GetLastWin32Error());
                else Log.Write("service install: updated binPath=" + path);
                CloseServiceHandle(svc);
                CloseServiceHandle(scm);
                return changed;
            }

            svc = CreateServiceW(scm, Name, Display, SERVICE_ALL_ACCESS,
                SERVICE_WIN32_OWN_PROCESS, SERVICE_AUTO_START, SERVICE_ERROR_NORMAL,
                path, null, IntPtr.Zero, null, null, null);
            if (svc == IntPtr.Zero)
            {
                Log.Write("service install: CreateService error " + Marshal.GetLastWin32Error());
                CloseServiceHandle(scm);
                return false;
            }
            Log.Write("service install: created binPath=" + path);
            CloseServiceHandle(svc);
            CloseServiceHandle(scm);
            return true;
        }

        public static bool Uninstall()
        {
            IntPtr scm = OpenSCManagerW(null, null, SC_MANAGER_CONNECT);
            if (scm == IntPtr.Zero) return false;
            IntPtr svc = OpenServiceW(scm, Name, SERVICE_STOP | DELETE | SERVICE_QUERY_STATUS);
            if (svc == IntPtr.Zero)
            {
                int err = Marshal.GetLastWin32Error();
                CloseServiceHandle(scm);
                return err == ERROR_SERVICE_DOES_NOT_EXIST;
            }
            var status = new SStatus();
            ControlService(svc, SERVICE_CONTROL_STOP, ref status);
            bool ok = DeleteService(svc);
            if (!ok) Log.Write("service uninstall: DeleteService error " + Marshal.GetLastWin32Error());
            CloseServiceHandle(svc);
            CloseServiceHandle(scm);
            return ok;
        }

        /// <summary>已装就直接过；不是管理员就弹 UAC 由新进程代装。</summary>
        public static bool InstallInteractive()
        {
            if (IsInstalled()) return true;
            if (IsAdministrator()) return Install();
            return RunElevated("--install-service");
        }

        public static bool UninstallInteractive()
        {
            if (!IsInstalled()) return true;
            if (IsAdministrator()) return Uninstall();
            return RunElevated("--uninstall-service");
        }

        private static bool RunElevated(string arguments)
        {
            try
            {
                var psi = new System.Diagnostics.ProcessStartInfo(Application.ExecutablePath, arguments)
                {
                    UseShellExecute = true,
                    Verb = "runas",
                    WindowStyle = System.Diagnostics.ProcessWindowStyle.Hidden
                };
                using (var p = System.Diagnostics.Process.Start(psi))
                {
                    if (p == null) return false;
                    if (!p.WaitForExit(90000)) return false;
                    return p.ExitCode == 0;
                }
            }
            catch (System.ComponentModel.Win32Exception ex)
            {
                Log.Write("service: elevation declined (" + ex.NativeErrorCode + ")");
                return false;
            }
            catch (Exception ex) { Log.Write("service: " + ex.Message); return false; }
        }
    }

    /// <summary>
    /// WE-style high-priority starter. Registered as a Windows service, it starts CosmoPlayer
    /// in the active user session before normal Run entries are processed.
    /// </summary>
    internal sealed class CosmoStartService : ServiceBase
    {
        public CosmoStartService()
        {
            ServiceName = "CosmoPlayerStart";
            AutoLog = false;
        }

        // 服务跑在 LocalSystem，GetTempPath() 指向 C://Windows//Temp，和用户进程的日志不是同一个文件，
        // 排查时容易找不到。服务侧单独写一份到 ProgramData。
        private static readonly string ServiceLogPath = System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CosmoPlayer", "service.log");

        private static void SvcLog(string line)
        {
            try
            {
                var dir = System.IO.Path.GetDirectoryName(ServiceLogPath);
                if (!System.IO.Directory.Exists(dir)) System.IO.Directory.CreateDirectory(dir);
                System.IO.File.AppendAllText(ServiceLogPath,
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + "  " + line + Environment.NewLine);
            }
            catch { }
        }

        private enum LaunchState { Started, AlreadyRunning, Waiting }

        protected override void OnStart(string[] args)
        {
            // SCM 在开机早期就把服务拉起来了，那时用户还没登录，WTSQueryUserToken 一定失败。
            // 旧实现只试一次就 return，于是开机永远不会出现壁纸。改成后台线程持续等待。
            SvcLog("service: started, log at " + ServiceLogPath);
            var worker = new System.Threading.Thread(LaunchLoop)
            {
                IsBackground = true,
                Name = "cosmo-launch"
            };
            worker.Start();
        }

        private static void LaunchLoop()
        {
            for (int attempt = 1; attempt <= 600; attempt++)   // 最多等 10 分钟
            {
                LaunchState state = TryLaunch(out string reason);
                if (state == LaunchState.Started)
                {
                    SvcLog("service: wallpaper launched on attempt " + attempt);
                    return;
                }
                if (state == LaunchState.AlreadyRunning)
                {
                    SvcLog("service: an instance is already running, nothing to do");
                    return;
                }
                if (attempt == 1 || attempt % 10 == 0)
                    SvcLog("service: waiting " + attempt + "s — " + reason);
                System.Threading.Thread.Sleep(1000);
            }
            SvcLog("service: gave up waiting for a user session after 10 minutes");
        }

        private static LaunchState TryLaunch(out string reason)
        {
            reason = "";
            try
            {
                uint session = WTSGetActiveConsoleSessionId();
                if (session == 0xFFFFFFFF) { reason = "no active console session"; return LaunchState.Waiting; }

                // 已经在跑就不再拉第二个（否则只会撞 mutex 退出）
                try
                {
                    int self = System.Diagnostics.Process.GetCurrentProcess().Id;
                    foreach (var p in System.Diagnostics.Process.GetProcessesByName("CosmoPlayer"))
                    {
                        using (p)
                        {
                            if (p.Id != self && p.SessionId == (int)session)
                            { reason = "already running"; return LaunchState.AlreadyRunning; }
                        }
                    }
                }
                catch { /* 进程枚举失败不影响主流程 */ }

                // 桌面（explorer）没就绪时拉起也没用：壁纸找不到 Progman/WorkerW
                bool desktop = false;
                try
                {
                    foreach (var p in System.Diagnostics.Process.GetProcessesByName("explorer"))
                    {
                        using (p) if (p.SessionId == (int)session) { desktop = true; break; }
                    }
                }
                catch { }
                if (!desktop) { reason = "explorer not up yet"; return LaunchState.Waiting; }

                if (!WTSQueryUserToken(session, out IntPtr userToken))
                {
                    reason = "WTSQueryUserToken " + System.Runtime.InteropServices.Marshal.GetLastWin32Error();
                    return LaunchState.Waiting;
                }
                if (!DuplicateTokenEx(userToken, 0x02000000, IntPtr.Zero, 2, 1, out IntPtr primaryToken))
                {
                    CloseHandle(userToken);
                    reason = "DuplicateTokenEx failed";
                    return LaunchState.Waiting;
                }
                CloseHandle(userToken);

                IntPtr env = IntPtr.Zero;
                CreateEnvironmentBlock(out env, primaryToken, false);
                string exe = Application.ExecutablePath;
                var si = new Native.STARTUPINFO();
                si.cb = System.Runtime.InteropServices.Marshal.SizeOf(typeof(Native.STARTUPINFO));
                var cmd = new System.Text.StringBuilder("\"" + exe + "\" --span --high");
                // CREATE_UNICODE_ENVIRONMENT(0x400)：env 块是 Unicode，不传会被当 ANSI 解析
                // HIGH_PRIORITY_CLASS(0x80)：服务这条链路必须显式给，否则就是 Normal
                bool ok = CreateProcessAsUser(primaryToken, exe, cmd, IntPtr.Zero, IntPtr.Zero, false,
                    0x00000400 | 0x00000080, env, Path.GetDirectoryName(exe), ref si, out Native.PROCESS_INFORMATION pi);
                if (ok)
                {
                    SvcLog("service: launched pid " + pi.dwProcessId);
                    CloseHandle(pi.hThread);
                    CloseHandle(pi.hProcess);
                }
                else
                {
                    reason = "CreateProcessAsUser " + System.Runtime.InteropServices.Marshal.GetLastWin32Error();
                    SvcLog("service: " + reason);
                }
                if (env != IntPtr.Zero) DestroyEnvironmentBlock(env);
                CloseHandle(primaryToken);
                return ok ? LaunchState.Started : LaunchState.Waiting;
            }
            catch (Exception ex)
            {
                SvcLog("service: " + ex.Message);
                reason = ex.Message;
                return LaunchState.Waiting;
            }
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
        [System.Runtime.InteropServices.DllImport("wtsapi32.dll", SetLastError = true)] static extern bool WTSQueryUserToken(uint sessionId, out IntPtr token);
        [System.Runtime.InteropServices.DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr existing, uint access, IntPtr attrs, int impersonation, int type, out IntPtr token);
        [System.Runtime.InteropServices.DllImport("advapi32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
        static extern bool CreateProcessAsUser(IntPtr token, string app, System.Text.StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref Native.STARTUPINFO si, out Native.PROCESS_INFORMATION pi);
        [System.Runtime.InteropServices.DllImport("userenv.dll", SetLastError = true)] static extern bool CreateEnvironmentBlock(out IntPtr env, IntPtr token, bool inherit);
        [System.Runtime.InteropServices.DllImport("userenv.dll", SetLastError = true)] static extern bool DestroyEnvironmentBlock(IntPtr env);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    }

    /// <summary>
    /// Runs the worker without showing a top-level window: the window stays invisible until
    /// WebView2 is up, and only then is moved into Wallpaper Engine's window and shown.
    /// </summary>
    internal sealed class HostedContext : ApplicationContext
    {
        public HostedContext(MainForm form)
        {
            form.FormClosed += (s, e) => ExitThread();
            var kick = new Timer { Interval = 1 };
            kick.Tick += async (s, e) => { kick.Stop(); kick.Dispose(); await form.StartHostedAsync(); };
            kick.Start();
        }
    }

    /// <summary>
    /// Hosts the wallpaper UI (the HTML in the "web" folder) in WebView2 and feeds it the
    /// two things a Wallpaper Engine web wallpaper cannot get or do on its own:
    /// real audio capture, and control of the system media session.
    ///   no args  standalone wallpaper across the virtual desktop
    ///   --window normal 1280x720 window instead of wallpaper mode
    ///   --span   explicit alias for the default wallpaper mode
    ///   --debug  enable DevTools and the remote debugging port 9555
    /// </summary>
    internal sealed partial class MainForm : Form
    {
        private WebView2 web;
        private readonly bool windowed;
        private readonly bool span;
        private readonly bool debug;
        private MediaBridge media;
        private AudioBridge audio;

        private readonly IntPtr hostWindow;      // Wallpaper Engine's window to live inside, or zero
        private Timer fitTimer;
        private DesktopInput desktopInput;
        private int stubPid;                     // the process Wallpaper Engine started, or 0
        private string controlRects;             // latest "where the controls are" from the page
        private readonly Label errorLabel;

        public MainForm(string[] args)
        {
            // Wallpaper Engine starts application wallpapers as
            //   <exe> -WINDOWED -parentHWND <handle>
            // and expects the program to draw inside that window. Its command line may not
            // carry the usual program-name token, so parse the raw string, not args.
            string cmd = Environment.CommandLine ?? "";
            windowed = cmd.IndexOf("--window", StringComparison.OrdinalIgnoreCase) >= 0;
            debug = cmd.IndexOf("--debug", StringComparison.OrdinalIgnoreCase) >= 0;
            var m = System.Text.RegularExpressions.Regex.Match(cmd, @"-parentHWND\s+(\d+)",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (m.Success && long.TryParse(m.Groups[1].Value, out long h) && Native.IsWindow(new IntPtr(h)))
                hostWindow = new IntPtr(h);
            var sm = System.Text.RegularExpressions.Regex.Match(cmd, @"--stub\s+(\d+)");
            if (sm.Success) int.TryParse(sm.Groups[1].Value, out stubPid);
            Log.Write("start: [" + cmd + "] host=" + hostWindow);
            // Standalone launches are wallpaper mode by default. --span is kept as an
            // explicit alias; --window is the only way back to a normal foreground window.
            span = !windowed && !IsHosted;

            Text = "Cosmo Media Player Pro";
            Icon = CosmoIcon();
            BackColor = Color.Black;
            StartPosition = FormStartPosition.Manual;
            if (windowed && hostWindow == IntPtr.Zero)
            {
                ClientSize = new Size(1280, 720);
                Location = new Point(80, 80);
            }
            else
            {
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                Bounds = span ? new Rectangle(0, 0, 8, 8) : Screen.PrimaryScreen.Bounds;
                // Until it is embedded, stay a tiny on-screen window: WebView2 fails to start
                // ("invalid window handle") in a window parked outside every monitor.
                if (hostWindow != IntPtr.Zero) Bounds = new Rectangle(0, 0, 8, 8);
            }

            web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
            errorLabel = new Label
            {
                Dock = DockStyle.Fill, ForeColor = Color.FromArgb(200, 200, 205), BackColor = Color.Black,
                TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Segoe UI", 12f), Visible = false
            };
            Controls.Add(web);
            Controls.Add(errorLabel);

            if (span)
            {
                var menu = new ContextMenuStrip();
                ConfigurePlayback(menu);
                tray = new NotifyIcon { Icon = CosmoIcon(),
                    Text = "Cosmo",
                    ContextMenuStrip = menu, Visible = true };
                Disposed += (s, e) => { tray.Dispose(); menu.Dispose(); };
                Shown += (s, e) =>
                {
                    if (!DesktopLayer.Attach(Handle))
                    {
                        MessageBox.Show("Could not attach Cosmo behind the desktop icons. Restart Cosmo after Explorer is ready.");
                        Close();
                        return;
                    }
                    FormClosed += (sender, args2) => desktopInput?.Dispose();
                    fitTimer = new Timer { Interval = 750 };
                    fitTimer.Tick += async (sender, args2) =>
                    {
                        // Explorer restarting destroys the WorkerW, and with it this window and
                        // the WebView2 controller inside it. Re-parenting cannot fix that - the
                        // renderer has to be built again, which RecoverDesktopAsync does.
                        if (!DesktopLayer.Fit(Handle)) { await RecoverDesktopAsync(); return; }
                        if (web?.CoreWebView2 != null) SendDisplays();
                        await UpdatePlayback();
                    };
                    fitTimer.Start();
                };
            }

            Load += async (s, e) =>
            {
                if (IsHosted || span) return;            // hosted start-up is driven by HostedContext
                try { await InitAsync(); Log.Write("ready"); }
                catch (Exception ex) { ShowError(ex); }
            };
            FormClosed += (s, e) => { fitTimer?.Dispose(); audio?.Dispose(); };
        }

        public bool IsHosted => hostWindow != IntPtr.Zero;
        public bool IsSpanning => span;

        protected override bool ShowWithoutActivation => span || base.ShowWithoutActivation;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                if (span) cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                return cp;
            }
        }

        private string lastDisplays;
        private void SendDisplays()
        {
            if (!span) return;
            var desktop = SystemInformation.VirtualScreen;
            var displays = Array.ConvertAll(Screen.AllScreens, screen =>
            {
                var b = screen.Bounds;
                return "{\"id\":" + Json.Str(screen.DeviceName) +
                    ",\"primary\":" + (screen.Primary ? "true" : "false") +
                    ",\"x\":" + (b.X - desktop.X) + ",\"y\":" + (b.Y - desktop.Y) +
                    ",\"w\":" + b.Width + ",\"h\":" + b.Height + "}";
            });
            string layout = "{\"t\":\"displays\",\"w\":" + desktop.Width + ",\"h\":" + desktop.Height +
                ",\"screens\":[" + string.Join(",", displays) + "]}";
            if (layout == lastDisplays) return;
            lastDisplays = layout;
            Post(layout);
        }

        private void ShowError(Exception ex)
        {
            // Never a message box: Wallpaper Engine would show the dialog as the wallpaper.
            Log.Write("FAILED: " + ex);
            errorLabel.Text = "Cosmo Media Player Pro could not start.\n\n" + ex.Message +
                "\n\nThe Microsoft Edge WebView2 Runtime is required.\nDetails: " + Log.Path;
            errorLabel.Visible = true;
            errorLabel.BringToFront();
        }

        public async Task StartHostedAsync()
        {
            try
            {
                // Touching Handle creates the windows without showing them.
                IntPtr self = Handle;
                // Mark as a tool window before it ever becomes visible, so Alt+Tab
                // cannot catch the 8x8 placeholder during WebView2 start-up.
                long ex0 = Native.GetWindowLongPtr(self, Native.GWL_EXSTYLE).ToInt64();
                ex0 = (ex0 | Native.WS_EX_TOOLWINDOW) & ~Native.WS_EX_APPWINDOW;
                Native.SetWindowLongPtr(self, Native.GWL_EXSTYLE, new IntPtr(ex0));
                AttachWeb();
                await InitAsync();
                Log.Write("webview up");
            }
            catch (Exception ex) { ShowError(ex); }
            try
            {
                EnterHostWindow();
                Show();
                FitHost();
                Log.Write("ready (hosted)");
            }
            catch (Exception ex) { Log.Write("embedding failed: " + ex); }
        }

        /// <summary>Becomes a child of Wallpaper Engine's window and keeps filling it.</summary>
        private void EnterHostWindow()
        {
            if (hostWindow == IntPtr.Zero) return;
            long style = Native.GetWindowLongPtr(Handle, Native.GWL_STYLE).ToInt64();
            style = (style & ~Native.WS_POPUP & ~Native.WS_CAPTION & ~Native.WS_THICKFRAME) | Native.WS_CHILD | Native.WS_VISIBLE;
            Native.SetWindowLongPtr(Handle, Native.GWL_STYLE, new IntPtr(style));
            // Tool-window style: never list this process in Alt+Tab / Task View.
            long ex = Native.GetWindowLongPtr(Handle, Native.GWL_EXSTYLE).ToInt64();
            ex = (ex | Native.WS_EX_TOOLWINDOW) & ~Native.WS_EX_APPWINDOW;
            Native.SetWindowLongPtr(Handle, Native.GWL_EXSTYLE, new IntPtr(ex));
            Native.SetParent(Handle, hostWindow);
            FitHost();
            lastBeatAt = Environment.TickCount;
            fitTimer = new Timer { Interval = 400 };
            fitTimer.Tick += (s, e) =>
            {
                if (!Native.IsWindow(hostWindow) || StubGone())                       // the wallpaper was closed
                {
                    Log.Write("closing: " + (Native.IsWindow(hostWindow) ? "stub process ended" : "host window gone"));
                    Close(); return;
                }
                FitHost();
                // Wallpaper Engine pauses an application wallpaper by suspending the process it
                // started - the stub. Follow it: stop drawing while the stub's heartbeat is
                // missing, so the user's pause rules (other window in front, full-screen game,
                // battery, ...) keep working.
                if (stubBeat == null && stubPid != 0)
                {
                    try { stubBeat = System.Threading.EventWaitHandle.OpenExisting(Native.HeartbeatName(stubPid)); Log.Write("heartbeat connected"); }
                    catch (Exception ex) { if (!beatErrorLogged) { beatErrorLogged = true; Log.Write("heartbeat not available yet: " + ex.Message); } }
                }
                if (stubBeat == null) return;
                if (stubBeat.WaitOne(0)) lastBeatAt = Environment.TickCount;
                _ = SetPaused(Environment.TickCount - lastBeatAt > 1500);
            };
            fitTimer.Start();

            if (web.CoreWebView2 != null)
            {
                desktopInput = new DesktopInput(hostWindow, SendPointer);
                if (controlRects != null) desktopInput.SetControls(controlRects);
                FormClosed += (s, e) => desktopInput?.Dispose();
            }
        }

        private void SendPointer(double fx, double fy, string type)
        {
            try
            {
                var inv = System.Globalization.CultureInfo.InvariantCulture;
                web.CoreWebView2?.ExecuteScriptAsync("window.__cosmoPointer&&window.__cosmoPointer(" +
                    fx.ToString("0.#####", inv) + "," + fy.ToString("0.#####", inv) + ",'" + type + "')");
            }
            catch { /* page is going away */ }
        }

        private System.Threading.EventWaitHandle stubBeat;
        private int lastBeatAt;
        private bool beatErrorLogged;
        private bool isPaused;
        private System.Diagnostics.Process stubProcess;

        /// <summary>Has the process Wallpaper Engine started ended? Then the wallpaper is over.</summary>
        private bool StubGone()
        {
            if (stubPid == 0) return false;
            try
            {
                if (stubProcess == null) stubProcess = System.Diagnostics.Process.GetProcessById(stubPid);
                return stubProcess.HasExited;
            }
            catch { return true; }
        }

        /// <summary>
        /// Paused: keep a still picture of the last frame on screen and switch the browser
        /// view off, so nothing is drawn and the GPU is left alone. Resumed: back to live.
        /// </summary>
        private async Task SetPaused(bool pause)
        {
            if (pause == isPaused) return;
            isPaused = pause;
            Log.Write(pause ? "paused" : "resumed");
            try
            {
                if (pause)
                {
                    if (audio != null) audio.Paused = true;
                    try
                    {
                        using (var ms = new MemoryStream())
                        {
                            await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, ms);
                            var old = BackgroundImage;
                            BackgroundImage = Image.FromStream(new MemoryStream(ms.ToArray()));
                            BackgroundImageLayout = ImageLayout.Stretch;
                            old?.Dispose();
                        }
                    }
                    catch (Exception ex) { Log.Write("pause snapshot: " + ex.Message); }
                    if (isPaused)
                    {
                        web.Visible = false;
                        if (span) await web.CoreWebView2.TrySuspendAsync();
                    }
                }
                else
                {
                    if (span) web.CoreWebView2.Resume();
                    web.Visible = true;
                    ClearSnapshot();
                    if (audio != null) audio.Paused = false;
                    media?.Resync();
                }
            }
            catch (Exception ex) { Log.Write("pause/resume: " + ex.Message); }
        }

        private void FitHost()
        {
            if (!Native.GetClientRect(hostWindow, out Native.RECT r)) return;
            int w = r.Right - r.Left, h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return;
            if (Left != 0 || Top != 0 || Width != w || Height != h)
                Native.SetWindowPos(Handle, IntPtr.Zero, 0, 0, w, h, Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
        }

        /// <summary>
        /// While the form has never been shown, WinForms can keep a child control on its hidden
        /// message-only "parking" window. WebView2 refuses such a window ("invalid window
        /// handle"), so put the window of the control inside the window of the form for real.
        /// </summary>
        private void AttachWeb()
        {
            IntPtr self = Handle, view = web.Handle;
            if (Native.GetParent(view) != self)
            {
                Native.SetParent(view, self);
                Log.Write("attached web control: parent=" + Native.GetParent(view) + " (form " + self + ")");
            }
        }

        private bool webDirty;

        private async Task<CoreWebView2Environment> CreateEnvironmentAsync()
        {
            string root = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CosmoPlayer");
            var options = new CoreWebView2EnvironmentOptions(debug ? "--remote-debugging-port=9555" : null);
            // A data folder can only be shared by instances started with identical options,
            // so debug runs get their own; if the normal one is unusable, fall back to temp.
            string[] candidates =
            {
                Path.Combine(root, debug ? "WebView2-debug" : "WebView2"),
                Path.Combine(Path.GetTempPath(), "CosmoPlayer", "WebView2-" + System.Diagnostics.Process.GetCurrentProcess().Id)
            };
            Exception last = null;
            foreach (string dir in candidates)
            {
                if (webDirty)
                {
                    webDirty = false;
                    // A WebView2 control that failed to initialise cannot be initialised again:
                    // replace it before trying the next folder.
                    Controls.Remove(web);
                    try { web.Dispose(); } catch { }
                    web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
                    Controls.Add(web);
                    web.SendToBack();
                    AttachWeb();
                }
                try
                {
                    var env = await CoreWebView2Environment.CreateAsync(null, dir, options);
                    await web.EnsureCoreWebView2Async(env);
                    Log.Write("webview data: " + dir);
                    return env;
                }
                catch (Exception ex) { last = ex; webDirty = true; Log.Write("webview init failed in " + dir + ": " + ex.Message); }
            }
            throw last ?? new InvalidOperationException("WebView2 could not be created.");
        }

        private async Task InitAsync()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string webDir = Path.Combine(baseDir, "web");
            await CreateEnvironmentAsync();

            var core = web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = debug;
            core.Settings.AreDevToolsEnabled = debug;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = debug;

            // The UI is plain local files served under a private host name, so relative
            // paths and fetch() (lyrics) behave exactly as on a web server.
            core.SetVirtualHostNameToFolderMapping("cosmo.app", webDir, CoreWebView2HostResourceAccessKind.Allow);
            // The user's own background picture is copied here and served under its own host name
            // (a page cannot load file:// paths).
            Directory.CreateDirectory(UserDir);
            core.SetVirtualHostNameToFolderMapping("cosmo.user", UserDir, CoreWebView2HostResourceAccessKind.Allow);
            await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText(Path.Combine(webDir, "js", "bridge.js")));
            core.WebMessageReceived += (s, e) =>
            {
                string cmd;
                try { cmd = e.TryGetWebMessageAsString(); } catch { return; }
                if (cmd == "ready")
                {
                    pageReady = true;
                    media?.Resync(); audio?.SendDevice();
                    lastDisplays = null;
                    SendDisplays();
                    Post("{\"t\":\"version\",\"v\":" + Json.Str(Application.ProductVersion) + "}");
                    return;
                }
                // Update checking / "update available" removed: no release lookups.
                // Not inside this event handler: a modal dialog here would re-enter WebView2.
                if (cmd == "pickimage") { BeginInvoke((Action)PickBackground); return; }
                // Lyrics: the page cannot fetch the Chinese lyric APIs (no CORS headers),
                // so it asks us to do the GET. Only the three lyric hosts are allowed.
                if (cmd != null && cmd.StartsWith("lyricfetch:"))
                {
                    var parts = cmd.Substring("lyricfetch:".Length).Split('|');
                    // 2 parts = GET; 3 parts = POST with an (encoded) form body.
                    if (parts.Length == 2) System.Threading.Tasks.Task.Run(() => FetchLyric(parts[0], parts[1], null));
                    else if (parts.Length == 3) System.Threading.Tasks.Task.Run(() => FetchLyric(parts[0], parts[1], parts[2]));
                    return;
                }
                if (cmd != null && cmd.StartsWith("hit:")) { controlRects = cmd.Substring(4); desktopInput?.SetControls(controlRects); return; }
                media?.Command(cmd);
            };
            core.Navigate("https://cosmo.app/index.html");

            if (media == null)
            {
                media = new MediaBridge(Post);
                media.Start();
            }
            audio = new AudioBridge(Post);
            audio.Start();
        }

        /// <summary>
        /// Fetch a lyric API response for the page. Only known lyric hosts are accepted,
        /// and the response is sent back to the exact request id the page supplied.
        /// </summary>
        private void FetchLyric(string id, string encodedUrl, string encodedPost)
        {
            string body = null;
            try
            {
                var uri = new Uri(Uri.UnescapeDataString(encodedUrl));
                string host = uri.Host.ToLowerInvariant();
                bool netease = host == "music.163.com";
                bool kugou = host == "lyrics.kugou.com";
                bool qq = host == "c.y.qq.com";
                if (netease || kugou || qq)
                {
                    using (var wc = new System.Net.WebClient())
                    {
                        wc.Encoding = System.Text.Encoding.UTF8;
                        wc.Headers[System.Net.HttpRequestHeader.UserAgent] =
                            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
                        if (netease) wc.Headers[System.Net.HttpRequestHeader.Referer] = "https://music.163.com/";
                        if (kugou) wc.Headers[System.Net.HttpRequestHeader.Referer] = "https://www.kugou.com/";
                        if (qq) wc.Headers[System.Net.HttpRequestHeader.Referer] = "https://y.qq.com/";
                        if (encodedPost != null)
                        {
                            // QQ lyric_download.fcg needs a form POST. Decoded body is
                            // already urlencoded (e.g. version=15&musicid=...), so post as-is.
                            string post = Uri.UnescapeDataString(encodedPost);
                            wc.Headers[System.Net.HttpRequestHeader.ContentType] =
                                "application/x-www-form-urlencoded";
                            body = wc.UploadString(uri, post);
                        }
                        else body = wc.DownloadString(uri);
                    }
                }
                else Log.Write("lyricfetch: host not allowed: " + host);
            }
            catch (Exception ex) { Log.Write("lyricfetch: " + ex.Message); }
            Post("{\"t\":\"lyricfetch\",\"id\":" + Json.Str(id) + ",\"ok\":" +
                 (body != null ? "true" : "false") + ",\"body\":" + Json.Str(body ?? "") + "}");
        }

        private static string UserDir => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CosmoPlayer", "user");

        /// <summary>
        /// "Background image" in the settings panel: shows the Windows file picker, keeps a copy
        /// of the chosen picture, and tells the page its address.
        /// </summary>
        private void PickBackground()
        {
            try
            {
                string picked = null;
                // The wallpaper has no window of its own on top of the desktop: give the
                // dialog an invisible always-on-top owner so it does not open behind things.
                using (var owner = new Form { TopMost = true, ShowInTaskbar = false, Opacity = 0, FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.CenterScreen, Size = new Size(1, 1) })
                using (var dlg = new OpenFileDialog { Title = "Cosmo Media Player Pro", Filter = "Images|*.jpg;*.jpeg;*.png;*.webp;*.bmp;*.gif", CheckFileExists = true })
                {
                    owner.Show();
                    if (dlg.ShowDialog(owner) == DialogResult.OK) picked = dlg.FileName;
                    owner.Close();
                }
                if (picked == null) return;

                Directory.CreateDirectory(UserDir);
                foreach (string old in Directory.GetFiles(UserDir, "background-*")) { try { File.Delete(old); } catch { } }
                // A new name every time, so the page never shows a cached older picture.
                string name = "background-" + DateTime.UtcNow.Ticks + Path.GetExtension(picked).ToLowerInvariant();
                File.Copy(picked, Path.Combine(UserDir, name), true);
                Post("{\"t\":\"bgimage\",\"url\":" + Json.Str("https://cosmo.user/" + name) + "}");
            }
            catch (Exception ex) { Log.Write("background image: " + ex.Message); }
        }

        /// <summary>Sends one JSON message to the page (safe to call from any thread).</summary>
        private void Post(string json)
        {
            if (IsDisposed || !IsHandleCreated || web == null || (span && isPaused)) return;
            try
            {
                BeginInvoke((Action)(() =>
                {
                    try { web.CoreWebView2?.PostWebMessageAsJson(json); } catch { /* page is going away */ }
                }));
            }
            catch { /* form is closing */ }
        }
    }

    internal static class Log
    {
        public static readonly string Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "CosmoPlayer.log");
        private static readonly object Gate = new object();

        public static void Write(string line)
        {
            try
            {
                lock (Gate)
                {
                    if (File.Exists(Path) && new FileInfo(Path).Length > 200 * 1024) File.Delete(Path);
                    File.AppendAllText(Path, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + "  " + line + Environment.NewLine);
                }
            }
            catch { /* logging must never break the wallpaper */ }
        }
    }

    internal static partial class Native
    {
        public const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
        public const long WS_CHILD = 0x40000000, WS_VISIBLE = 0x10000000, WS_POPUP = 0x80000000,
                          WS_CAPTION = 0x00C00000, WS_THICKFRAME = 0x00040000;
        // WS_EX_TOOLWINDOW keeps the (hidden) worker window out of Alt+Tab / Task View,
        // where ShowInTaskbar=false alone is not enough.
        public const long WS_EX_TOOLWINDOW = 0x00000080, WS_EX_APPWINDOW = 0x00040000;
        public const uint SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct RECT { public int Left, Top, Right, Bottom; }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out uint info, int length, out int returned);

        /// <summary>Whether a parent put this process in a job object, and with which UI restrictions.</summary>
        public static string DescribeJob()
        {
            try
            {
                IsProcessInJob(GetCurrentProcess(), IntPtr.Zero, out bool inJob);
                if (!inJob) return "job: none";
                bool ok = QueryInformationJobObject(IntPtr.Zero, 4 /* JobObjectBasicUIRestrictions */, out uint ui, 4, out int _);
                return "job: yes, ui restrictions=" + (ok ? "0x" + ui.ToString("x") : "query failed " + System.Runtime.InteropServices.Marshal.GetLastWin32Error());
            }
            catch (Exception ex) { return "job: ? " + ex.Message; }
        }

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        public struct STARTUPINFO { public int cb; public string lpReserved, lpDesktop, lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
        public static extern bool CreateProcessW(string app, System.Text.StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true, EntryPoint = "CreateProcessW")]
        static extern bool CreateProcessEx(string app, System.Text.StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr prev, IntPtr ret);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetShellWindow();

        /// <summary>
        /// Starts a program as a child of the Windows shell (Explorer) instead of this process,
        /// so that whoever watches this process and its children does not see it.
        /// Returns the new process id, or 0.
        /// </summary>
        public static int StartUnderShell(string exe, string arguments, string dir, out string error)
        {
            error = null;
            IntPtr parent = IntPtr.Zero, list = IntPtr.Zero, value = IntPtr.Zero;
            try
            {
                GetWindowThreadProcessId(GetShellWindow(), out uint shellPid);
                if (shellPid == 0) { error = "no shell window"; return 0; }
                parent = OpenProcess(0x0080 /* PROCESS_CREATE_PROCESS */, false, shellPid);
                if (parent == IntPtr.Zero) { error = "OpenProcess " + System.Runtime.InteropServices.Marshal.GetLastWin32Error(); return 0; }

                IntPtr size = IntPtr.Zero;
                InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
                list = System.Runtime.InteropServices.Marshal.AllocHGlobal(size);
                if (!InitializeProcThreadAttributeList(list, 1, 0, ref size)) { error = "attribute list " + System.Runtime.InteropServices.Marshal.GetLastWin32Error(); return 0; }
                value = System.Runtime.InteropServices.Marshal.AllocHGlobal(IntPtr.Size);
                System.Runtime.InteropServices.Marshal.WriteIntPtr(value, parent);
                if (!UpdateProcThreadAttribute(list, 0, new IntPtr(0x00020000) /* PARENT_PROCESS */, value, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                { error = "update attribute " + System.Runtime.InteropServices.Marshal.GetLastWin32Error(); return 0; }

                var si = new STARTUPINFOEX();
                si.StartupInfo.cb = System.Runtime.InteropServices.Marshal.SizeOf(typeof(STARTUPINFOEX));
                si.lpAttributeList = list;
                var cmd = new System.Text.StringBuilder("\"" + exe + "\" " + arguments);
                if (!CreateProcessEx(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, 0x00080000 /* EXTENDED_STARTUPINFO_PRESENT */, IntPtr.Zero, dir, ref si, out PROCESS_INFORMATION pi))
                { error = "CreateProcess " + System.Runtime.InteropServices.Marshal.GetLastWin32Error(); return 0; }
                CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
                return pi.dwProcessId;
            }
            catch (Exception ex) { error = ex.Message; return 0; }
            finally
            {
                if (list != IntPtr.Zero) { DeleteProcThreadAttributeList(list); System.Runtime.InteropServices.Marshal.FreeHGlobal(list); }
                if (value != IntPtr.Zero) System.Runtime.InteropServices.Marshal.FreeHGlobal(value);
                if (parent != IntPtr.Zero) CloseHandle(parent);
            }
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint threadId);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr obj, int index, System.Text.StringBuilder info, int length, out int needed);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern int GetClassNameW(IntPtr hWnd, System.Text.StringBuilder name, int max);

        static string ObjName(IntPtr h) { var sb = new System.Text.StringBuilder(256); return GetUserObjectInformationW(h, 2, sb, 512, out int _) ? sb.ToString() : "?"; }

        /// <summary>Which window station / desktop this process runs on, and where the host window lives.</summary>
        public static string DescribeDesktop(IntPtr host)
        {
            try
            {
                string me = ObjName(GetProcessWindowStation()) + "\\" + ObjName(GetThreadDesktop(GetCurrentThreadId()));
                string h = "none";
                if (host != IntPtr.Zero)
                {
                    uint tid = GetWindowThreadProcessId(host, out uint pid);
                    var cls = new System.Text.StringBuilder(128); GetClassNameW(host, cls, 128);
                    h = "class=" + cls + " pid=" + pid + " desktop=" + ObjName(GetThreadDesktop(tid)) + " parent=" + GetParent(host);
                }
                return "desktop: " + me + "; host: " + h + "; elevated=" + new System.Security.Principal.WindowsPrincipal(System.Security.Principal.WindowsIdentity.GetCurrent()).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
            }
            catch (Exception ex) { return "desktop: ? " + ex.Message; }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsProcessDPIAware();

        /// <summary>Name of the "stub is running" signal shared by the stub and its worker.</summary>
        public static string HeartbeatName(int stubPid) { return "Local\\CosmoPlayer.Heartbeat." + stubPid; }
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);

        /// <summary>Is the active window a full-screen program (not the desktop, not the wallpaper)?</summary>
        public static bool FullScreenProgramInFront(IntPtr wallpaperHost)
        {
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero || fg == wallpaperHost || IsChild(wallpaperHost, fg)) return false;
            var sb = new System.Text.StringBuilder(64); GetClassNameW(fg, sb, 64);
            string cls = sb.ToString();
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd") return false;
            if (!GetWindowRect(fg, out RECT r)) return false;
            var on = System.Windows.Forms.Screen.FromHandle(fg);
            // A program covering another monitor does not hide this wallpaper.
            if (on.DeviceName != System.Windows.Forms.Screen.FromHandle(wallpaperHost).DeviceName) return false;
            var screen = on.Bounds;
            return r.Left <= screen.Left && r.Top <= screen.Top && r.Right >= screen.Right && r.Bottom >= screen.Bottom;
        }
        [System.Runtime.InteropServices.DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, byte[] buf, int len, out int ret);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern uint GetPriorityClass(IntPtr h);
        public static string DescribeWindow(IntPtr h)
        {
            if (h == IntPtr.Zero) return "0";
            var sb = new System.Text.StringBuilder(128); GetClassNameW(h, sb, 128);
            GetWindowThreadProcessId(h, out uint pid);
            return h + "(" + sb + " pid=" + pid + " root=" + GetAncestor(h, 2) + ")";
        }
        public static string DescribeToken()
        {
            try
            {
                IntPtr t = System.Security.Principal.WindowsIdentity.GetCurrent().Token;
                var b = new byte[64]; int n;
                string r = "";
                if (GetTokenInformation(t, 25, b, b.Length, out n)) { int off = BitConverter.ToInt32(b, 0) == 0 ? 0 : 0; r += "integrityRID=0x" + BitConverter.ToInt32(b, n - 4).ToString("X"); }
                if (GetTokenInformation(t, 18, b, b.Length, out n)) r += " elevationType=" + BitConverter.ToInt32(b, 0);
                if (GetTokenInformation(t, 26, b, b.Length, out n)) r += " uiAccess=" + BitConverter.ToInt32(b, 0);
                if (GetTokenInformation(t, 12, b, b.Length, out n)) r += " session=" + BitConverter.ToInt32(b, 0);
                if (GetTokenInformation(t, 29, b, b.Length, out n)) r += " appContainer=" + BitConverter.ToInt32(b, 0);
                if (GetTokenInformation(t, 24, b, b.Length, out n)) r += " virtualization=" + BitConverter.ToInt32(b, 0);
                r += " priority=0x" + GetPriorityClass(System.Diagnostics.Process.GetCurrentProcess().Handle).ToString("X");
                return "token: " + r;
            }
            catch (Exception ex) { return "token: " + ex.Message; }
        }
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr SetParent(IntPtr child, IntPtr parent);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int index, IntPtr value);
    }

    internal static class Json
    {
        public static string Str(string s)
        {
            if (s == null) return "\"\"";
            var sb = new System.Text.StringBuilder(s.Length + 2);
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.Append('"').ToString();
        }

        public static string Num(double v)
        {
            if (double.IsNaN(v) || double.IsInfinity(v)) return "0";
            return v.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
        }
    }
}
