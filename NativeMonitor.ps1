function Stop-NativeWeatherMonitor([string]$Root) {
    $binary = Join-Path $Root 'TrafficMonitor.exe'
    $session = (Get-Process -Id $PID).SessionId
    $instances = @(Get-Process TrafficMonitor -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.Path -eq $binary })
    if (!$instances.Count) { return $false }
    if ($instances.Count -ne 1) { throw '检测到多个任务栏天气实例。' }
    if (!('WeatherHostWindow' -as [type])) {
        Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WeatherHostWindow {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr parm1, IntPtr parm2);
}
'@
    }
    $window = [WeatherHostWindow]::FindWindow('TrafficMonitor_r7XZaS4p', 'TrafficMonitor')
    [uint32]$owner = 0
    [WeatherHostWindow]::GetWindowThreadProcessId($window, [ref]$owner) | Out-Null
    if ($owner -ne $instances[0].Id -or ![WeatherHostWindow]::PostMessage($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) -or
        !$instances[0].WaitForExit(8000)) {
        throw '任务栏天气未能正常退出，请关闭其设置窗口后重试。'
    }
    return $true
}

function Start-NativeWeatherMonitor([string]$Root) {
    Start-Process -FilePath (Join-Path $Root 'TrafficMonitor.exe') -WorkingDirectory $Root -WindowStyle Hidden
}

function Import-LegacyWeatherLocation([string]$Root) {
    $destination = Join-Path $Root 'location.json'
    if ([IO.File]::Exists($destination)) { return }
    $ini = Join-Path $Root 'plugins\WeatherPro.ini'
    if (![IO.File]::Exists($ini)) { return }
    $text = [IO.File]::ReadAllText($ini)
    $section = [regex]::Match($text, '(?ms)^\[weatherpro\][^\r\n]*\r?\n(.*?)(?=^\[|\z)').Groups[1].Value
    $fields = @{}
    foreach ($name in 'location_id','location_name','loc_longitude','loc_latitude') {
        $fields[$name] = [regex]::Match($section, "(?m)^[ \t]*$name[ \t]*=[ \t]*([^\r\n]+)").Groups[1].Value.Trim()
    }
    if ($fields.location_id -notmatch '^101\d{6}$' -or !$fields.location_name) { return }
    $place = @{ id = $fields.location_id; name = $fields.location_name; region = ''
        longitude = $fields.loc_longitude; latitude = $fields.loc_latitude }
    $temporary = "$destination.$PID.tmp"
    try {
        [IO.File]::WriteAllText($temporary, ($place | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
        [IO.File]::Move($temporary, $destination)
    } finally {
        [IO.File]::Delete($temporary)
    }
}
