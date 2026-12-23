# Long-running helper: reports the current Windows media session (Spotify, browser, ...) as JSON lines on stdout
# and accepts commands on stdin: toggle | next | prev | vol <0-1> | mute | gpu on|off | bright <0-100> |
# radio WiFi|Bluetooth on|off | power eff|bal|perf | night on|off | nightstr <0-100> | wifiscan.
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamReference, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
# Window drags: while the left button is held and the active window moves, someone is dragging a window (maybe to
# the top of the screen for Snap layouts). Reported as {"type":"windrag","on":true/false} so the island steps aside.
# The same watcher reports a screenshot tool's selection overlay in front as {"type":"snip","on":...}.
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class WinDrag {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber(); // goes up on every copy, costs nothing to ask
  static readonly string[] Snippers = { "screenclippinghost", "snippingtool", "screensketch", "sharex", "greenshot", "lightshot", "snagit32", "snagitcapture", "snagiteditor", "picpick" };
  // a known screenshot tool, with a window covering the whole screen (its selection overlay, not its normal window)
  static bool IsSnipOverlay(IntPtr h) {
    try {
      uint pid; GetWindowThreadProcessId(h, out pid);
      string name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
      if (Array.IndexOf(Snippers, name) < 0) return false;
      RECT r; GetWindowRect(h, out r);
      return r.R - r.L >= GetSystemMetrics(0) && r.B - r.T >= GetSystemMetrics(1);
    } catch { return false; }
  }
  static bool Down(int k) { return (GetAsyncKeyState(k) & 0x8000) != 0; }
  public static void Start() {
    var t = new Thread(() => {
      bool down = false, drag = false, snip = false, shotKey = false; IntPtr w = IntPtr.Zero, lastFg = IntPtr.Zero; RECT r0 = new RECT(); int tick = 0, n = 0; uint seq = GetClipboardSequenceNumber();
      while (true) {
        bool now = (GetAsyncKeyState(1) & 0x8000) != 0;
        IntPtr fg = GetForegroundWindow();
        // a screenshot tool's full-screen selection overlay is in front: the island steps aside so it is not in the way
        if (fg != lastFg || ++tick % 12 == 0) {
          lastFg = fg;
          bool s = IsSnipOverlay(fg);
          if (s != snip) { snip = s; Console.Out.WriteLine(s ? "{\"type\":\"snip\",\"on\":true}" : "{\"type\":\"snip\",\"on\":false}"); Console.Out.Flush(); }
        }
        // a screenshot key: Print Screen, or Win+Shift (the S follows). With the Glass theme Kitty is kept out of screen
        // captures, so it has to step back in before the screenshot is taken
        bool sk = Down(0x2C) || ((Down(0x5B) || Down(0x5C)) && Down(0x10));
        if (sk && !shotKey) { Console.Out.WriteLine("{\"type\":\"shotkey\"}"); Console.Out.Flush(); }
        shotKey = sk;
        // a click on an inactive window activates it a moment later: follow whichever window is active
        if (now && (!down || fg != w)) { w = fg; GetWindowRect(w, out r0); }
        else if (now && !drag) {
          RECT r; IntPtr f = fg;
          // moved as a whole: both left and right edges (or top and bottom) shifted. A resize moves only one edge; a
          // maximized or full-screen window shrinks back as it is dragged, so its size is not compared
          if (f == w && GetWindowRect(f, out r) && ((Math.Abs(r.L - r0.L) > 6 && Math.Abs(r.R - r0.R) > 6) || (Math.Abs(r.T - r0.T) > 6 && Math.Abs(r.B - r0.B) > 6))) {
            drag = true; Console.Out.WriteLine("{\"type\":\"windrag\",\"on\":true}"); Console.Out.Flush();
          }
        } else if (!now && drag) { drag = false; Console.Out.WriteLine("{\"type\":\"windrag\",\"on\":false}"); Console.Out.Flush(); }
        down = now;
        // something new was copied: Kitty looks whether it is an image (a screenshot) only then
        if (++n % 5 == 0) { uint s2 = GetClipboardSequenceNumber(); if (s2 != seq) { seq = s2; Console.Out.WriteLine("{\"type\":\"clipseq\"}"); Console.Out.Flush(); } }
        Thread.Sleep(40);
      }
    });
    t.IsBackground = true; t.Start();
  }
}
'@
[WinDrag]::Start()

