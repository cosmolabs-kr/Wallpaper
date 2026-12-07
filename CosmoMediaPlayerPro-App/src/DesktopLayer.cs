using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CosmoPlayer
{
    // The wallpaper owns no pixel the icons draw on. This is the same trick Wallpaper Engine
    // uses: ask Progman for a dedicated WorkerW through its undocumented 0x052C message, then
    // live inside that WorkerW as a WS_CHILD.
    //
    // Progman
    //   +- SHELLDLL_DefView   (WS_EX_LAYERED, the icon alpha lives here)
    //   |    +- SysListView32
    //   +- WorkerW            (empty, full desktop rect, spawned by 0x052C)  <-- we live here
    //        +- this window
    //
    // DefView alpha composites its whole subtree, so the icons fade while the WorkerW branch -
    // a sibling that is not in that subtree - keeps rendering at full strength. Parenting into
    // DefView instead would fade wallpaper and icons together, which is the bug we came from.
    internal static class DesktopLayer
    {
        private const uint MsgSpawnWorkerW = 0x052C;
        private const long WS_EX_NOACTIVATE = 0x08000000;

        private static IntPtr host;    // the WorkerW we are parented to
        private static IntPtr icons;   // SHELLDLL_DefView, reference only

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr h, out Native.RECT rect);
        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr h, out Native.RECT rect);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")]
        private static extern bool ClientToScreen(IntPtr h, ref POINT p);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X, Y; }

        private static IntPtr Find(IntPtr root, string cls) => FindWindowEx(root, IntPtr.Zero, cls, null);

        public static bool Attach(IntPtr window)
        {
            var progman = Find(IntPtr.Zero, "Progman");
            if (progman == IntPtr.Zero) return false;
            icons = Find(progman, "SHELLDLL_DefView");

            var worker = WallpaperWorkerW(progman, icons);
            if (worker == IntPtr.Zero)
            {
                // Progman answers before it has mapped the window, so poll instead of trusting
                // the return value. Same message and parameters Wallpaper Engine sends.
                SendMessageTimeout(progman, MsgSpawnWorkerW, new IntPtr(0x0D), new IntPtr(0x01), 2, 1000, out _);
                for (int i = 0; i < 25 && worker == IntPtr.Zero; i++)
                {
                    System.Threading.Thread.Sleep(30);
                    if (icons == IntPtr.Zero || !Native.IsWindow(icons)) icons = Find(progman, "SHELLDLL_DefView");
                    worker = WallpaperWorkerW(progman, icons);
                }
            }
            if (worker == IntPtr.Zero) return false;
            host = worker;

            long style = Native.GetWindowLongPtr(window, Native.GWL_STYLE).ToInt64();
            Native.SetWindowLongPtr(window, Native.GWL_STYLE, new IntPtr(
                (style & ~Native.WS_POPUP & ~Native.WS_CAPTION & ~Native.WS_THICKFRAME)
                | Native.WS_CHILD | Native.WS_VISIBLE));
            long ex = Native.GetWindowLongPtr(window, Native.GWL_EXSTYLE).ToInt64();
            ex = (ex | Native.WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~Native.WS_EX_APPWINDOW;
            Native.SetWindowLongPtr(window, Native.GWL_EXSTYLE, new IntPtr(ex));
            Native.SetParent(window, host);
            return FitOnce(window);
        }

        /// <summary>Forget the host, so the next Attach() re-resolves it after Explorer restarts.</summary>
        public static void Reset()
        {
            host = IntPtr.Zero;
            icons = IntPtr.Zero;
        }

        /// <summary>Whether the window is still a child of the WorkerW we picked.</summary>
        public static bool IsAttached(IntPtr window) =>
            host != IntPtr.Zero && Native.IsWindow(host) && Native.IsWindow(window) &&
            Native.GetParent(window) == host;

        /// <summary>The empty WorkerW that sits right under the icon layer.</summary>
        private static IntPtr WallpaperWorkerW(IntPtr progman, IntPtr defView)
        {
            // Windows 11: DefView is a direct child of Progman and the spawned WorkerW is its
            // next sibling. Children are enumerated top of Z first, so the first DefView-free
            // WorkerW is the one directly beneath the icons.
            for (var w = Find(progman, "WorkerW"); w != IntPtr.Zero; w = FindWindowEx(progman, w, "WorkerW", null))
                if (Usable(w)) return w;

            // Older Explorer: DefView lives inside a top-level WorkerW, and the wallpaper host
            // is the WorkerW that follows it in the window list.
            if (defView == IntPtr.Zero) return IntPtr.Zero;
            var owner = Native.GetParent(defView);
            if (owner == progman) return IntPtr.Zero;
            for (var w = FindWindowEx(IntPtr.Zero, owner, "WorkerW", null);
                 w != IntPtr.Zero; w = FindWindowEx(IntPtr.Zero, w, "WorkerW", null))
                if (Usable(w)) return w;
            return IntPtr.Zero;
        }

        private static bool Usable(IntPtr w) =>
            Find(w, "SHELLDLL_DefView") == IntPtr.Zero &&
            IsWindowVisible(w) &&
            GetClientRect(w, out var c) && c.Right > 0 && c.Bottom > 0;

        /// <summary>
        /// Keeps the window covering the desktop. Deliberately does not re-host by itself:
        /// Explorer restarting destroys the WorkerW and every child it owns, so recovery is
        /// the caller's job - it has to rebuild the render surface, not just re-parent it.
        /// </summary>
        public static bool Fit(IntPtr window) => IsAttached(window) && FitOnce(window);

        private static bool FitOnce(IntPtr window)
        {
            if (!GetClientRect(host, out var client) || client.Right <= 0 || client.Bottom <= 0) return false;

            var d = SystemInformation.VirtualScreen;
            var origin = new POINT();
            if (!ClientToScreen(host, ref origin)) return false;
            int x = d.Left - origin.X, y = d.Top - origin.Y;

            if (GetWindowRect(window, out var r) &&
                r.Left == d.Left && r.Top == d.Top && r.Right == d.Right && r.Bottom == d.Bottom) return true;
            return Native.SetWindowPos(window, IntPtr.Zero, x, y, d.Width, d.Height,
                Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
        }
    }
}
