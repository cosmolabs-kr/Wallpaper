using System.Collections.Generic;
using System.Linq;
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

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
        private static string RulesPath => Path.Combine(UserDir, "span-playback.txt");
        /// <summary>A tray text in the Windows display language: English, Korean, Chinese, Spanish or Russian.</summary>
        private static string LabelFor(string en, string ko, string zh, string es, string ru)
        {
            switch (System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName)
            {
                case "ko": return ko;
                case "zh": return zh;
                case "es": return es;
                case "ru": return ru;
                default: return en;
            }
        }

        private string Caption(Playback mode) =>
            mode == Playback.Stop ? LabelFor("Stop all", "모두 중지", "全部停止", "Detener todo", "Остановить всё") :
            mode == Playback.PauseAll ? LabelFor("Pause all", "모두 일시정지", "全部暂停", "Pausar todo", "Приостановить всё") :
            mode == Playback.Pause ? LabelFor("Pause", "일시정지", "暂停", "Pausar", "Приостановить") :
            LabelFor("Keep running", "계속 실행", "继续运行", "Seguir animando", "Продолжать работу");

        // "Start with Windows": one value under the current user's Run key, nothing else.
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run", RunName = "CosmoMediaPlayerPro";
        private static string RunCommand => "\"" + Application.ExecutablePath + "\"";

        private static bool StartsWithWindows()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey))
                    return string.Equals(key?.GetValue(RunName) as string, RunCommand, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        private static void SetStartsWithWindows(bool on)
        {
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (on) key.SetValue(RunName, RunCommand);
                    else key.DeleteValue(RunName, false);
                }
            }
            catch (Exception ex) { Log.Write("start with Windows: " + ex.Message); }
        }

        /// <summary>The first time only: nothing opens when the wallpaper starts, so say where it went.</summary>
        private void ShowFirstRunHint()
        {
            try
            {
                string marker = Path.Combine(UserDir, "tray-hint-shown");
                if (File.Exists(marker)) return;
                Directory.CreateDirectory(UserDir);
                File.WriteAllText(marker, "");
                tray.ShowBalloonTip(8000, Text, LabelFor(
                    "Cosmo is running as your wallpaper. Right-click this icon for the pause rules, to start it with Windows, or to exit.",
                    "Cosmo가 배경화면으로 실행 중입니다. 이 아이콘을 우클릭하면 일시정지 규칙, Windows 시작 시 실행, 종료가 있습니다.",
                    "Cosmo 正在作为壁纸运行。右键单击此图标可设置暂停规则、开机启动或退出。",
                    "Cosmo se está ejecutando como fondo de pantalla. Haz clic derecho en este icono para las reglas de pausa, iniciar con Windows o salir.",
                    "Cosmo запущен в качестве обоев рабочего стола. Нажмите правой кнопкой мыши на этот значок, чтобы настроить правила приостановки, включить автозапуск вместе с Windows или выйти из приложения."),
                    ToolTipIcon.Info);
            }
            catch (Exception ex) { Log.Write("first-run hint: " + ex.Message); }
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
            catch (Exception ex) { Log.Write("saving playback rules: " + ex.Message); }
        }

        // The wallpaper is on one display (the one the settings panel names; the primary when that
        // one is not connected) or on all of them as one continuous scene.
        private bool oneDisplay = true;
        private string displayName, pendingCover;
        private static string CoverPath => Path.Combine(UserDir, "span-display.txt");

        private Screen[] SpanScreens()
        {
            var all = Screen.AllScreens;
            if (!oneDisplay) return all;
            return new[] { Array.Find(all, s => s.DeviceName == displayName) ?? Screen.PrimaryScreen };
        }

        private Rectangle SpanBounds() => oneDisplay ? SpanScreens()[0].Bounds : SystemInformation.VirtualScreen;

        /// <summary>The last choice, so the window starts in the right place before the page has loaded.</summary>
        private void LoadCover()
        {
            try
            {
                if (!File.Exists(CoverPath)) return;
                var lines = File.ReadAllLines(CoverPath);
                if (lines.Length > 0) oneDisplay = lines[0] != "all";
                displayName = lines.Length > 1 && lines[1].Length > 0 ? lines[1] : null;
            }
            catch (Exception ex) { Log.Write("reading display choice: " + ex.Message); }
        }

        /// <summary>Applies "span:one:&lt;display&gt;" / "span:all:&lt;display&gt;" from the page, between two playback changes.</summary>
        private void ApplyPendingCover()
        {
            if (pendingCover == null || changing || fadingOut) return;
            var parts = pendingCover.Split(new[] { ':' }, 3);
            pendingCover = null;
            if (parts.Length < 2) return;
            bool one = parts[1] != "all";
            string name = parts.Length > 2 && parts[2].Length > 0 ? parts[2] : null;
            bool same = one == oneDisplay && (!one || name == displayName);
            oneDisplay = one;
            displayName = name;
            if (same) return;
            try
            {
                Directory.CreateDirectory(UserDir);
                File.WriteAllLines(CoverPath, new[] { one ? "one" : "all", name ?? "" });
            }
            catch (Exception ex) { Log.Write("saving display choice: " + ex.Message); }
            Log.Write("wallpaper covers: " + (one ? (name ?? "the primary display") : "all displays"));
            // Still frames and the current playback state belong to the old layout.
            foreach (var box in covers.Values) box.Dispose();
            covers.Clear();
            candidate = current = null;
            lastDisplays = null;
            if (!span || !IsHandleCreated) return;
            DesktopLayer.Fit(Handle, SpanBounds());
            if (web?.CoreWebView2 != null) SendDisplays();
        }

        private void ConfigurePlayback(ContextMenuStrip menu)
        {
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

            // The last three entries stay; the rule groups above them are rebuilt each time the menu opens.
            var autostart = new ToolStripMenuItem(LabelFor("Start with Windows", "Windows 시작 시 실행", "开机时启动", "Iniciar con Windows", "Запускать вместе с Windows"));
            autostart.Click += (s, e) => SetStartsWithWindows(!StartsWithWindows());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(autostart);
            menu.Items.Add(LabelFor("Exit Cosmo", "Cosmo 종료", "退出 Cosmo", "Salir de Cosmo", "Выйти из Cosmo"), null, (s, e) => Close());
            menu.Opening += (s, e) =>
            {
                autostart.Checked = StartsWithWindows();
                while (menu.Items.Count > 3) { var old = menu.Items[0]; menu.Items.RemoveAt(0); old.Dispose(); }
                foreach (int kind in new[] { 0, 1, 2 })
                {
                    var group = new ToolStripMenuItem(
                        kind == 2 ? LabelFor("Full screen · browsers and video", "전체 화면 · 브라우저와 영상", "全屏 · 浏览器和视频", "Pantalla completa · navegadores y video", "Полноэкранный режим · браузеры и видео") :
                        kind == 1 ? LabelFor("Full screen · games and other apps", "전체 화면 · 게임과 기타 앱", "全屏 · 游戏和其他应用", "Pantalla completa · juegos y otras apps", "Полноэкранный режим · игры и другие приложения") :
                        LabelFor("Maximized window", "최대화된 창", "最大化窗口", "Ventana maximizada", "Развёрнутое окно"));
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
                    menu.Items.Insert(kind, group);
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
                    if (!Native.Layer(Handle, alpha)) break;
                    await Task.Delay(16);
                }
                if (IsDisposed) return;
            }
            Native.ShowWindow(Handle, 0);
            DwmFlush();
            exitReady = true;
            if (e.Cancel) Close();
        }

        private async Task Freeze(Rectangle[] areas)
        {
            var missing = areas.Where(a => !covers.ContainsKey(a)).ToArray();
            if (missing.Length == 0 || !pageReady || isPaused || Transparent) return;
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
                if (firstFrame) Native.Layer(Handle, (byte)(255 - opacity));
                foreach (var a in remove) SetLayeredWindowAttributes(covers[a].Handle, 0, opacity, 2);
                await Task.Delay(16);
            }
            foreach (var a in remove) { covers[a].Dispose(); covers.Remove(a); }
            if (firstFrame && !IsDisposed) Native.Layer(Handle, 255);
            firstFrame = false;
        }

        private async Task UpdatePlayback()
        {
            if (changing || fadingOut || tray.ContextMenuStrip.Visible) return;
            var screens = SpanScreens();
            var modes = Evaluate(screens);
            var desktop = SpanBounds();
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
                        Native.Layer(Handle, 0);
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
                        DesktopLayer.Fit(Handle, SpanBounds());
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
                tray.Text = "Cosmo · " + (stop ? Caption(Playback.Stop) : keep.Length == 0 ?
                    Caption(Playback.Run) : Caption(Playback.Pause) + " " + keep.Length + "/" + screens.Length);
                Log.Write("span playback: " + string.Join("/", modes) + "; snapshots=" + covers.Count);
            }
            catch (Exception ex)
            {
                Log.Write("span playback failed: " + ex);
                if (!IsDisposed) { fitTimer.Stop(); Native.Layer(Handle, 255); ShowError(ex); }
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
}