$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [type[]]@([Windows.Storage.Streams.IInputStream]))

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}
function Emit($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }

$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
# Console.In reads synchronously (it would block the whole loop), so read stdin through a StreamReader instead
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$cmd = $stdin.ReadLineAsync()
$key = ''; $needArt = $false; $tick = 0; $lastV = -1; $lastM = $null; $lastA = $null

$lastPm = $null; $lastPc = $null
function InUse($cap) {
  $base = "HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\$cap"
  foreach ($k in @($base, "$base\NonPackaged")) {
    if (-not (Test-Path $k)) { continue }
    foreach ($c in (Get-ChildItem $k -ErrorAction SilentlyContinue)) {
      $p = Get-ItemProperty $c.PSPath -ErrorAction SilentlyContinue
      if ($p -and $p.LastUsedTimeStart -gt 0 -and $p.LastUsedTimeStop -eq 0) { return $true }
    }
  }
  return $false
}

$null = [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
$radioList = [System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]
# Wi-Fi: 'connected' | 'on' | 'off', Bluetooth: 'on' | 'off' (null when the PC has no such radio)
function RadioStates {
  $w = $null; $b = $null
  try {
    $r = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) $radioList
    foreach ($x in $r) {
      if ("$($x.Kind)" -eq 'WiFi') { $w = if ("$($x.State)" -eq 'On') { 'on' } else { 'off' } }
      elseif ("$($x.Kind)" -eq 'Bluetooth') { $b = if ("$($x.State)" -eq 'On') { 'on' } else { 'off' } }
    }
    if ($w -eq 'on' -and ([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { "$($_.NetworkInterfaceType)" -eq 'Wireless80211' -and "$($_.OperationalStatus)" -eq 'Up' })) { $w = 'connected' }
  } catch {}
  return "$w|$b"
}

# Turn the Wi-Fi or Bluetooth radio on/off (the Control Center tiles): "radio WiFi on", "radio Bluetooth off"
function SetRadio($kind, $on) {
  try {
    $null = Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])
    $st = if ($on) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
    $r = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) $radioList
    foreach ($x in $r) { if ("$($x.Kind)" -eq $kind) { $null = Await ($x.SetStateAsync($st)) ([Windows.Devices.Radios.RadioAccessStatus]) } }
  } catch {}
}

# Screen brightness (0-100) of the built-in display. Desktop monitors don't answer: then it is reported once as null
# and never asked again.
$noBright = $false; $lastB = -2
function Brightness {
  if ($script:noBright) { return $null }
  try { return [int](Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1).CurrentBrightness }
  catch { $script:noBright = $true; return $null }
}
function SetBrightness($n) {
  try { Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = [byte][math]::Max(0, [math]::Min(100, [int]$n)) } | Out-Null } catch {}
}

