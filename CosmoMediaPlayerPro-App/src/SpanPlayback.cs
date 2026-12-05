using System.Collections.Generic;
using System.Linq;
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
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
        private static string RulesPath => Path.Combine(UserDir, "span-playback.txt");
        private static string LabelFor(string en, string es) =>
            System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "es" ? es : en;

        private string Caption(Playback mode) => mode == Playback.Stop ? LabelFor("Stop all", "Detener todo") : mode == Playback.PauseAll ? LabelFor("Pause all", "Pausar todo") :
            mode == Playback.Pause ? LabelFor("Pause", "Pausar") : LabelFor("Keep running", "Seguir animando");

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

            menu.Items.Add(LabelFor("Exit Cosmo", "Salir de Cosmo"), null, (s, e) => Close());
            menu.Opening += (s, e) =>
            {
                while (menu.Items.Count > 1) { var old = menu.Items[0]; menu.Items.RemoveAt(0); old.Dispose(); }
                foreach (int kind in new[] { 0, 1, 2 })
                {
                    var group = new ToolStripMenuItem(kind == 2 ? LabelFor("Full screen · browsers and video", "Pantalla completa · navegadores y video") :
                        kind == 1 ? LabelFor("Full screen · games and other apps", "Pantalla completa · juegos y otras apps") :
                        LabelFor("Maximized window", "Ventana maximizada"));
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
                    if (!SetLayeredWindowAttributes(Handle, 0, alpha, 2)) break;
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
                tray.Text = "Cosmo · " + (stop ? Caption(Playback.Stop) : keep.Length == 0 ?
                    Caption(Playback.Run) : Caption(Playback.Pause) + " " + keep.Length + "/" + screens.Length);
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
}
