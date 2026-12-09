using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CosmoPlayer
{
    // Explorer's wallpaper hosts are undocumented. Never fall back to covering the icons.
    internal static partial class Native
    {
        [DllImport("user32.dll")]
        private static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
        public static byte LastAlpha = 255;
        /// <summary>Whole-window alpha for the main window, plus the see-through key colour in widget mode.</summary>
        public static bool Layer(IntPtr h, byte alpha)
        {
            LastAlpha = alpha;
            var k = MainForm.Key;
            return MainForm.Transparent
                ? SetLayeredWindowAttributes(h, (uint)(k.R | k.G << 8 | k.B << 16), alpha, 3)   // LWA_COLORKEY | LWA_ALPHA
                : SetLayeredWindowAttributes(h, 0, alpha, 2);
        }
    }

    internal static class DesktopLayer
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll")]
        private static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr h, out Native.RECT rect);

        private static IntPtr parent, icons;
        private static IntPtr Find(IntPtr root, string cls) => FindWindowEx(root, IntPtr.Zero, cls, null);

        public static bool Attach(IntPtr window, System.Drawing.Rectangle area)
        {
            var progman = Find(IntPtr.Zero, "Progman");
            if (progman == IntPtr.Zero) return false;
            bool raised = (Native.GetWindowLongPtr(progman, -20).ToInt64() & 0x00200000) != 0;
            if (!raised || Find(progman, "WorkerW") == IntPtr.Zero)
                SendMessageTimeout(progman, 0x052C, new IntPtr(13), new IntPtr(1), 2, 1000, out _);

            if (raised)
            {
                // Windows 11: layered sibling between the icon view and the background.
                parent = progman;
                icons = Find(parent, "SHELLDLL_DefView");
                if (icons == IntPtr.Zero || Find(parent, "WorkerW") == IntPtr.Zero) return false;
                long ex = Native.GetWindowLongPtr(window, -20).ToInt64();
                Native.SetWindowLongPtr(window, -20, new IntPtr(ex | 0x80000)); // WS_EX_LAYERED
                if (!Native.Layer(window, 0)) return false;
            }
            else
            {
                // Older Explorer: separate top-level WorkerW behind the icon host.
                var host = progman;
                if (Find(host, "SHELLDLL_DefView") == IntPtr.Zero)
                {
                    host = Find(IntPtr.Zero, "WorkerW");
                    while (host != IntPtr.Zero && Find(host, "SHELLDLL_DefView") == IntPtr.Zero)
                        host = FindWindowEx(IntPtr.Zero, host, "WorkerW", null);
                }
                if (host == IntPtr.Zero) return false;
                parent = FindWindowEx(IntPtr.Zero, host, "WorkerW", null);
                if (parent == IntPtr.Zero || Find(parent, "SHELLDLL_DefView") != IntPtr.Zero) return false;
            }
            long style = Native.GetWindowLongPtr(window, Native.GWL_STYLE).ToInt64();
            Native.SetWindowLongPtr(window, Native.GWL_STYLE, new IntPtr((style & ~Native.WS_POPUP) | Native.WS_CHILD));
            Native.SetParent(window, parent);
            return Fit(window, area);
        }

        /// <summary>Keeps the window on the given part of the desktop (screen coordinates), right under the icons.</summary>
        public static bool Fit(IntPtr window, System.Drawing.Rectangle d)
        {
            if (Native.GetParent(window) != parent || !GetWindowRect(parent, out var p) ||
                !GetWindowRect(window, out var r)) return false;
            if (icons != IntPtr.Zero && Native.GetParent(icons) != parent) return false;
            if (r.Left == d.Left && r.Top == d.Top && r.Right == d.Right && r.Bottom == d.Bottom &&
                (icons == IntPtr.Zero || GetWindow(window, 3 /* GW_HWNDPREV */) == icons)) return true;
            return Native.SetWindowPos(window, icons, d.Left - p.Left, d.Top - p.Top,
                d.Width, d.Height, Native.SWP_NOACTIVATE);
        }
    }
}