# Windows 11 power mode (Settings > Power): efficiency | balanced | performance. null when the PC has no power modes
# (a custom power plan is active). Windows 11 keeps one mode for "plugged in" and one for "on battery", exactly like
# Settings shows them; the mode for the current power source is read and set. Older Windows 11 builds without those
# calls fall back to the single overlay.
try {
  Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PowerMode {
  [StructLayout(LayoutKind.Sequential)] struct SPS { public byte AC, Flag, Pct, SysFlag; public int Life, Full; }
  [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SPS s);
  [DllImport("powrprof.dll")] static extern uint PowerGetActualOverlayScheme(out Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerSetActiveOverlayScheme(Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerGetUserConfiguredACPowerMode(out Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerGetUserConfiguredDCPowerMode(out Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerSetUserConfiguredACPowerMode(ref Guid g);
  [DllImport("powrprof.dll")] static extern uint PowerSetUserConfiguredDCPowerMode(ref Guid g);
  static readonly Guid Eff = new Guid("961cc777-2547-4f9d-8174-7d86181b8a7a"), Bat = new Guid("3af9b8d9-7c97-431d-ad78-34a8bfea439f"), Perf = new Guid("ded574b5-45a0-4f42-8737-46345c09c238");
  static bool OnAC() { SPS s; return !GetSystemPowerStatus(out s) || s.AC != 0; }
  static string Name(Guid g) { return g == Eff || g == Bat ? "eff" : g == Perf ? "perf" : "bal"; }
  public static string Get() {
    Guid g;
    try { if ((OnAC() ? PowerGetUserConfiguredACPowerMode(out g) : PowerGetUserConfiguredDCPowerMode(out g)) == 0) return Name(g); } catch (EntryPointNotFoundException) {}
    return PowerGetActualOverlayScheme(out g) == 0 ? Name(g) : null;
  }
  public static void Set(string m) {
    Guid g = m == "eff" ? Eff : m == "perf" ? Perf : Guid.Empty;
    try { if ((OnAC() ? PowerSetUserConfiguredACPowerMode(ref g) : PowerSetUserConfiguredDCPowerMode(ref g)) == 0) return; } catch (EntryPointNotFoundException) {}
    PowerSetActiveOverlayScheme(g);
  }
}
// "wifiscan": asks every Wi-Fi adapter to look for networks now (netsh only lists what Windows saw last time).
// Results land a few seconds later.
public static class WlanScanner {
  [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint v, IntPtr r, out uint neg, out IntPtr h);
  [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr ssid, IntPtr ie, IntPtr r);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
  [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
  public static void Scan() {
    uint neg; IntPtr h, list;
    if (WlanOpenHandle(2, IntPtr.Zero, out neg, out h) != 0) return;
    try {
      if (WlanEnumInterfaces(h, IntPtr.Zero, out list) != 0) return;
      // WLAN_INTERFACE_INFO_LIST: count, index, then 532-byte items that start with the adapter's GUID
      int n = Marshal.ReadInt32(list);
      for (int i = 0; i < n; i++) { Guid g = (Guid)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + 8 + i * 532), typeof(Guid)); WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); }
      WlanFreeMemory(list);
    } finally { WlanCloseHandle(h, IntPtr.Zero); }
  }
}
'@
} catch {}
$lastP = 'x'

# Night light, switched the way Quick Settings does it: through Windows Settings' own handler for the setting
# (SettingsHandlers_Display.dll, GetSetting -> ISettingItem, value "Value" as a boxed bool). The registry record it
# keeps is only a copy: writing it does nothing on Windows 11 24H2+. The switch finishes in the background inside
# this process, which is fine here because the helper keeps running.
# ponytail: undocumented COM layout (vtable slots checked: 6 = Id, 13 = GetValue, 14 = SetValue); if a Windows update
# changes it, Night() returns null and the tile goes back to opening Settings.
try {
  Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class NightLight {
  [DllImport("combase.dll")] static extern int WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string s, int len, out IntPtr h);
  [DllImport("combase.dll")] static extern IntPtr WindowsGetStringRawBuffer(IntPtr h, out int len);
  [DllImport("combase.dll")] static extern int RoGetActivationFactory(IntPtr cls, ref Guid iid, out IntPtr f);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibrary(string p);
  [DllImport("kernel32.dll", CharSet = CharSet.Ansi)] static extern IntPtr GetProcAddress(IntPtr m, string n);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetSettingFn(IntPtr id, out IntPtr item, IntPtr r);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetStr(IntPtr self, out IntPtr h);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetBool(IntPtr self, out byte v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetVal(IntPtr self, IntPtr name, out IntPtr v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int SetVal(IntPtr self, IntPtr name, IntPtr v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int MakeBool(IntPtr self, byte v, out IntPtr o);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int GetU32(IntPtr self, out uint v);
  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int MakeU32(IntPtr self, uint v, out IntPtr o);
  // On/off, and the strength (0-100, the Strength slider in Settings)
  const string Toggle = "SystemSettings_Display_BlueLight_ManualToggleQuickAction", Strength = "SystemSettings_Display_BlueLight_ColorTemperature";
  static readonly System.Collections.Generic.Dictionary<string, IntPtr> items = new System.Collections.Generic.Dictionary<string, IntPtr>();
  static T Fn<T>(IntPtr o, int slot) { return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(o), slot * IntPtr.Size), typeof(T)); }
  static IntPtr H(string s) { IntPtr h; WindowsCreateString(s, s.Length, out h); return h; }
  static IntPtr Item(string id) {
    IntPtr it;
    if (items.TryGetValue(id, out it)) return it;
    items[id] = IntPtr.Zero; // asked once: a failure stays a failure
    IntPtr m = LoadLibrary(System.IO.Path.Combine(Environment.SystemDirectory, "SettingsHandlers_Display.dll"));
    IntPtr p = m == IntPtr.Zero ? IntPtr.Zero : GetProcAddress(m, "GetSetting");
    if (p == IntPtr.Zero) return IntPtr.Zero;
    if (((GetSettingFn)Marshal.GetDelegateForFunctionPointer(p, typeof(GetSettingFn)))(H(id), out it, IntPtr.Zero) != 0) return IntPtr.Zero;
    IntPtr hs; int n; // the item must name itself: proves the layout is the one we know
    if (Fn<GetStr>(it, 6)(it, out hs) != 0 || Marshal.PtrToStringUni(WindowsGetStringRawBuffer(hs, out n), n) != id) return IntPtr.Zero;
    return items[id] = it;
  }
  static IntPtr Value(string id) { // the setting's value as an IPropertyValue
    IntPtr it = Item(id), v, pv; Guid ipv = new Guid("4BD682DD-7554-40E9-9A9B-82654EDE7E62");
    if (it == IntPtr.Zero || Fn<GetVal>(it, 13)(it, H("Value"), out v) != 0 || Marshal.QueryInterface(v, ref ipv, out pv) != 0) return IntPtr.Zero;
    return pv;
  }
  static void Put(string id, Func<IntPtr, IntPtr> box) {
    IntPtr it = Item(id); if (it == IntPtr.Zero) return;
    Guid iid = new Guid("629BDBC8-D932-4FF4-96B9-8D96C5C1E858"); IntPtr f;
    if (RoGetActivationFactory(H("Windows.Foundation.PropertyValue"), ref iid, out f) != 0) return;
    IntPtr b = box(f); if (b != IntPtr.Zero) Fn<SetVal>(it, 14)(it, H("Value"), b);
  }
  // true / false, or null when the switch isn't available
  public static object Get() { IntPtr pv = Value(Toggle); byte b; return pv != IntPtr.Zero && Fn<GetBool>(pv, 18)(pv, out b) == 0 ? (object)(b != 0) : null; }
  public static void Set(bool on) { Put(Toggle, f => { IntPtr o; return Fn<MakeBool>(f, 17)(f, (byte)(on ? 1 : 0), out o) == 0 ? o : IntPtr.Zero; }); }
  // 0-100, or -1 when it isn't available
  public static int GetStrength() { IntPtr pv = Value(Strength); uint u; return pv != IntPtr.Zero && Fn<GetU32>(pv, 12)(pv, out u) == 0 ? (int)Math.Min(100, u) : -1; }
  // Windows only stores a new strength; the screen picks it up when night light is switched on. So while it is on,
  // "on" is sent again right after (no flicker): that is what makes the change show at once, like Settings' slider.
  public static void SetStrength(int x) {
    uint u = (uint)Math.Max(0, Math.Min(100, x));
    Put(Strength, f => { IntPtr o; return Fn<MakeU32>(f, 11)(f, u, out o) == 0 ? o : IntPtr.Zero; });
    object on = Get(); if (on is bool && (bool)on) Set(true);
  }
}
'@
} catch {}
function NightState { try { return [NightLight]::Get() } catch { return $null } }
function SetNight($on) { try { [NightLight]::Set([bool]$on) } catch {} }
function NightStrength { try { $v = [NightLight]::GetStrength(); if ($v -ge 0) { return $v } } catch {}; return $null }
$lastN = 'x'
# the handler loads the real values in the background: it reports defaults (off, 100) for its first moments, so open
# it now and only start reporting a little later
$null = NightState; $null = NightStrength; $nightFrom = (Get-Date).AddSeconds(3)

function AirplaneOn {
  try { $r = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) $radioList; return (($r.Count -gt 0) -and -not ($r | Where-Object { $_.State -eq 'On' })) }
  catch { return $false }
}

# Windows Core Audio (master volume + mute)
try {
  Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float level, Guid ctx); int j();
  int GetMasterVolumeLevelScalar(out float level);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid ctx);
  int GetMute(out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public class Audio {
  static IAudioEndpointVolume Vol() {
    var e = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice d = null; Marshal.ThrowExceptionForHR(e.GetDefaultAudioEndpoint(0, 1, out d));
    IAudioEndpointVolume v = null; var id = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, 0, out v));
    return v;
  }
  public static float Volume {
    get { float v = -1; Marshal.ThrowExceptionForHR(Vol().GetMasterVolumeLevelScalar(out v)); return v; }
    set { Marshal.ThrowExceptionForHR(Vol().SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, value)), Guid.Empty)); }
  }
  public static bool Mute {
    get { bool m = false; Marshal.ThrowExceptionForHR(Vol().GetMute(out m)); return m; }
    set { Marshal.ThrowExceptionForHR(Vol().SetMute(value, Guid.Empty)); }
  }
}
'@
} catch {}

