#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
. (Join-Path $PSScriptRoot 'NativeMonitor.ps1')

function Publish-Config([string]$Path, [byte[]]$Bytes) {
    $temporary = "$Path.$PID.tmp"
    try {
        [IO.File]::WriteAllBytes($temporary, $Bytes)
        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temporary, $Path, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $Path)
        }
    } finally {
        [IO.File]::Delete($temporary)
    }
}

try {
    $selection = [Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($selection.id -notmatch '^101\d{6}$' -or $selection.name -notmatch '^[^\r\n=\[\]\x00-\x1f]{1,80}$') {
        throw '选择的位置无效。'
    }
    foreach ($part in $selection.longitude, $selection.latitude) {
        if ($null -ne $part -and $part -notmatch '^[+-]?\d{1,3}(?:\.\d{2})?$') { throw '经纬度格式无效。' }
    }
    $ini = Join-Path $PSScriptRoot 'plugins\WeatherPro.ini'
    $graph = Join-Path $PSScriptRoot 'location.json'
    $restart = Stop-NativeWeatherMonitor $PSScriptRoot
    try {
        $original = [IO.File]::ReadAllBytes($ini)
        $content = [IO.File]::ReadAllText($ini, $utf8)
        $fields = [ordered]@{
            location_id = $selection.id
            location_name = $selection.name
            loc_longitude = [string]$selection.longitude
            loc_latitude = [string]$selection.latitude
            auto_locating = 'false'
            api_type = 'api_weather.com.cn'
            time_slot = 'realtime'
        }
        $updated = [regex]::Replace($content, '(?ms)(^\[weatherpro\][^\r\n]*\r?\n)(.*?)(?=^\[|\z)', {
            param($match)
            $body = $match.Groups[2].Value
            foreach ($key in $fields.Keys) {
                $body = $body -replace "(?im)^\s*$key[ \t]*=[^\r\n]*(?:\r?\n|$)", ''
            }
            $lines = foreach ($key in $fields.Keys) { "$key = $($fields[$key])" }
            $newLine = [Environment]::NewLine
            $match.Groups[1].Value + ($lines -join $newLine) + $newLine + $body
        })
        if ($updated -notmatch '(?m)^\[weatherpro\]') { throw '天气插件配置缺少 weatherpro 段。' }
        $bytes = [byte[]](@(0xef, 0xbb, 0xbf) + @($utf8.GetBytes($updated)))
        Publish-Config $ini $bytes
        try {
            Publish-Config $graph ($utf8.GetBytes(($selection | ConvertTo-Json -Depth 3)))
        } catch {
            Publish-Config $ini $original
            throw
        }
    } finally {
        if ($restart) { Start-NativeWeatherMonitor $PSScriptRoot }
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
