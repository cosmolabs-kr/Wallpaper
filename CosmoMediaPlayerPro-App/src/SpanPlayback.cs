using System.Collections.Generic;
using System.Linq;
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.WinForms;

namespace CosmoPlayer
{
    internal enum Playback { Run, Pause, PauseAll, Stop }

    internal sealed partial class MainForm
    {
        private NotifyIcon tray;
        private readonly Dictionary<string, Playback[]> rules = new Dictionary<string, Playback[]>();
        private readonly Playback[] defaults = { Playback.Pause, Playback.Stop, Playback.Pause };
        private string candidate, current;
        private bool changing, pageReady;
        private readonly Dictionary<string, Bitmap> frozen = new Dictionary<string, Bitmap>();
        private bool firstFrame = true;
        private Form debugSettings;
        private static int iconOpacity = 30;
        private static string RulesPath => Path.Combine(UserDir, "span-playback.txt");
        private static string SettingsPath => Path.Combine(UserDir, "span-settings.txt");
        private static Icon CosmoIcon()
        {
            try
            {
                string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.ico");
                return File.Exists(path) ? new Icon(path) : SystemIcons.Application;
            }
            catch { return SystemIcons.Application; }
        }

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate void NativeIntCallback(int value);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate void NativeModeCallback(int screen, int kind, int mode);

        [DllImport("CosmoIconAlpha.dll", EntryPoint = "SetIconAlpha", CallingConvention = CallingConvention.StdCall)]
        private static extern void ZufySetDesktopIconOpacity(int percent);

        [DllImport("CosmoIconAlpha.dll", EntryPoint = "RestoreIconAlpha", CallingConvention = CallingConvention.StdCall)]
        private static extern void ZufyRestoreDesktopIconOpacity();

        // Stateless re-apply, same as WE's per-tick refresh: a new DefView after an
        // explorer restart gets the layered style back without any extra plumbing.
        [DllImport("CosmoIconAlpha.dll", EntryPoint = "TickIconAlpha", CallingConvention = CallingConvention.StdCall)]
        private static extern bool TickDesktopIconOpacity();