# GPU usage (%), only while the app asks for it ("gpu on" / "gpu off"). Windows only exposes it through the
# "GPU Engine" performance counters (one per process and engine): the 3D engines are summed per graphics card and
# the busiest card is reported, like Task Manager does.
$gpuOn = $false; $gpuTick = 0; $gpuRefresh = 0; $counters = @{}
function GpuUsage {
  if ($script:gpuRefresh -le 0) {
    # processes come and go, so pick up the current instances every 10 seconds
    $script:gpuRefresh = 5
    $names = (New-Object System.Diagnostics.PerformanceCounterCategory('GPU Engine')).GetInstanceNames() | Where-Object { $_ -like '*engtype_3D*' }
    foreach ($n in $names) { if (-not $counters.ContainsKey($n)) { $c = New-Object System.Diagnostics.PerformanceCounter('GPU Engine', 'Utilization Percentage', $n); $null = $c.NextValue(); $counters[$n] = $c } }
    foreach ($k in @($counters.Keys)) { if ($names -notcontains $k) { $counters[$k].Dispose(); $counters.Remove($k) } }
  }
  $script:gpuRefresh--
  $perCard = @{}
  foreach ($k in @($counters.Keys)) {
    try { $v = $counters[$k].NextValue() } catch { continue }
    $card = ($k -replace '.*(luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+).*', '$1')
    $perCard[$card] = ($perCard[$card] + $v)
  }
  $gpu = 0; foreach ($v in $perCard.Values) { if ($v -gt $gpu) { $gpu = $v } }
  [math]::Round([math]::Min(100, $gpu))
}

