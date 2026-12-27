// Sits in the background and opens Ranbot, listening, when Ctrl+Alt+Shift is pressed and released on its own.
// With any other key or a mouse button in between (such as Ctrl+Alt+Shift+Q, which quits Ranbot) it does nothing.
// It only looks at whether keys are down at that moment; it records nothing.
using System.Diagnostics;
using System.Runtime.InteropServices;

static class Opener
{
    static readonly int[] chord = { 0x11, 0x12, 0x10 }; // ctrl, alt, shift
    static readonly int[] others = Enumerable.Range(1, 254).Except(new[] { 0x10, 0x11, 0x12, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5 }).ToArray();

    static void Main()
    {
        using var one = new Mutex(true, "RanbotOpener", out bool first);
        if (!first) return;
        while (true)
        {
            Thread.Sleep(40);
            if (!Held() || Running()) continue;
            foreach (var k in others) GetAsyncKeyState(k); // forget what was pressed earlier
            bool alone = !others.Any(Down);
            var sw = Stopwatch.StartNew();
            while (Held()) { alone &= !others.Any(Touched); Thread.Sleep(15); }
            while (chord.Any(Down)) { alone &= !others.Any(Touched); Thread.Sleep(15); } // until all three are up
            if (alone && !others.Any(Touched) && sw.ElapsedMilliseconds < 2000 && !Running()) { Open(); Thread.Sleep(3000); }
        }
    }

    static bool Down(int k) => (GetAsyncKeyState(k) & 0x8000) != 0;
    static bool Touched(int k) => GetAsyncKeyState(k) != 0; // down now, or pressed since the last look
    static bool Held() => chord.All(Down);
    static bool Running() => FindWindow("Chrome_WidgetWin_1", "Ranbot") != IntPtr.Zero;

    static void Open()
    {
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", ".."));
        var start = new ProcessStartInfo(Path.Combine(root, "node_modules", "electron", "dist", "electron.exe")) { WorkingDirectory = root, UseShellExecute = false };
        start.ArgumentList.Add(root);
        start.ArgumentList.Add("--listen");
        start.Environment.Remove("ELECTRON_RUN_AS_NODE");
        try { Process.Start(start)?.Dispose(); } catch { } // being updated, for example: the next press tries again
    }

    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
}
