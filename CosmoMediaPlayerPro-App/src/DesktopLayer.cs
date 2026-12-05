using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CosmoPlayer
{
    // Explorer's wallpaper hosts are undocumented. Never fall back to covering the icons.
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

        public static bool Attach(IntPtr window)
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
                if (!SetLayeredWindowAttributes(window, 0, 0, 2)) return false;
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
            return Fit(window);
        }

        public static bool Fit(IntPtr window)
        {
            if (Native.GetParent(window) != parent || !GetWindowRect(parent, out var p) ||
                !GetWindowRect(window, out var r)) return false;
            if (icons != IntPtr.Zero && Native.GetParent(icons) != parent) return false;
            var d = SystemInformation.VirtualScreen;
            if (r.Left == d.Left && r.Top == d.Top && r.Right == d.Right && r.Bottom == d.Bottom &&
                (icons == IntPtr.Zero || GetWindow(window, 3 /* GW_HWNDPREV */) == icons)) return true;
            return Native.SetWindowPos(window, icons, d.Left - p.Left, d.Top - p.Top,
                d.Width, d.Height, Native.SWP_NOACTIVATE);
        }
    }
}
