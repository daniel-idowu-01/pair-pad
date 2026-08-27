# Brings a Chrome window to the foreground/topmost by matching a substring
# of its process command line (e.g. a --window-position=X,Y launch arg).
#
# Needed because ffmpeg's gdigrab desktop capture only shows whatever's
# actually on top on screen — a browser window launched in the background
# (e.g. behind an editor/IDE window) won't appear in the recording even
# though Playwright can drive it fine. gdigrab's alternative per-window
# capture mode (`-i title=...`) was tried and rejected: it uses legacy GDI
# BitBlt, which can't read Chrome's GPU-composited surface and produces
# solid black frames. Desktop-mode capture + explicitly foregrounding the
# window first is the combination that actually works.
param([string]$MatchArg)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@

$procs = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
  Where-Object { $_.CommandLine -like "*$MatchArg*" -and $_.CommandLine -notlike "*--type=*" }

foreach ($p in $procs) {
  $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($proc -and $proc.MainWindowHandle -ne 0) {
    [Win32]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null   # SW_RESTORE
    [Win32]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
    Write-Output "Foregrounded PID $($proc.Id), handle $($proc.MainWindowHandle)"
  }
}
