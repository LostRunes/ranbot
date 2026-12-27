// Ranbot's own black cursor. It is only a picture in a click-through window: it glides to where the helper is about to click,
// and the real pointer visits that spot just for the click itself.
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

static class Pointer
{
    const int Size = 56, Tip = 24; // drawing units; the arrow's tip is at (Tip, Tip), with room around it for the click ring
    static readonly object gate = new();
    static IntPtr hwnd, arrow, pressed;
    static int size, tip;
    static Point at;
    static bool shown;
    static System.Threading.Timer hide, release;

    public static void Start()
    {
        var ready = new ManualResetEventSlim();
        var t = new Thread(() =>
        {
            try
            {
                double scale = GetDpiForSystem() / 96.0 * 1.2;
                size = (int)(Size * scale); tip = (int)(Tip * scale);
                arrow = Draw(scale, false); pressed = Draw(scale, true);
                var w = new Overlay();
                hwnd = w.Handle;
                SetWindowDisplayAffinity(hwnd, 0x11); // not in Claude's screenshots, where it could hide what is under it
                hide = new(_ => { lock (gate) { shown = false; ShowWindowAsync(hwnd, 0); } });
                release = new(_ => { lock (gate) Paint(arrow); });
            }
            catch { hwnd = IntPtr.Zero; } // works without the picture too
            ready.Set();
            if (hwnd != IntPtr.Zero) Application.Run();
        }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        ready.Wait(2000);
    }

    /** Glides to a screen point; longer ways take a little longer, at most 0.2 s. */
    public static void Glide(Point to, Func<bool> cancelled)
    {
        if (hwnd == IntPtr.Zero) return;
        Point from;
        lock (gate)
        {
            if (!shown) { GetCursorPos(out at); Paint(arrow); } // starts from the user's pointer
            from = at; shown = true;
            hide.Change(Timeout.Infinite, Timeout.Infinite);
        }
        double way = Math.Sqrt(Math.Pow(to.X - from.X, 2) + Math.Pow(to.Y - from.Y, 2)), ms = Math.Min(200, 60 + way / 6);
        var sw = System.Diagnostics.Stopwatch.StartNew();
        timeBeginPeriod(1);
        try
        {
            while (way > 1 && sw.ElapsedMilliseconds < ms && !cancelled())
            {
                double k = 1 - Math.Pow(1 - sw.ElapsedMilliseconds / ms, 3); // fast start, soft landing
                Place(new Point((int)(from.X + (to.X - from.X) * k), (int)(from.Y + (to.Y - from.Y) * k)));
                Thread.Sleep(7);
            }
        }
        finally { timeEndPeriod(1); }
        if (!cancelled()) Place(to);
        Rest();
    }

    public static void Place(Point p)
    {
        if (hwnd == IntPtr.Zero) return;
        lock (gate) { at = p; SetWindowPos(hwnd, -1, p.X - tip, p.Y - tip, 0, 0, 0x4051); } // topmost, no resize, no focus, show, async
    }

    /** Shows the ring of a click for a moment. */
    public static void Press()
    {
        if (hwnd == IntPtr.Zero) return;
        lock (gate) Paint(pressed);
        release.Change(220, Timeout.Infinite);
        Rest();
    }

    /** Disappears when nothing has happened for a while. */
    public static void Rest() { if (hwnd != IntPtr.Zero) hide.Change(4000, Timeout.Infinite); }

    static IntPtr Draw(double scale, bool ring)
    {
        using var b = new Bitmap(size, size, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(b))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.ScaleTransform((float)scale, (float)scale);
            if (ring)
            {
                using var glow = new SolidBrush(Color.FromArgb(60, 0, 0, 0));
                using var white = new Pen(Color.FromArgb(230, 255, 255, 255), 4);
                using var black = new Pen(Color.Black, 2);
                var r = new RectangleF(Tip - 15, Tip - 15, 30, 30);
                g.FillEllipse(glow, r); g.DrawEllipse(white, r); g.DrawEllipse(black, r);
            }
            g.TranslateTransform(Tip, Tip);
            PointF[] shape = [new(0, 0), new(0, 18), new(4.3f, 14.2f), new(7.2f, 20.6f), new(10.4f, 19.2f), new(7.6f, 13), new(13.2f, 12.6f)];
            using var edge = new Pen(Color.White, 2.6f) { LineJoin = LineJoin.Round };
            g.DrawPolygon(edge, shape); // the white edge keeps it visible on dark windows
            g.FillPolygon(Brushes.Black, shape);
        }
        return b.GetHbitmap(Color.FromArgb(0));
    }

    static void Paint(IntPtr bitmap)
    {
        var screen = GetDC(IntPtr.Zero); var dc = CreateCompatibleDC(screen); var old = SelectObject(dc, bitmap);
        var sz = new Size(size, size); var src = Point.Empty; var blend = 0x01FF0000; // full opacity, per-pixel alpha
        UpdateLayeredWindow(hwnd, screen, IntPtr.Zero, ref sz, dc, ref src, 0, ref blend, 2);
        SelectObject(dc, old); DeleteDC(dc); ReleaseDC(IntPtr.Zero, screen);
    }

    class Overlay : NativeWindow
    {
        // layered, click-through, never focused, on top, not in the taskbar
        public Overlay() => CreateHandle(new CreateParams { Caption = "Ranbot cursor", Style = unchecked((int)0x80000000), ExStyle = 0x080800A8, Width = 1, Height = 1 });
    }

    [DllImport("user32.dll")] static extern uint GetDpiForSystem();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, nint after, int x, int y, int w, int hh, uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint a);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, IntPtr pos, ref Size size, IntPtr src, ref Point from, int key, ref int blend, int flags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);
}