        [DllImport("CosmoSettingsZufy.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Unicode)]
        private static extern void ShowCosmoSettings(
            int opacity, int autostart,
            string screens, int[] modes, int screenCount,
            NativeIntCallback onOpacity, NativeIntCallback onAutostart,
            NativeModeCallback onMode,
            NativeIntCallback onExit, int serviceInstalled,
            NativeIntCallback onInstallService, NativeIntCallback onUninstallService,
            string iconPath);

        private static NativeIntCallback zufyOpacity, zufyAutostart, zufyExit, zufyInstallService, zufyUninstallService;
        private static NativeModeCallback zufyMode;

        private bool OpenZufySettings()
        {
            try
            {
                var screens = Screen.AllScreens;
                string names = string.Join("\n", screens.Select(s => s.DeviceName));
                int[] modes = new int[screens.Length * 3];
                for (int i = 0; i < screens.Length; i++)
                    for (int k = 0; k < 3; k++)
                        modes[i * 3 + k] = (int)Rules(screens[i])[k];

                bool closeAfter = false;
                zufyOpacity = v => { iconOpacity = Math.Max(0, Math.Min(100, v)); ApplyDesktopIconOpacity(iconOpacity); SaveSpanSettings(); };
                zufyAutostart = v =>
                {
                    if (v != 0) SetAutostart(true, AutostartHighPriority());
                    else { SetAutostart(false); StartServiceInstaller.UninstallInteractive(); }
                };
                zufyMode = (screen, kind, mode) =>
                {
                    if (screen >= 0 && screen < screens.Length && kind >= 0 && kind < 3 && mode >= 0 && mode < 4)
                    {
                        Rules(screens[screen])[kind] = (Playback)mode;
                        SaveRules();
                    }
                };
                zufyExit = v => { closeAfter = v != 0; };
                zufyInstallService = v => EnableHighPriority();
                zufyUninstallService = v => DisableHighPriority();

                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.ico");
                ShowCosmoSettings(iconOpacity, AutostartEnabled() ? 1 : 0,
                    names, modes, screens.Length, zufyOpacity, zufyAutostart,
                    zufyMode, zufyExit, ServiceInstalled() ? 1 : 0,
                    zufyInstallService, zufyUninstallService, iconPath);
                if (closeAfter) Close();
                return true;
            }
            catch (DllNotFoundException) { return false; }
            catch (EntryPointNotFoundException) { return false; }
        }

        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunName = "CosmoPlayerSpan";
        private static string LabelFor(string en, string es, string zh = null)
        {
            string lang = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
            if (lang == "zh") return zh ?? en;
            return lang == "es" ? es : en;
        }

        private string Caption(Playback mode) => mode == Playback.Stop ? LabelFor("Stop all", "Detener todo", "全部停止") :
            mode == Playback.PauseAll ? LabelFor("Pause all", "Pausar todo", "全部暂停") :
            mode == Playback.Pause ? LabelFor("Pause", "Pausar", "暂停此屏") :
            LabelFor("Keep running", "Seguir animando", "继续运行");

        private static string StartupCommand(bool highPriority)
        {
            string exe = "\"" + Application.ExecutablePath + "\"";
            if (!highPriority) return exe + " --span";
            // start /high 实测有效（目标进程 class=HIGH）；--high 让进程自己知道要开渲染进程提权
            return "cmd.exe /c start \"\" /high " + exe + " --span --high";
        }

        private static string StartupValue()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey, false))
                    return key?.GetValue(RunName) as string;
            }
            catch { return null; }
        }

        private static bool AutostartEnabled()
        {
            if (StartServiceInstaller.IsInstalled()) return true;
            string value = StartupValue();
            return value != null && value.IndexOf(Application.ExecutablePath, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool AutostartHighPriority()
        {
            // 服务本身就以 HIGH_PRIORITY_CLASS 拉起，有服务就等于开了高优先级
            if (StartServiceInstaller.IsInstalled()) return true;
            string value = StartupValue();
            return value != null && value.IndexOf("/high", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static void SetAutostart(bool enable, bool highPriority = false)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey, true) ??
                                 Registry.CurrentUser.CreateSubKey(RunKey, true))
                {
                    if (enable) key.SetValue(RunName, StartupCommand(highPriority), RegistryValueKind.String);
                    else key.DeleteValue(RunName, false);
                }
            }
            catch (Exception ex) { Log.Write("autostart: " + ex.Message); }
        }

        /// <summary>
        /// 高优先级：宿主提一档，同时持续把 msedgewebview2 后代也提上来。
        /// WebView2 的子进程不会继承父进程的优先级类（显式 CreateProcess flag 才继承），
        /// 只设宿主对画面没有任何作用 —— 实测宿主 High / renderer 仍是 Normal。
        /// </summary>
        private static void ApplyProcessPriority(bool high)
        {
            try
            {
                System.Diagnostics.Process.GetCurrentProcess().PriorityClass =
                    high ? System.Diagnostics.ProcessPriorityClass.High
                         : System.Diagnostics.ProcessPriorityClass.Normal;
                Log.Write("priority: host = " + (high ? "High" : "Normal"));
            }
            catch (Exception ex) { Log.Write("priority: " + ex.Message); }

            lock (priorityGate)
            {
                priorityPump?.Dispose();
                priorityPump = null;
                if (!high) { BoostRenderers(System.Diagnostics.ProcessPriorityClass.Normal); return; }
                priorityPump = new System.Threading.Timer(
                    state => BoostRenderers(System.Diagnostics.ProcessPriorityClass.AboveNormal),
                    null, 0, 2000);
            }
        }

        private static System.Threading.Timer priorityPump;
        private static readonly object priorityGate = new object();

        private const uint TH32CS_SNAPPROCESS = 0x00000002;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct ProcessEntry
        {
            public uint dwSize, cntUsage, th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID, cntThreads, th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
        }

        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "CloseHandle")] static extern bool CloseSnapshot(IntPtr handle);

        /// <summary>把本进程所有 msedgewebview2 后代设成目标档位。Chromium 会自己改，所以由定时器重申。</summary>
        private static void BoostRenderers(System.Diagnostics.ProcessPriorityClass target)
        {
            IntPtr snapshot = IntPtr.Zero;
            try
            {
                snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
                if (snapshot == IntPtr.Zero || snapshot == new IntPtr(-1)) return;

                var children = new Dictionary<uint, List<uint>>();
                var names = new Dictionary<uint, string>();
                var entry = new ProcessEntry { dwSize = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
                if (!Process32FirstW(snapshot, ref entry)) return;
                do
                {
                    names[entry.th32ProcessID] = entry.szExeFile ?? "";
                    if (!children.TryGetValue(entry.th32ParentProcessID, out var list))
                        children[entry.th32ParentProcessID] = list = new List<uint>();
                    list.Add(entry.th32ProcessID);
                } while (Process32NextW(snapshot, ref entry));

                var queue = new Queue<uint>();
                var seen = new HashSet<uint>();
                queue.Enqueue((uint)System.Diagnostics.Process.GetCurrentProcess().Id);
                int changed = 0;
                while (queue.Count > 0)
                {
                    if (!children.TryGetValue(queue.Dequeue(), out var kids)) continue;
                    foreach (uint child in kids)
                    {
                        if (!seen.Add(child)) continue;
                        queue.Enqueue(child);
                        names.TryGetValue(child, out string name);
                        if (name == null || name.IndexOf("msedgewebview2", StringComparison.OrdinalIgnoreCase) < 0)
                            continue;
                        try
                        {
                            using (var proc = System.Diagnostics.Process.GetProcessById((int)child))
                            {
                                if (proc.PriorityClass == target) continue;
                                proc.PriorityClass = target;
                                changed++;
                            }
                        }
                        catch { }
                    }
                }
                if (changed > 0) Log.Write("priority: " + changed + " webview2 process(es) -> " + target);
            }
            catch (Exception ex) { Log.Write("priority boost: " + ex.Message); }
            finally
            {
                if (snapshot != IntPtr.Zero && snapshot != new IntPtr(-1)) CloseSnapshot(snapshot);
            }
        }

        private static bool IsHighPriorityRequested()
        {
            if (AutostartHighPriority()) return true;
            foreach (string arg in Environment.GetCommandLineArgs())
                if (string.Equals(arg, "--high", StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static void SetProcessPriority(bool high) => ApplyProcessPriority(high);

        private static bool ServiceInstalled() => StartServiceInstaller.IsInstalled();

        /// <summary>native 面板上的"设为最高优先级"：立即提优先级 + 装开机服务 + 给明确反馈。</summary>
        private static void EnableHighPriority()
        {
            ApplyProcessPriority(true);
            SetAutostart(true, true);                       // 服务装不上时的兜底
            bool ok = StartServiceInstaller.InstallInteractive();
            if (ok)
            {
                SetAutostart(false);                        // 服务接管开机，撤掉重复的 Run 键
                Log.Write("priority: high priority enabled, boot service installed");
                Report("已开启最高优先级。\n\n开机服务 CosmoPlayerStart 已装好，下次开机由它拉起；\n当前这次运行也已经立即生效。");
            }
            else
            {
                Log.Write("priority: high priority enabled via Run key (service not installed)");
                Report("开机服务没有装上（授权被取消，或被系统策略拦截）。\n\n已改用自启动项 + /high 作为替代，优先级效果相同。");
            }
        }

        private static void DisableHighPriority()
        {
            ApplyProcessPriority(false);
            SetAutostart(false);
            StartServiceInstaller.UninstallInteractive();
            Log.Write("priority: high priority disabled");
            Report("已关闭最高优先级，渲染进程恢复默认优先级。");
        }

        private static void Report(string text)
        {
            try
            {
                MessageBox.Show(text, "Cosmo Player", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex) { Log.Write("report: " + ex.Message); }
        }

        private static void LoadSpanSettings()
        {
            try
            {
                if (!File.Exists(SettingsPath)) return;
                var lines = File.ReadAllLines(SettingsPath);
                if (lines.Length > 0 && int.TryParse(lines[0], out int value))
                    iconOpacity = Math.Max(0, Math.Min(100, value));
            }
            catch (Exception ex) { Log.Write("span settings: " + ex.Message); }
        }

        private static void SaveSpanSettings()
        {
            try
            {
                Directory.CreateDirectory(UserDir);
                File.WriteAllLines(SettingsPath, new[] { iconOpacity.ToString() });
            }
            catch (Exception ex) { Log.Write("span settings: " + ex.Message); }
        }

        private static IntPtr FindDesktopIcons()
        {
            IntPtr progman = Native.FindWindow("Progman", null);
            IntPtr defView = progman == IntPtr.Zero ? IntPtr.Zero :
                Native.FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (defView == IntPtr.Zero)
            {
                IntPtr worker = IntPtr.Zero;
                while ((worker = Native.FindWindowEx(IntPtr.Zero, worker, "WorkerW", null)) != IntPtr.Zero)
                {
                    defView = Native.FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null);
                    if (defView != IntPtr.Zero) break;
                }
            }
            return defView == IntPtr.Zero ? IntPtr.Zero :
                Native.FindWindowEx(defView, IntPtr.Zero, "SysListView32", null);
        }

        // Cross-process onto DefView from this process; no injection, no explorer worker.
        // The wallpaper window is a sibling under Progman, so fading DefView leaves it alone.
        private static void ApplyDesktopIconOpacity(int percent)
        {
            try { ZufySetDesktopIconOpacity(Math.Max(0, Math.Min(100, percent))); }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
        }

        private static void RestoreDesktopIcons()
        {
            try { ZufyRestoreDesktopIconOpacity(); }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
        }

        private Playback[] Rules(Screen screen)
        {
            if (!rules.TryGetValue(screen.DeviceName, out var pair))
                rules[screen.DeviceName] = pair = (Playback[])defaults.Clone();
            return pair;
        }

        private void SaveRules()
        {
            try
            {
                Directory.CreateDirectory(UserDir);
                var lines = new List<string> { defaults[0].ToString(), defaults[1].ToString() };
                foreach (var entry in rules)
                    lines.Add(entry.Key + "|" + string.Join("|", entry.Value));
                File.WriteAllLines(RulesPath, lines);
            }
            catch (Exception ex) { MessageBox.Show(ex.Message, Text); }
        }

        private void OpenDebugSettings()
        {
            if (OpenZufySettings()) return;

            if (debugSettings != null && !debugSettings.IsDisposed)
            {
                debugSettings.BringToFront();
                return;
            }

            var form = new Form
            {
                Text = "Cosmo 设置",
                Icon = CosmoIcon(),
                StartPosition = FormStartPosition.CenterScreen,
                FormBorderStyle = FormBorderStyle.Sizable,
                MinimizeBox = false,
                ShowInTaskbar = true,
                TopMost = true,
                ClientSize = new Size(480, 560),
                AutoScroll = true,
                BackColor = Color.FromArgb(28, 30, 36),
                ForeColor = Color.White
            };

            int y = 16;
            var opacityLabel = new Label
            {
                Text = "桌面图标不透明度",
                Left = 20, Top = y, Width = 180, Height = 24
            };
            var opacityValue = new Label
            {
                Text = iconOpacity + "%",
                Left = 390, Top = y, Width = 70, Height = 24,
                TextAlign = ContentAlignment.MiddleRight
            };
            y += 28;
            var slider = new TrackBar
            {
                Left = 20, Top = y, Width = 440, Height = 45,
                Minimum = 0, Maximum = 100, SmallChange = 1, LargeChange = 10,
                TickFrequency = 10, Value = iconOpacity
            };
            slider.ValueChanged += (s, e) =>
            {
                iconOpacity = slider.Value;
                opacityValue.Text = iconOpacity + "%";
                ApplyDesktopIconOpacity(iconOpacity);
                SaveSpanSettings();
            };

            y += 62;
            var autoCheck = new CheckBox
            {
                Text = "开机自启动",
                Left = 20, Top = y, Width = 140, Height = 28,
                Checked = AutostartEnabled()
            };
            autoCheck.CheckedChanged += (s, e) =>
            {
                if (autoCheck.Checked) { SetAutostart(true, AutostartHighPriority()); return; }
                // 取消开机自启动 = 撤掉 Run 键，服务也要一并卸掉，否则它还在开机时拉起
                SetAutostart(false);
                if (!StartServiceInstaller.UninstallInteractive())
                    Log.Write("autostart: service uninstall failed");
            };
            var priorityButton = new Button
            {
                Left = 180, Top = y, Width = 280, Height = 32,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(46, 139, 87),
                ForeColor = Color.White
            };
            priorityButton.FlatAppearance.BorderSize = 0;
            Action refreshPriority = () => priorityButton.Text =
                AutostartHighPriority() ? "移除最高优先级" : "设为最高优先级";
            refreshPriority();
            priorityButton.Click += (s, e) =>
            {
                bool high = !AutostartHighPriority();
                if (high)
                {
                    // 立即生效，不必等重启
                    ApplyProcessPriority(true);
                    // 兜底：服务装不上时靠 Run 键 /high，行为一致
                    SetAutostart(true, true);
                    autoCheck.Checked = true;

                    bool installed = StartServiceInstaller.InstallInteractive();
                    if (installed)
                    {
                        // 服务已经在开机时拉起，Run 键就是重复来源，撤掉
                        SetAutostart(false);
                        Log.Write("priority: boot service installed, Run key removed");
                        MessageBox.Show(form,
                            "已安装开机服务 CosmoPlayerStart。\n下次开机由它以高优先级拉起，当前实例已生效。",
                            "Cosmo Player", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                    else
                    {
                        Log.Write("priority: boot service not installed, keeping Run key /high");
                        MessageBox.Show(form,
                            "开机服务没有装上（UAC 被取消，或被系统策略拦截）。\n已改用自启动项 + /high 作为替代，效果相同。",
                            "Cosmo Player", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                }
                else
                {
                    ApplyProcessPriority(false);
                    SetAutostart(false);
                    if (!StartServiceInstaller.UninstallInteractive())
                        Log.Write("priority: service uninstall failed");
                }
                refreshPriority();
            };

            y += 52;
            form.Controls.AddRange(new Control[] { opacityLabel, opacityValue, slider, autoCheck, priorityButton });
            form.Controls.Add(new Label
            {
                Text = "桌面图标透明度立即生效，退出 Cosmo 后自动恢复。",
                Left = 20, Top = y, Width = 440, Height = 24,
                ForeColor = Color.FromArgb(180, 185, 195)
            });
            y += 38;

            form.Controls.Add(new Label
            {
                Text = "播放规则（与托盘菜单相同）",
                Left = 20, Top = y, Width = 440, Height = 24,
                ForeColor = Color.FromArgb(150, 190, 255)
            });
            y += 30;

            foreach (int kind in new[] { 0, 1, 2 })
            {
                int k = kind;
                string groupName = k == 2 ? "全屏 · 浏览器和视频" :
                    k == 1 ? "全屏 · 游戏和其他应用" : "最大化窗口";
                form.Controls.Add(new Label
                {
                    Text = groupName,
                    Left = 20, Top = y, Width = 440, Height = 22,
                    ForeColor = Color.FromArgb(210, 215, 225)
                });
                y += 24;
                foreach (var screen in Screen.AllScreens)
                {
                    var pair = Rules(screen);
                    form.Controls.Add(new Label
                    {
                        Text = screen.DeviceName.Split('\\').Last() + " · " + screen.Bounds.Width + "×" + screen.Bounds.Height,
                        Left = 28, Top = y + 4, Width = 230, Height = 26
                    });
                    var combo = new ComboBox
                    {
                        Left = 270, Top = y, Width = 190, Height = 28,
                        DropDownStyle = ComboBoxStyle.DropDownList
                    };
                    foreach (Playback mode in Enum.GetValues(typeof(Playback))) combo.Items.Add(Caption(mode));
                    combo.SelectedIndex = (int)pair[k];
                    combo.SelectedIndexChanged += (s, e) =>
                    {
                        pair[k] = (Playback)combo.SelectedIndex;
                        SaveRules();
                    };
                    form.Controls.Add(combo);
                    y += 34;
                }
                y += 10;
            }

            var exitButton = new Button
            {
                Text = "退出 Cosmo",
                Left = 20, Top = y + 8, Width = 440, Height = 34,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(150, 55, 55),
                ForeColor = Color.White
            };
            exitButton.FlatAppearance.BorderSize = 0;
            exitButton.Click += (s, e) => Close();
            form.Controls.Add(exitButton);

            form.FormClosed += (s, e) => debugSettings = null;
            debugSettings = form;
            form.Show();
        }

        private void ConfigurePlayback(ContextMenuStrip menu)
        {
            LoadSpanSettings();
            // 开机时服务在 explorer 刚起来就拉起壁纸，SysListView32 往往还没创建。
            // native 的 SetIconAlpha 找不到列表就直接返回（不注入、不重试），
            // 所以这里必须等桌面图标窗口出现再打 alpha，不能只试一次。
            _ = ApplyIconOpacityWhenReadyAsync("startup");
            if (IsHighPriorityRequested()) ApplyProcessPriority(true);

            try
            {
                var lines = File.Exists(RulesPath) ? File.ReadAllLines(RulesPath) : new string[0];
                for (int i = 0; i < 2; i++)
                {
                    if (lines.Length > i && Enum.IsDefined(typeof(Playback), lines[i]))
                        defaults[i] = (Playback)Enum.Parse(typeof(Playback), lines[i]);
                }
                foreach (var line in lines.Skip(2))
                {
                    var parts = line.Split('|');
                    if (parts.Length != 3 && parts.Length != 4) continue;
                    var values = (Playback[])defaults.Clone();
                    for (int i = 1; i < parts.Length; i++)
                        if (Enum.IsDefined(typeof(Playback), parts[i]))
                            values[i - 1] = (Playback)Enum.Parse(typeof(Playback), parts[i]);
                    rules[parts[0]] = values;
                }
            }
            catch (Exception ex) { Log.Write("reading playback rules: " + ex.Message); }

            menu.Items.Add(LabelFor("Settings...", "Ajustes...", "设置..."), null, (s, e) => OpenDebugSettings());

            var auto = new ToolStripMenuItem(LabelFor("Start with Windows", "Iniciar con Windows", "开机自启动"))
            {
                Checked = AutostartEnabled()
            };
            auto.Click += (s, e) =>
            {
                bool enable = !AutostartEnabled();
                SetAutostart(enable);
                auto.Checked = AutostartEnabled();
            };
            menu.Items.Add(auto);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(LabelFor("Exit Cosmo", "Salir de Cosmo", "退出 Cosmo"), null, (s, e) => Close());

            var dynamicItems = new List<ToolStripItem>();
            menu.Opening += (s, e) =>
            {
                foreach (var old in dynamicItems) { menu.Items.Remove(old); old.Dispose(); }
                dynamicItems.Clear();
                auto.Checked = AutostartEnabled();
                foreach (int kind in new[] { 0, 1, 2 })
                {
                    var group = new ToolStripMenuItem(kind == 2 ? LabelFor("Full screen · browsers and video", "Pantalla completa · navegadores y video", "全屏 · 浏览器和视频") :
                        kind == 1 ? LabelFor("Full screen · games and other apps", "Pantalla completa · juegos y otras apps", "全屏 · 游戏和其他应用") :
                        LabelFor("Maximized window", "Ventana maximizada", "最大化窗口"));
                    foreach (var screen in Screen.AllScreens)
                    {
                        var pair = Rules(screen);
                        var display = new ToolStripMenuItem(screen.DeviceName.Split('\\').Last() + " · " +
                            screen.Bounds.Width + "×" + screen.Bounds.Height);
                        foreach (Playback mode in Enum.GetValues(typeof(Playback)))
                        {
                            var item = new ToolStripMenuItem(Caption(mode)) { Checked = pair[kind] == mode };
                            item.Click += (sender, args) => { pair[kind] = mode; SaveRules(); };
                            display.DropDownItems.Add(item);
                        }
                        group.DropDownItems.Add(display);
                    }
                    menu.Items.Insert(menu.Items.Count - 1, group);
                    dynamicItems.Add(group);
                }
            };
        }

        private Playback[] Evaluate(Screen[] screens)
        {
            var kinds = Native.Coverage(screens);
            var modes = new Playback[screens.Length];
            for (int i = 0; i < screens.Length; i++)
            {
                int kind = kinds[i];
                if (kind < 0) continue;
                var mode = Rules(screens[i])[kind];
                for (int j = 0; j < modes.Length; j++)
                    if ((i == j || mode >= Playback.PauseAll) && mode > modes[j]) modes[j] = mode;
            }
            return modes;
        }

        private void ClearSnapshot()
        {
            var image = BackgroundImage;
            BackgroundImage = null;
            image?.Dispose();
        }

        // One small, opaque child per frozen monitor also masks WebView creation.
        private readonly Dictionary<Rectangle, PictureBox> covers = new Dictionary<Rectangle, PictureBox>();
        [DllImport("user32.dll")]
        private static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);

        [DllImport("dwmapi.dll")] private static extern int DwmFlush();

        private bool fadingOut, exitReady;

        protected override async void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (!span || e.Cancel || exitReady) return;
            fitTimer?.Stop();
            if ((e.CloseReason == CloseReason.UserClosing || e.CloseReason == CloseReason.TaskManagerClosing) &&
                !changing && !firstFrame)
            {
                e.Cancel = true;
                if (fadingOut) return;
                fadingOut = true;
                // Keep the browser and snapshots intact until the desktop is visible.
                await Task.Yield();
                var clock = System.Diagnostics.Stopwatch.StartNew();
                while (!IsDisposed && clock.ElapsedMilliseconds < 200)
                {
                    byte alpha = (byte)Math.Max(0, 255 - clock.ElapsedMilliseconds * 255 / 200);
                    if (!SetLayeredWindowAttributes(Handle, 0, alpha, 2)) break;
                    await Task.Delay(16);
                }
                if (IsDisposed) return;
            }
            Native.ShowWindow(Handle, 0);
            DwmFlush();
            if (debugSettings != null && !debugSettings.IsDisposed) debugSettings.Close();
            RestoreDesktopIcons();
            exitReady = true;
            if (e.Cancel) Close();
        }

        private async Task Freeze(Rectangle[] areas)
        {
            var missing = areas.Where(a => !covers.ContainsKey(a)).ToArray();
            if (missing.Length == 0 || !pageReady || isPaused) return;
            try
            {
                using (var stream = new MemoryStream())
                {
                    await web.CoreWebView2.CapturePreviewAsync(
                        Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Jpeg, stream);
                    if (IsDisposed) return;
                    stream.Position = 0;
                    using (var frame = Image.FromStream(stream))
                    foreach (var a in missing)
                    {
                        var bitmap = new Bitmap(Math.Max(1, a.Width / 2), Math.Max(1, a.Height / 2));
                        using (var g = Graphics.FromImage(bitmap))
                            g.DrawImage(frame, new Rectangle(Point.Empty, bitmap.Size),
                                new RectangleF(a.X * (float)frame.Width / Width, a.Y * (float)frame.Height / Height,
                                    a.Width * (float)frame.Width / Width, a.Height * (float)frame.Height / Height),
                                GraphicsUnit.Pixel);
                        var box = new PictureBox { Bounds = a, Image = bitmap, SizeMode = PictureBoxSizeMode.StretchImage };
                        box.Disposed += (s, e) => bitmap.Dispose();
                        Controls.Add(box);
                        long ex = Native.GetWindowLongPtr(box.Handle, -20).ToInt64();
                        Native.SetWindowLongPtr(box.Handle, -20, new IntPtr(ex | 0x80000));
                        SetLayeredWindowAttributes(box.Handle, 0, 255, 2);
                        box.BringToFront();
                        box.Refresh();
                        covers.Add(a, box);
                    }
                }
            }
            catch (Exception ex) { Log.Write("snapshot: " + ex.Message); }
        }

        private async Task Reveal(Rectangle[] keep)
        {
            var remove = covers.Keys.Except(keep).ToArray();
            if (remove.Length == 0 && !firstFrame) return;
            // Allow the resumed renderer to present before blending over ~320 ms.
            await Task.Delay(180);
            var clock = System.Diagnostics.Stopwatch.StartNew();
            while (!IsDisposed && clock.ElapsedMilliseconds < 320)
            {
                byte opacity = (byte)Math.Max(0, 255 - clock.ElapsedMilliseconds * 255 / 320);
                if (firstFrame) SetLayeredWindowAttributes(Handle, 0, (byte)(255 - opacity), 2);
                foreach (var a in remove) SetLayeredWindowAttributes(covers[a].Handle, 0, opacity, 2);
                await Task.Delay(16);
            }
            foreach (var a in remove) { covers[a].Dispose(); covers.Remove(a); }
            if (firstFrame && !IsDisposed) SetLayeredWindowAttributes(Handle, 0, 255, 2);
            firstFrame = false;
        }

        // Wallpaper Engine survives an Explorer restart because it treats the render surface as
        // disposable: when the desktop host disappears, it creates the window and the device
        // again instead of expecting the old ones to come back. Windows gives us no choice -
        // destroying the WorkerW destroys every child, and a dead child means a dead controller.
        private bool recovering;

        /// <summary>
        /// The alpha is applied from this process straight onto SHELLDLL_DefView, so there is
        /// no per-explorer worker to lose. Wait for the desktop tree to exist, apply once, then
        /// let the 500 ms pump keep it in place (new DefView after a restart included).
        /// </summary>
        private async Task ApplyIconOpacityWhenReadyAsync(string tag)
        {
            for (int i = 0; i < 120 && !IsDisposed; i++)
            {
                if (FindDesktopIcons() != IntPtr.Zero)
                {
                    await Task.Run(() => ApplyDesktopIconOpacity(iconOpacity));
                    StartIconOpacityPump();
                    Log.Write("icon opacity " + tag + ": " + iconOpacity + "% (attempt " + (i + 1) + ")");
                    return;
                }
                await Task.Delay(500);
            }
            if (IsDisposed) return;
            // No list view yet. Applying is still harmless (native resolves the
            // DefView itself), and the pump keeps retrying every 500 ms.
            await Task.Run(() => ApplyDesktopIconOpacity(iconOpacity));
            StartIconOpacityPump();
            Log.Write("icon opacity " + tag + ": list view not up yet, tick will retry");
        }

        private static System.Threading.Timer iconPump;
        private static int iconPumpOn;

        // Same shape as WE's refresh: no per-explorer state, so a restart needs no
        // recovery step - the tick lands on the new DefView on its own. Costs two
        // Get calls when the alpha is already right.
        private static void StartIconOpacityPump()
        {
            if (System.Threading.Interlocked.Exchange(ref iconPumpOn, 1) != 0) return;
            iconPump = new System.Threading.Timer(_ =>
            {
                try { TickDesktopIconOpacity(); }
                catch (DllNotFoundException) { }
                catch (EntryPointNotFoundException) { }
            }, null, 0, 500);
        }


        private async Task ReinjectIconOpacityAsync()
        {
            await ApplyIconOpacityWhenReadyAsync("after explorer restart");
        }

        /// <summary>Explorer restarted: rebuild the window host and the renderer that died with it.</summary>
        private async Task RecoverDesktopAsync()
        {
            if (recovering || IsDisposed) return;
            recovering = true;
            try
            {
                Log.Write("desktop host gone (explorer restart?), rebuilding");
                DesktopLayer.Reset();

                // The control's window died together with the parent. Drop it before anything
                // touches it again, otherwise the stale controller throws on every repaint.
                var dead = web;
                web = null;
                if (dead != null)
                {
                    try { Controls.Remove(dead); } catch { }
                    try { dead.Dispose(); } catch { }
                }

                // Everything below is rebuilt by UpdatePlayback once the host is back.
                isPaused = false; pageReady = false; firstFrame = true;
                current = candidate = null; controlRects = null;
                desktopInput?.Dispose(); desktopInput = null;
                // Freeze snapshots were children of the window that just died.
                foreach (var cover in covers.Values) { try { cover.Dispose(); } catch { } }
                covers.Clear();
                changing = fadingOut = false;

                bool attached = false;
                for (int i = 0; i < 40 && !IsDisposed; i++)
                {
                    if (DesktopLayer.Attach(Handle)) { attached = true; break; }
                    await Task.Delay(150);
                }
                if (IsDisposed) return;
                if (!attached)
                {
                    Log.Write("gave up: no desktop host 6 s after the restart");
                    Close();
                    return;
                }
                Native.ShowWindow(Handle, 4);
                DesktopLayer.Fit(Handle);
                Log.Write("re-attached to the new desktop host");
                await ReinjectIconOpacityAsync();
                await UpdatePlayback();
            }
            catch (Exception ex) { Log.Write("desktop recovery failed: " + ex.Message); }
            finally { recovering = false; }
        }

        private async Task UpdatePlayback()
        {
            if (changing || fadingOut || tray.ContextMenuStrip.Visible) return;
            var screens = Screen.AllScreens;
            var modes = Evaluate(screens);
            var desktop = SystemInformation.VirtualScreen;
            var areas = screens.Select(s => { var r = s.Bounds; r.Offset(-desktop.X, -desktop.Y); return r; }).ToArray();
            string key = string.Join(";", screens.Select((s, i) => s.DeviceName + areas[i] + modes[i]));
            if (candidate != key) { candidate = key; return; }
            if (current == key) return;
            var keep = areas.Where((a, i) => modes[i] != Playback.Run).ToArray();
            bool stop = modes.Contains(Playback.Stop), pause = keep.Length == areas.Length;
            changing = true;
            try
            {
                desktopInput?.Dispose();
                desktopInput = null;
                if (stop)
                {
                    await Freeze(areas);
                    if (IsDisposed) return;
                    if (!areas.All(covers.ContainsKey))
                    {
                        Native.ShowWindow(Handle, 0);
                        SetLayeredWindowAttributes(Handle, 0, 0, 2);
                        firstFrame = true;
                    }
                    // Present the still frames before hiding Chromium, then close it
                    // in place. Removing a visible child first can expose a black surface.
                    DwmFlush();
                    if (web != null) web.Visible = false;
                    DwmFlush();
                    audio?.Dispose();
                    audio = null;
                    controlRects = null;
                    pageReady = isPaused = false;
                    web?.Dispose();
                    web = null;
                }
                else
                {
                    if (web == null)
                    {
                        web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
                        Controls.Add(web);
                        web.SendToBack();
                        Native.ShowWindow(Handle, 4);
                        DesktopLayer.Fit(Handle);
                    }
                    if (web.CoreWebView2 == null)
                    {
                        current = null;
                        AttachWeb();
                        await InitAsync();
                    }
                    if (IsDisposed || !pageReady) return;
                    if (isPaused)
                    {
                        web.CoreWebView2.Resume();
                        web.Visible = true;
                        isPaused = false;
                        audio.Paused = false;
                        media?.Resync();
                    }
                    await Freeze(keep);
                    if (IsDisposed) return;
                    var active = areas.Except(keep).ToArray();
                    string clips = string.Join(",", active.Select(a =>
                        $"[{a.Left},{a.Top},{a.Right},{a.Bottom}]"));
                    await web.CoreWebView2.ExecuteScriptAsync("window.cosmoLiveAreas=" +
                        (keep.Length == 0 ? "null" : $"{{w:{desktop.Width},h:{desktop.Height},rects:[{clips}]}}"));
                    lastDisplays = null;
                    SendDisplays();
                    if (pause)
                    {
                        isPaused = audio.Paused = true;
                        web.Visible = false;
                        await web.CoreWebView2.TrySuspendAsync();
                    }
                    await Reveal(keep);
                    if (IsDisposed) return;
                    if (!pause)
                    {
                        desktopInput = new DesktopInput(Handle, SendPointer);
                        desktopInput.ActiveAreas = screens.Where((s, i) => modes[i] == Playback.Run).Select(s => s.Bounds).ToArray();
                        if (controlRects != null) desktopInput.SetControls(controlRects);
                    }
                }
                current = key;
                // Hover text is just the product name while everything runs; the mode
                // suffix only shows up when it actually carries information.
                tray.Text = stop ? "Cosmo · " + Caption(Playback.Stop)
                    : keep.Length == 0 ? "Cosmo"
                    : "Cosmo · " + Caption(Playback.Pause) + " " + keep.Length + "/" + screens.Length;
                Log.Write("span playback: " + string.Join("/", modes) + "; snapshots=" + covers.Count);
            }
            catch (Exception ex)
            {
                Log.Write("span playback failed: " + ex);
                if (!IsDisposed) { fitTimer.Stop(); SetLayeredWindowAttributes(Handle, 0, 255, 2); ShowError(ex); }
            }
            finally { changing = false; }
        }
    }
    internal static partial class Native
    {
        [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr h, int command);
        [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr h);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr h);
        [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out RECT rect, int size);

        private delegate bool WindowVisitor(IntPtr h, IntPtr unused);
        [DllImport("user32.dll")] private static extern bool EnumWindows(WindowVisitor visitor, IntPtr data);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")]
        private static extern int GetCloaked(IntPtr h, int attribute, out int value, int size);

        // A maximized window on the other display still covers it after focus moves.
        internal static int[] Coverage(Screen[] screens)
        {
            var result = Enumerable.Repeat(-1, screens.Length).ToArray();
            var name = new System.Text.StringBuilder(128);
            EnumWindows((h, unused) =>
            {
                if (!IsWindowVisible(h) || IsIconic(h) || !GetWindowRect(h, out var r)) return true;
                bool zoomed = IsZoomed(h);
                if (!zoomed && !screens.Any(s => Covers(r, s.Bounds))) return true;
                long ex = GetWindowLongPtr(h, -20).ToInt64();
                if ((ex & 0x080000A0) != 0 || (GetCloaked(h, 14, out int hidden, 4) == 0 && hidden != 0))
                    return true;
                GetClassNameW(h, name, name.Capacity);
                switch (name.ToString())
                {
                    case "Progman": case "WorkerW": case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd":
                        return true;
                }
                if (DwmGetWindowAttribute(h, 9, out RECT visible, 16) == 0) r = visible;
                bool caption = (GetWindowLongPtr(h, GWL_STYLE).ToInt64() & WS_CAPTION) == WS_CAPTION;
                for (int i = 0; i < screens.Length; i++)
                {
                    if (result[i] >= 0) continue;
                    if ((!zoomed || !caption) && Covers(r, screens[i].Bounds)) result[i] = FullscreenKind(h);
                    else if (zoomed && Screen.FromHandle(h).DeviceName == screens[i].DeviceName) result[i] = 0;
                }
                return result.Any(k => k < 0);
            }, IntPtr.Zero);
            return result;
        }

        // Match the window owner, never page titles, URLs or background audio.
        // Embedded WebView2 is deliberately excluded: games also use it.
        private static readonly HashSet<string> mediaApps = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "msedge", "chrome", "firefox", "brave", "opera", "vivaldi", "chromium", "zen",
            "Netflix", "vlc", "mpv", "mpc-hc", "mpc-hc64", "mpc-be", "mpc-be64",
            "PotPlayerMini", "PotPlayerMini64", "wmplayer", "Microsoft.Media.Player"
        };

        private static int FullscreenKind(IntPtr window)
        {
            GetWindowThreadProcessId(window, out uint pid);
            try
            {
                using (var process = System.Diagnostics.Process.GetProcessById((int)pid))
                    return mediaApps.Contains(process.ProcessName) ? 2 : 1;
            }
            catch (ArgumentException) { return 1; }
            catch (InvalidOperationException) { return 1; }
            catch (System.ComponentModel.Win32Exception) { return 1; }
        }

        private static bool Covers(RECT r, Rectangle b) =>
            r.Left <= b.Left && r.Right >= b.Right && r.Top <= b.Top && r.Bottom >= b.Bottom;
    }

    internal static partial class Native
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "FindWindowW")]
        internal static extern IntPtr FindWindow(string className, string windowName);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "FindWindowExW")]
        internal static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string windowName);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")]
        internal static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    }
}
