// Eyes and hands of Ranbot. A long-running helper: one JSON request per stdin line, one JSON reply per stdout line.
// It reads the front window through UI Automation (text, no screenshot needed), takes screenshots,
// and sends mouse and keyboard input.
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Interop.UIAutomationClient;

static class Hands
{
    static volatile bool cancelled;
    static readonly CUIAutomation8 uia = new();
    static readonly Dictionary<int, (IUIAutomationElement el, string name, string type)> refs = new();
    static double shotScale = 1; static Point shotOrigin;
    static Task<List<(string name, string id)>> appList;

    [STAThread]
    static void Main()
    {
        SetProcessDpiAwarenessContext(-4);
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        uia.ConnectionTimeout = 1500; uia.TransactionTimeout = 2500;
        Pointer.Start();
        appList = LoadApps(); // slow the first time, so it starts now
        var queue = new BlockingCollection<JsonNode>();
        var reader = new Thread(() =>
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                JsonNode r; try { r = JsonNode.Parse(line); } catch { continue; }
                if ((string)r["op"] == "cancel") { cancelled = true; continue; } // acts immediately, even mid-typing
                if ((bool?)r["now"] == true) { Answer(r); continue; } // doesn't wait for the action in progress
                queue.Add(r);
            }
            queue.CompleteAdding();
        }) { IsBackground = true };
        reader.Start();
        foreach (var r in queue.GetConsumingEnumerable())
        {
            cancelled = false;
            Answer(r);
        }
    }

    static void Answer(JsonNode r)
    {
        var res = new JsonObject { ["id"] = (int)r["id"] };
        try { res["ok"] = Run(r); }
        catch (Exception e) { res["error"] = e is COMException ? "that element is gone, the screen changed" : e.Message; }
        Console.WriteLine(res.ToJsonString());
    }

    static JsonNode Run(JsonNode r)
    {
        switch ((string)r["op"])
        {
            case "screen": return Settled((int?)r["settle"] ?? 0);
            case "shot": return Shot();
            case "describe": return Describe(r);
            case "front": return Front();
            case "click": Click(Target(r), (string)r["button"] ?? "left", (int?)r["count"] ?? 1); return true;
            case "point": Pointer.Glide(Target(r), () => cancelled); return true; // only shows the place
            case "drag": Drag(Target(r), Target(r["to"])); return true;
            case "scroll": Scroll(r); return true;
            case "type": TypeText((string)r["text"] ?? ""); return true;
            case "key": Keys((string)r["key"] ?? ""); return true;
            case "open": return Open((string)r["app"] ?? "");
            case "url": return Url((string)r["url"] ?? "");
            case "raise": { var h = (IntPtr)(long)r["hwnd"]; Raise(h); if (GetForegroundWindow() != h) throw new Exception("could not go back to that window"); return true; }
            case "focus": return Focus((string)r["window"] ?? "");
        }
        throw new Exception("unknown action " + r["op"]);
    }

    // ---------- reading the screen ----------
    static readonly Dictionary<int, string> types = new()
    {
        [50000] = "button", [50002] = "checkbox", [50003] = "combo", [50004] = "edit", [50005] = "link", [50006] = "image",
        [50007] = "item", [50011] = "menuitem", [50013] = "radio", [50015] = "slider", [50016] = "spinner", [50019] = "tab",
        [50020] = "text", [50024] = "treeitem", [50029] = "dataitem", [50030] = "document", [50031] = "splitbutton", [50035] = "headeritem",
    };

    static JsonObject Front()
    {
        var h = GetForegroundWindow();
        return new JsonObject { ["title"] = Title(h), ["process"] = Proc(h), ["class"] = Class(h), ["hwnd"] = (long)h };
    }

    // Reads the window; when settle > 0, re-reads until two reads agree or the time is up.
    static JsonNode Settled(int settle)
    {
        var sw = Stopwatch.StartNew();
        var s = Screen();
        while (sw.ElapsedMilliseconds < settle && !cancelled)
        {
            Thread.Sleep(120);
            var n = Screen();
            bool same = (string)n["text"] == (string)s["text"] && (int)n["count"] > 4;
            s = n;
            if (same) break;
        }
        s["ms"] = sw.ElapsedMilliseconds;
        return s;
    }

    static JsonObject Screen()
    {
        refs.Clear();
        var fg = GetForegroundWindow();
        var sb = new StringBuilder();
        int id = 1;
        GetWindowThreadProcessId(fg, out uint pid);
        // menus and dropdowns are separate windows that belong to the same process
        var wins = new List<IntPtr>();
        foreach (var w in Windows(false))
        {
            GetWindowThreadProcessId(w, out uint p);
            if (w != fg && p == pid && (Class(w) == "#32768" || GetWindow(w, 4) == fg)) wins.Add(w);
        }
        wins.Add(fg);
        var req = uia.CreateCacheRequest();
        foreach (var p in new[] { 30003, 30005, 30001, 30010, 30008, 30019, 30045, 30086, 30079, 30070 }) req.AddProperty(p);
        var cond = uia.CreateAndCondition(uia.ControlViewCondition, uia.CreatePropertyCondition(30022, false));
        foreach (var w in wins)
        {
            if (w == IntPtr.Zero) continue;
            IUIAutomationElementArray all;
            try { all = uia.ElementFromHandle(w).FindAllBuildCache(TreeScope.TreeScope_Descendants, cond, req); } catch { continue; }
            GetWindowRect(w, out RECT wr);
            string lastName = null; int n = all.Length, texts = 0;
            for (int i = 0; i < n && id <= 320; i++)
            {
                try
                {
                    var e = all.GetElement(i);
                    if (!types.TryGetValue(e.CachedControlType, out var type)) continue;
                    var name = Clean(e.CachedName, type == "text" ? 160 : 90);
                    var rc = e.CachedBoundingRectangle;
                    if (rc.right - rc.left < 3 || rc.bottom - rc.top < 3) continue;
                    if (rc.right <= wr.left || rc.left >= wr.right || rc.bottom <= wr.top || rc.top >= wr.bottom) continue;
                    if (type is "text" or "image")
                    {
                        if (name == "" || name == lastName || ++texts > 130) continue; // repeats of the parent's label
                    }
                    var val = "";
                    if (type is "edit" or "combo" or "document" or "slider" or "spinner")
                    {
                        if (e.CachedIsPassword != 0) val = "(password hidden)";
                        else val = Clean(e.GetCachedPropertyValue(30045) as string, type == "document" ? 200 : 120);
                    }
                    if (name == "" && val == "" && type is not ("edit" or "button" or "combo")) continue;
                    lastName = name;
                    refs[id] = (e, name, type);
                    sb.Append(id).Append(' ').Append(type).Append(" \"").Append(name).Append('"');
                    if (val != "" && val != name) sb.Append(" =\"").Append(val).Append('"');
                    if (e.CachedHasKeyboardFocus != 0) sb.Append(" [focused]");
                    if (e.CachedIsEnabled == 0) sb.Append(" [disabled]");
                    if (e.GetCachedPropertyValue(30086) is int ts && ts == 1) sb.Append(" [on]");
                    if ((type is "tab" or "item") && e.GetCachedPropertyValue(30079) is true) sb.Append(" [selected]");
                    if (e.GetCachedPropertyValue(30070) is int ex && ex == 1) sb.Append(" [expanded]");
                    sb.Append('\n');
                    id++;
                }
                catch (COMException) { }
            }
        }
        var others = new JsonArray();
        foreach (var w in Windows(true)) if (w != fg && others.Count < 15) others.Add(Clean(Title(w), 70));
        var f = Front();
        f["text"] = sb.ToString(); f["count"] = id - 1; f["windows"] = others;
        return f;
    }

    static string Clean(string s, int max)
    {
        if (string.IsNullOrWhiteSpace(s)) return "";
        s = string.Join(' ', s.Split((char[])null, StringSplitOptions.RemoveEmptyEntries)).Replace('"', '\'');
        return s.Length > max ? s[..max] + "…" : s;
    }

    static JsonObject Shot()
    {
        var b = System.Windows.Forms.Screen.FromHandle(GetForegroundWindow()).Bounds;
        shotScale = Math.Max(1.0, b.Width / 1280.0); shotOrigin = b.Location;
        using var full = new Bitmap(b.Width, b.Height);
        using (var g = Graphics.FromImage(full)) g.CopyFromScreen(b.Location, Point.Empty, b.Size);
        int w = (int)(b.Width / shotScale), h = (int)(b.Height / shotScale);
        using var small = new Bitmap(w, h);
        using (var g = Graphics.FromImage(small)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear; g.DrawImage(full, 0, 0, w, h); }
        using var ms = new MemoryStream();
        var ep = new EncoderParameters(1); ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
        small.Save(ms, ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg"), ep);
        return new JsonObject { ["jpeg"] = Convert.ToBase64String(ms.ToArray()), ["w"] = w, ["h"] = h };
    }

    // ---------- input ----------
    static (IUIAutomationElement el, string name, string type) Ref(int id) =>
        refs.TryGetValue(id, out var t) ? t : throw new Exception($"no element {id} on the current screen");

    // What belongs to a number, is under a point, or has the keyboard. Used to check risky actions.
    static JsonNode Describe(JsonNode r)
    {
        if (r["ref"] is JsonNode n) { var t = Ref((int)n); return new JsonObject { ["name"] = t.name, ["type"] = t.type }; }
        try
        {
            IUIAutomationElement e;
            if ((bool?)r["focus"] == true) e = uia.GetFocusedElement();
            else { var p = Target(r); e = uia.ElementFromPoint(new tagPOINT { x = p.X, y = p.Y }); }
            var type = TypeOf(e);
            var up = e;
            for (int i = 0; (type is "text" or "image" or "other"); i++) // a label inside a button counts as the button
            {
                if (i >= 3 || (up = uia.ControlViewWalker.GetParentElement(up)) == null) break;
                if (TypeOf(up) is "button" or "splitbutton" or "menuitem" or "link" or "item") { e = up; type = TypeOf(up); }
            }
            return new JsonObject { ["name"] = Clean(e.CurrentName, 90), ["type"] = type };
        }
        catch (COMException) { return new JsonObject { ["name"] = "", ["type"] = "unknown" }; }
    }
    static string TypeOf(IUIAutomationElement e) => types.TryGetValue(e.CurrentControlType, out var t) ? t : "other";

    static Point Target(JsonNode r)
    {
        if (r["ref"] is JsonNode n)
        {
            var t = Ref((int)n);
            var c = t.el.CurrentBoundingRectangle; // live position: throws if the element is gone
            if (c.right <= c.left || c.bottom <= c.top) throw new Exception($"element {(int)n} is no longer visible");
            return new Point((c.left + c.right) / 2, (c.top + c.bottom) / 2);
        }
        if (r["x"] == null || r["y"] == null) throw new Exception("needs ref, or x and y from a screenshot");
        return new Point(shotOrigin.X + (int)((double)r["x"] * shotScale), shotOrigin.Y + (int)((double)r["y"] * shotScale));
    }

    // Ranbot's own cursor glides there first; the real pointer then does the work and goes back to where the user had it.
    static void Visit(Point p, Action work)
    {
        Pointer.Glide(p, () => cancelled);
        if (cancelled) throw new Exception("stopped before clicking");
        GetCursorPos(out Point home);
        SetCursorPos(p.X, p.Y);
        Point left = p;
        try { work(); }
        finally
        {
            GetCursorPos(out left);
            Thread.Sleep(60); // apps may still ask where the pointer is, for example to place a menu
            GetCursorPos(out Point now);
            if (now == left) SetCursorPos(home.X, home.Y); // unless the user is moving it
        }
    }

    static void Click(Point p, string button, int count) => Visit(p, () =>
    {
        Thread.Sleep(15);
        Pointer.Press();
        var (d, u) = button switch { "right" => (0x8u, 0x10u), "middle" => (0x20u, 0x40u), _ => (0x2u, 0x4u) };
        for (int i = 0; i < Math.Clamp(count, 1, 3); i++) { Mouse(d); Thread.Sleep(12); Mouse(u); Thread.Sleep(25); }
    });

    static void Drag(Point a, Point b) => Visit(a, () =>
    {
        Thread.Sleep(40); Pointer.Press(); Mouse(2);
        try
        {
            for (int i = 1; i <= 20 && !cancelled; i++) { var p = new Point(a.X + (b.X - a.X) * i / 20, a.Y + (b.Y - a.Y) * i / 20); SetCursorPos(p.X, p.Y); Pointer.Place(p); Thread.Sleep(10); }
            Thread.Sleep(60);
        }
        finally { Mouse(4); }
    });

    static void Scroll(JsonNode r)
    {
        Point p;
        if (r["ref"] != null || r["x"] != null) p = Target(r);
        else { GetWindowRect(GetForegroundWindow(), out RECT w); p = new Point((w.left + w.right) / 2, (w.top + w.bottom) / 2); }
        int n = Math.Clamp((int?)r["amount"] ?? 5, 1, 50); bool up = (string)r["dir"] == "up";
        Visit(p, () => { for (int i = 0; i < n && !cancelled; i++) { Mouse(0x800, up ? 120 : -120); Thread.Sleep(8); } });
    }

    static void TypeText(string s)
    {
        s = s.Replace("\r\n", "\n");
        for (int i = 0; i < s.Length; i++)
        {
            if (cancelled) throw new Exception("stopped while typing");
            if (s[i] == '\n') { Vk(0x0D, false); Vk(0x0D, true); }
            else if (s[i] == '\t') { Vk(0x09, false); Vk(0x09, true); }
            else { Uni(s[i], false); Uni(s[i], true); }
            if (i % 8 == 7) Thread.Sleep(4);
        }
    }

    static readonly Dictionary<string, ushort> named = new()
    {
        ["ctrl"] = 0x11, ["control"] = 0x11, ["shift"] = 0x10, ["alt"] = 0x12, ["win"] = 0x5B, ["enter"] = 0x0D, ["return"] = 0x0D, ["esc"] = 0x1B,
        ["escape"] = 0x1B, ["tab"] = 9, ["space"] = 0x20, ["backspace"] = 8, ["delete"] = 0x2E, ["del"] = 0x2E, ["insert"] = 0x2D, ["home"] = 0x24,
        ["end"] = 0x23, ["pageup"] = 0x21, ["pagedown"] = 0x22, ["left"] = 0x25, ["up"] = 0x26, ["right"] = 0x27, ["down"] = 0x28,
        ["printscreen"] = 0x2C, ["volumeup"] = 0xAF, ["volumedown"] = 0xAE, ["volumemute"] = 0xAD, ["mute"] = 0xAD, ["playpause"] = 0xB3,
        ["nexttrack"] = 0xB0, ["prevtrack"] = 0xB1, ["plus"] = 0xBB, ["minus"] = 0xBD,
    };

    static void Keys(string combo)
    {
        var vks = new List<ushort>();
        foreach (var k in combo.ToLowerInvariant().Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (named.TryGetValue(k, out var v)) vks.Add(v);
            else if (k.Length > 1 && k[0] == 'f' && int.TryParse(k[1..], out int f) && f is > 0 and < 25) vks.Add((ushort)(0x6F + f));
            else if (k.Length == 1) vks.Add((ushort)(VkKeyScan(k[0]) & 0xFF));
            else throw new Exception("unknown key " + k);
        }
        foreach (var v in vks) Vk(v, false);
        Thread.Sleep(15);
        vks.Reverse();
        foreach (var v in vks) Vk(v, true);
    }

    // ---------- apps and windows ----------
    static JsonNode Open(string app)
    {
        var apps = appList.Result;
        var q = app.Trim().ToLowerInvariant();
        if (q == "") throw new Exception("no app name");
        var hit = apps.Where(a => a.name.ToLowerInvariant() == q)
            .Concat(apps.Where(a => a.name.ToLowerInvariant().StartsWith(q)).OrderBy(a => a.name.Length))
            .Concat(apps.Where(a => a.name.ToLowerInvariant().Contains(q)).OrderBy(a => a.name.Length))
            .FirstOrDefault();
        if (hit.id == null) throw new Exception($"no installed app called '{app}'");
        var before = GetForegroundWindow();
        AllowFocusChange();
        Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + hit.id + "\"") { UseShellExecute = false });
        WaitForWindow(before, 6000, q);
        var f = Front();
        f["opened"] = hit.name; f["matched"] = Matches(GetForegroundWindow(), q) || Matches(GetForegroundWindow(), hit.name);
        return f;
    }

    static Task<List<(string name, string id)>> LoadApps()
    {
        var done = new TaskCompletionSource<List<(string name, string id)>>();
        var t = new Thread(() =>
        {
            try
            {
                var list = new List<(string name, string id)>();
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                foreach (dynamic i in shell.NameSpace("shell:AppsFolder").Items()) list.Add(((string)i.Name, (string)i.Path));
                done.SetResult(list);
            }
            catch (Exception e) { done.SetException(e); }
        }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        return done.Task;
    }

    static JsonNode Url(string url)
    {
        if (!Uri.TryCreate(url.Contains("://") ? url : "https://" + url, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https"))
            throw new Exception("only http and https links can be opened");
        var before = Windows(true).ToDictionary(w => w, Title);
        AllowFocusChange();
        Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 5000 && !cancelled)
        {
            // the browser window is the one that is new or whose title just changed; it often opens behind the others
            var h = Windows(true).FirstOrDefault(w => Class(w) is "Chrome_WidgetWin_1" or "MozillaWindowClass" && IsBrowser(w)
                && (!before.TryGetValue(w, out var t) || t != Title(w)));
            if (h != IntPtr.Zero) { if (GetForegroundWindow() != h) Raise(h); break; }
            Thread.Sleep(40);
        }
        Thread.Sleep(150);
        return Title(GetForegroundWindow());
    }

    static void WaitForWindow(IntPtr before, int max, string app)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < max && !cancelled)
        {
            var h = GetForegroundWindow();
            if (h != before && Matches(h, app)) break;
            // titles don't always contain the app's name: accept another new window after a while
            if (sw.ElapsedMilliseconds > 2500 && h != before && h != IntPtr.Zero && Title(h) != "") break;
            // the app was already in front and just stayed there
            if (sw.ElapsedMilliseconds > 900 && h == before && Matches(h, app)) return;
            Thread.Sleep(30);
        }
        Thread.Sleep(200);
    }

    // Edge puts an invisible character in its title, so compare letters and digits only
    static string Plain(string s) => new(s.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());
    static bool Matches(IntPtr h, string app)
    {
        var a = Plain(app);
        if (a == "" || h == IntPtr.Zero) return false;
        var p = Plain(Proc(h));
        return Plain(Title(h)).Contains(a) || p.Contains(a) || (p.Length > 3 && a.Contains(p));
    }

    static bool IsBrowser(IntPtr h) => Proc(h).ToLowerInvariant() is "chrome" or "msedge" or "firefox" or "brave" or "opera" or "vivaldi";

    // Windows only allows a focus change right after input, so tap a key that does nothing
    static void AllowFocusChange() { Vk(0xE8, false); Vk(0xE8, true); AllowSetForegroundWindow(-1); }

    static void Raise(IntPtr h)
    {
        if (IsIconic(h)) ShowWindow(h, 9);
        AllowFocusChange();
        SetForegroundWindow(h); Thread.Sleep(120);
        if (GetForegroundWindow() == h) return;
        Vk(0x12, false); Vk(0x12, true);
        SetForegroundWindow(h); Thread.Sleep(120);
    }

    static JsonNode Focus(string title)
    {
        var q = title.ToLowerInvariant();
        var h = Windows(true).FirstOrDefault(w => Title(w).ToLowerInvariant().Contains(q));
        if (h == IntPtr.Zero || q == "") throw new Exception($"no open window matching '{title}'");
        Raise(h);
        if (GetForegroundWindow() != h) throw new Exception("Windows refused to bring that window to the front");
        return Title(h);
    }

    static List<IntPtr> Windows(bool titled)
    {
        var l = new List<IntPtr>();
        EnumWindows((h, _) =>
        {
            if (!IsWindowVisible(h)) return true;
            if (DwmGetWindowAttribute(h, 14, out int cloaked, 4) == 0 && cloaked != 0) return true;
            if (Title(h) == "Ranbot" && Proc(h) == "electron") return true; // our own overlay
            if (titled && (Title(h) == "" || Class(h) is "Progman" or "Shell_TrayWnd" || (GetWindowLong(h, -20) & 0x80) != 0)) return true;
            l.Add(h); return true;
        }, 0);
        return l;
    }

    static string Title(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }
    static string Class(IntPtr h) { var s = new StringBuilder(200); GetClassName(h, s, 200); return s.ToString(); }
    static string Proc(IntPtr h) { try { GetWindowThreadProcessId(h, out uint p); return Process.GetProcessById((int)p).ProcessName; } catch { return ""; } }

    // ---------- Win32 ----------
    static void Send(INPUT i) { if (SendInput(1, new[] { i }, Marshal.SizeOf<INPUT>()) == 0) throw new Exception("Windows blocked the input (an administrator window is probably in front)"); }
    static void Mouse(uint flags, int data = 0) => Send(new INPUT { type = 0, u = new U { mi = new MOUSEINPUT { dwFlags = flags, mouseData = data } } });
    static void Uni(char c, bool up) => Send(new INPUT { type = 1, u = new U { ki = new KEYBDINPUT { wScan = c, dwFlags = 4u | (up ? 2u : 0) } } });
    static void Vk(ushort v, bool up)
    {
        uint ext = v is (>= 0x21 and <= 0x28) or 0x2D or 0x2E or 0x5B or (>= 0xAD and <= 0xB3) ? 1u : 0;
        Send(new INPUT { type = 1, u = new U { ki = new KEYBDINPUT { wVk = v, wScan = (ushort)MapVirtualKey(v, 0), dwFlags = ext | (up ? 2u : 0) } } });
    }

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
    [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy, mouseData; public uint dwFlags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
    delegate bool EnumProc(IntPtr h, nint l);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, nint l);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint c, uint t);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScan(char c);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(nint v);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
}
