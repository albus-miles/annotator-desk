param([long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("A5CD92FF-29BE-454C-8D04-D82879FB3F1B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDesktopManager {
  [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr hwnd, out bool current);
  [PreserveSig] int GetWindowDesktopId(IntPtr hwnd, out Guid desktop);
  [PreserveSig] int MoveWindowToDesktop(IntPtr hwnd, ref Guid desktop);
}
public static class DesktopProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  static IDesktopManager Manager() { return (IDesktopManager)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("AA509086-5CA9-4C25-8F95-589D3C07B48A"))); }
  public static string Desktop(long hwnd) { Guid id; Marshal.ThrowExceptionForHR(Manager().GetWindowDesktopId(new IntPtr(hwnd), out id)); return id.ToString(); }
  public static bool Current(long hwnd) { bool current; Marshal.ThrowExceptionForHR(Manager().IsWindowOnCurrentVirtualDesktop(new IntPtr(hwnd), out current)); return current; }
}
'@
$settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops'
$desktops = @()
for ($i=0; $i -lt $settings.VirtualDesktopIDs.Length; $i+=16) {
  $bytes = [byte[]]$settings.VirtualDesktopIDs[$i..($i+15)]
  $desktops += ([guid]::new($bytes)).ToString()
}
@{
  desktop = [DesktopProbe]::Desktop($WindowHandle)
  onCurrent = [DesktopProbe]::Current($WindowHandle)
  current = ([guid]::new([byte[]]$settings.CurrentVirtualDesktop)).ToString()
  desktops = $desktops
  foreground = [DesktopProbe]::GetForegroundWindow().ToInt64()
} | ConvertTo-Json -Compress