while ($true) {
  # prefer a session that is actually playing (the "current" one can be a paused tab or app). Browsers can have
  # several playing at once (a song and a muted video): stay with the one already shown, so the title does not flip.
  $s = $null; $count = 0
  try {
    $all = @($mgr.GetSessions()); $count = $all.Count
    $playing = @($all | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
    if ($playing.Count -gt 1) {
      foreach ($x in $playing) {
        try { $p = Await ($x.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]); if ("$($p.Title)|$($p.Artist)" -eq $key) { $s = $x; break } } catch {}
      }
      if (-not $s) { $c = $mgr.GetCurrentSession(); if ($c -and $c.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { $s = $c } }
    }
    if (-not $s -and $playing.Count) { $s = $playing[0] }
    if (-not $s) { $s = $mgr.GetCurrentSession() }
    if (-not $s -and $count -gt 0) { $s = $all[0] }
  } catch { $s = $mgr.GetCurrentSession() }

  # every command that came in since the last round (dragging the volume slider sends many: only the last one counts)
  $quit = $false; $newVol = $null; $newB = $null; $newNs = $null
  while ($cmd.IsCompleted) {
    $line = $cmd.Result
    if ($null -eq $line) { $quit = $true; break }   # parent closed stdin: exit
    $cmd = $stdin.ReadLineAsync()
    $line = $line.Trim()
    if ($line -like 'vol *') { $newVol = $line.Substring(4) }
    elseif ($line -like 'bright *') { $newB = $line.Substring(7) }
    elseif ($line -match '^nightstr (\d+)$') { $newNs = [int]$Matches[1] }
    elseif ($line -match '^radio (WiFi|Bluetooth) (on|off)$') { SetRadio $Matches[1] ($Matches[2] -eq 'on'); $tick = 0; $lastRs = $null }
    elseif ($line -match '^night (on|off)$') { SetNight ($Matches[1] -eq 'on'); $tick = 0 }
    elseif ($line -eq 'wifiscan') { try { [WlanScanner]::Scan() } catch {} }
    elseif ($line -match '^power (eff|bal|perf)$') { try { [PowerMode]::Set($Matches[1]) } catch {}; $tick = 0 }
    elseif ($line -eq 'mute') { try { [Audio]::Mute = -not [Audio]::Mute } catch {} }
    elseif ($line -eq 'gpu on') { $gpuOn = $true; $gpuTick = 0 }
    elseif ($line -eq 'gpu off') { $gpuOn = $false; foreach ($c in $counters.Values) { $c.Dispose() }; $counters.Clear(); $gpuRefresh = 0 }
    elseif ($s) {
      switch ($line) {
        'toggle' { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
        'next'   { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
        'prev'   { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
      }
      $tick = 0
    }
  }
  if ($quit) { break }
  if ($null -ne $newVol) { try { [Audio]::Volume = [float]::Parse($newVol, [Globalization.CultureInfo]::InvariantCulture) } catch {} }
  if ($null -ne $newB) { SetBrightness $newB; $tick = 0 }
  if ($null -ne $newNs) { try { [NightLight]::SetStrength($newNs) } catch {}; $tick = 0 }

  # system volume: report whenever it changes (hardware keys, other apps, or our own slider)
  try {
    $v = [math]::Round([Audio]::Volume, 3); $m = [Audio]::Mute
    if ($v -ne $lastV -or $m -ne $lastM) { $lastV = $v; $lastM = $m; Emit @{ type = 'vol'; v = $v; mute = $m } }
  } catch {}

  # microphone / camera in use (like the iPhone's orange and green dots): an app has started using it and not stopped
  if ($tick -eq 2) {
    $pm = InUse 'microphone'; $pc = InUse 'webcam'
    if ($pm -ne $lastPm -or $pc -ne $lastPc) { $lastPm = $pm; $lastPc = $pc; Emit @{ type = 'priv'; mic = $pm; cam = $pc } }
  }

  if ($tick -le 0) {
    $tick = 4
    # airplane mode = radios exist and none of them (Wi-Fi, Bluetooth, mobile) is on
    $a = AirplaneOn
    if ($a -ne $lastA) { $lastA = $a; Emit @{ type = 'air'; on = $a } }
    $rs = RadioStates
    if ($rs -ne $lastRs) { $lastRs = $rs; $p2 = $rs.Split('|'); Emit @{ type = 'radios'; wifi = $(if ($p2[0]) { $p2[0] } else { $null }); bt = $(if ($p2[1]) { $p2[1] } else { $null }) } }
    $b = Brightness
    if ($b -ne $lastB) { $lastB = $b; Emit @{ type = 'bright'; v = $b } }
    $pw = $null; try { $pw = [PowerMode]::Get() } catch {}
    if ($pw -ne $lastP) { $lastP = $pw; Emit @{ type = 'power'; mode = $pw } }
    $nl = NightState; $ns = NightStrength
    if ((Get-Date) -ge $nightFrom -and "$nl|$ns" -ne $lastN) { $lastN = "$nl|$ns"; Emit @{ type = 'night'; on = $nl; strength = $ns } }
    if (-not $s) { Emit @{ type = 'state'; active = $false; sessions = $count } }
    else {
      try {
        $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $pb = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
        $k = "$($p.Title)|$($p.Artist)"
        if ($k -ne $key) { $key = $k; $needArt = $true }
        Emit @{
          type = 'state'; active = $true; title = $p.Title; artist = $p.Artist
          playing = ($pb.PlaybackStatus -eq 'Playing')
          pos = [math]::Round($tl.Position.TotalSeconds, 1); end = [math]::Round($tl.EndTime.TotalSeconds, 1)
          app = $s.SourceAppUserModelId
        }
        if ($needArt -and $p.Thumbnail) {
          try {
            $rs = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
            # PowerShell 5 sees the stream as a bare COM object, so the .NET wrapper is called through reflection
            $st = $asStream.Invoke($null, @($rs))
            $ms = New-Object System.IO.MemoryStream; $st.CopyTo($ms)
            $bytes = $ms.ToArray()
            $mime = if ($bytes.Length -gt 3 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { 'image/png' } elseif ($bytes.Length -gt 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8) { 'image/jpeg' } else { 'image/png' }
            if ($bytes.Length -gt 0) { Emit @{ type = 'art'; mime = $mime; data = [Convert]::ToBase64String($bytes) } }
            $needArt = $false
          } catch {}
        }
      } catch {}
    }
  }
  # GPU usage every 2 seconds, while it is shown
  if ($gpuOn) {
    if ($gpuTick -le 0) { $gpuTick = 8; try { Emit @{ type = 'gpu'; gpu = (GpuUsage) } } catch { Emit @{ type = 'gpu'; gpu = $null } } }
    $gpuTick--
  }

  $tick--
  Start-Sleep -Milliseconds 250
}
