[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$ForceTest,
    [switch]$TestNotification,
    [ValidateSet('Rain', 'RainShift', 'Severe', 'Clear', 'Minute', 'MinuteEnding')]
    [string]$TestScenario = 'Rain'
)

$ErrorActionPreference = 'Stop'
$culture = [Globalization.CultureInfo]::InvariantCulture
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$newLine = [Environment]::NewLine
$chinaZone = [TimeZoneInfo]::FindSystemTimeZoneById('China Standard Time')
$title = '雨雪提醒'
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
$now = [DateTimeOffset]::UtcNow
$placePath = Join-Path $PSScriptRoot 'location.json'
$configPath = Join-Path $PSScriptRoot 'qweather.json'

function Read-SelectedPlace {
    if (![IO.File]::Exists($placePath)) { return $null }
    $place = [IO.File]::ReadAllText($placePath, $utf8) | ConvertFrom-Json
    if ($place.id -notmatch '^101\d{6}$' -or [string]::IsNullOrWhiteSpace($place.name)) { throw '天气位置无效' }
    return $place
}

function Format-Point($Longitude, $Latitude) {
    [double]$lon = 0
    [double]$lat = 0
    if ([double]::TryParse([string]$Longitude, [Globalization.NumberStyles]::Float, $culture, [ref]$lon) -and
        [double]::TryParse([string]$Latitude, [Globalization.NumberStyles]::Float, $culture, [ref]$lat) -and
        [Math]::Abs($lon) -le 180 -and [Math]::Abs($lat) -le 90) {
        return $lon.ToString('0.00', $culture) + ',' + $lat.ToString('0.00', $culture)
    }
}

function Convert-Time([string]$Text) {
    $time = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse($Text, $culture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$time)) {
        return $time.ToUniversalTime()
    }
}

function Format-Time([DateTimeOffset]$Time, [DateTimeOffset]$Reference) {
    $local = [TimeZoneInfo]::ConvertTime($Time, $chinaZone)
    if ($local.Date -eq [TimeZoneInfo]::ConvertTime($Reference, $chinaZone).Date) { return $local.ToString('HH:mm') }
    return $local.ToString('M/d HH:mm')
}

function Read-State([string]$Path) {
    $data = $null
    if ([IO.File]::Exists($Path)) {
        $data = [IO.File]::ReadAllText($Path, $utf8) | ConvertFrom-Json
    }
    return [ordered]@{
        active = ($data.active -eq $true)
        lastNotifiedAt = $data.lastNotifiedAt
        seenTimes = @($data.seenTimes | Where-Object { $_ })
        lastSevere = ($data.lastSevere -eq $true)
        minute = [ordered]@{
            active = ($data.minute.active -eq $true)
            lastNotifiedAt = $data.minute.lastNotifiedAt
            seenTimes = @($data.minute.seenTimes | Where-Object { $_ })
            stopNotified = ($data.minute.stopNotified -eq $true)
        }
    }
}

function Write-State([string]$Path, [System.Collections.IDictionary]$State) {
    $temporary = "$Path.$PID.tmp"
    try {
        [IO.File]::WriteAllText($temporary, ($State | ConvertTo-Json -Depth 5), $utf8)
        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temporary, $Path, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $Path)
        }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Get-Weather([string]$ApiHost, [string]$Route, [string]$ApiKey, [string]$Query) {
    $responsePath = [IO.Path]::GetTempFileName()
    $url = 'https://' + $ApiHost + $Route + '?' + $Query
    try {
        $curlArgs = @('-q', '-s', '--compressed', '--connect-timeout', '6', '--max-time', '12',
            '--header', '@-', '--output', $responsePath, '--write-out', '%{http_code}', $url)
        $httpStatus = "X-QW-Api-Key: $ApiKey" | & $curl @curlArgs
        if ($LASTEXITCODE -ne 0) { throw "curl 退出码 $LASTEXITCODE" }
        if ($httpStatus -ne '200') { throw "HTTP $httpStatus" }
        $body = [IO.File]::ReadAllText($responsePath, $utf8) | ConvertFrom-Json
        if ($Route -notlike '/weather/v1/hourly/*' -and [string]$body.code -ne '200') { throw "和风天气返回状态 $($body.code)" }
        return $body
    } finally {
        [IO.File]::Delete($responsePath)
    }
}

function Update-Hourly($Forecast, [System.Collections.IDictionary]$State, [DateTimeOffset]$Now) {
    $rows = @($Forecast.hours | Select-Object -First 5)
    if ($rows.Count -ne 5) { throw '逐小时预报不足五条' }
    $hits = @(
        foreach ($row in $rows) {
            $time = Convert-Time $row.forecastTime
            if ($null -eq $time -or [string]::IsNullOrWhiteSpace($row.condition.text)) { throw '逐小时预报缺少时间或天气' }
            $probability = $row.precipitation.probability
            $valid = $probability -is [ValueType] -and $probability -isnot [bool] -and $probability -ge 0 -and $probability -le 1
            if ($row.condition.text -match '雨|雪|冰|雹' -or ($valid -and $probability -ge 0.4)) {
                $percent = if ($valid) { "$([Math]::Round(100 * $probability, 2))%" } else { '概率未知' }
                [pscustomobject]@{ Time = $time; Text = $row.condition.text; Probability = $percent }
            }
        }
    )
    if (!$hits.Count) {
        $State.active = $false
        $State.seenTimes = @()
        $State.lastSevere = $false
        return $null
    }
    $times = @($hits | ForEach-Object { $_.Time.ToString('o') })
    $last = Convert-Time $State.lastNotifiedAt
    $overlap = @($times | Where-Object { $_ -in $State.seenTimes }).Count -gt 0
    $cooling = $null -ne $last -and ($Now - $last).TotalHours -lt 4
    $severe = @($hits | Where-Object { $_.Text -match '冻雨|大雪|暴雪|暴雨|冰雹' }).Count -gt 0
    $upgrade = $State.active -and $severe -and !$State.lastSevere
    $suppress = $State.active -and ($cooling -or $overlap) -and !$upgrade
    $State.seenTimes = @((@($State.seenTimes) + $times) | Sort-Object -Unique)
    if ($suppress) { return $null }

    $State.active = $true
    $State.lastNotifiedAt = $Now.ToString('o')
    $State.lastSevere = $State.lastSevere -or $severe
    $heading = if ($upgrade) { '雨雪升级 · 未来 5 小时' } else { '未来 5 小时雨雪预报' }
    $lines = $hits | ForEach-Object { "$(Format-Time $_.Time $Now) $($_.Text) $($_.Probability)" }
    return (@($heading) + $lines) -join $newLine
}

function Update-Minute($Forecast, [System.Collections.IDictionary]$State, [DateTimeOffset]$Now) {
    $rows = @(
        foreach ($row in $Forecast.minutely) {
            $time = Convert-Time $row.fxTime
            $amount = 0.0
            if ($null -eq $time -or ![double]::TryParse($row.precip, [Globalization.NumberStyles]::Float, $culture, [ref]$amount) -or
                [double]::IsNaN($amount) -or [double]::IsInfinity($amount) -or $amount -lt 0) { throw '分钟预报时间或降水量无效' }
            if ($time.AddMinutes(5) -gt $Now -and $time -le $Now.AddHours(2)) {
                [pscustomobject]@{ Time = $time; Amount = $amount; Type = [string]$row.type }
            }
        }
    )
    $rows = @($rows | Sort-Object Time)
    if (!$rows.Count) { throw '分钟预报缺少未来两小时数据' }
    $wet = @($rows | Where-Object Amount -gt 0)
    if (!$wet.Count) {
        $State.active = $false
        $State.seenTimes = @()
        $State.stopNotified = $false
        return $null
    }

    $first = $wet[0]
    $times = @($wet | ForEach-Object { $_.Time.ToString('o') })
    $recent = @($State.seenTimes | ForEach-Object { Convert-Time $_ } | Where-Object { $_ -and $_ -ge $Now.AddMinutes(-15) } | Sort-Object)
    $same = $State.active -and $recent.Count -gt 0 -and
        $first.Time -le $recent[-1].AddMinutes(15) -and $wet[-1].Time -ge $recent[0].AddMinutes(-15)
    if (!$same) {
        $State.seenTimes = @()
        $State.stopNotified = $false
    }
    $State.active = $true
    $State.seenTimes = @((@($State.seenTimes) + $times) | Sort-Object -Unique)
    $kind = switch ($first.Type) { snow { '雪' } rain { '雨' } default { '降水' } }
    $summary = ([string]$Forecast.summary -replace '\s+', ' ').Trim()
    $ongoing = $rows[0].Amount -gt 0 -and $first.Time -le $Now.AddMinutes(5)
    $stop = $rows | Where-Object { $_.Time -gt $first.Time -and $_.Amount -eq 0 } | Select-Object -First 1
    $credibleStop = $ongoing -and $null -ne $stop -and !($wet | Where-Object Time -gt $stop.Time)
    if ($credibleStop -and !$State.stopNotified) {
        $minutes = [Math]::Max(0, [Math]::Ceiling(($stop.Time - $Now).TotalMinutes))
        $message = if ($summary -match '分钟.*(?:停|结束)') { $summary } else { '预计约 {0} 分钟后{1}停' -f $minutes, $kind }
        $detail = "$(Format-Time $stop.Time $Now) 左右结束"
        $State.stopNotified = $true
    } elseif (!$same) {
        $minutes = [Math]::Max(0, [Math]::Ceiling(($first.Time - $Now).TotalMinutes))
        $message = if ($ongoing -and $summary -notmatch '分钟.*(?:后|内).*开始') { '未来 2 小时有{0}，已临近或开始' -f $kind }
            elseif ($summary -match '分钟.*(?:后|内).*?(?:下|开始|降)') { $summary }
            else { '预计约 {0} 分钟后开始{1}' -f $minutes, $kind }
        $detail = "$(Format-Time $first.Time $Now) · 预计 $($first.Amount.ToString('0.##', $culture)) 毫米/5 分钟"
    } else {
        return $null
    }
    $State.lastNotifiedAt = $Now.ToString('o')
    if ($message.Length -gt 70) { $message = $message.Substring(0, 69) + '…' }
    return "临近降水 · $message$newLine$detail"
}

function Show-WeatherNotice([string]$Title, [string]$Body) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $icon = [Windows.Forms.NotifyIcon]::new()
    $delivery = @{ shown = $false; done = $false }
    try {
        $icon.Icon = [Drawing.SystemIcons]::Information
        $icon.Text = $Title
        $icon.add_BalloonTipShown({ $delivery.shown = $true }.GetNewClosure())
        $icon.add_BalloonTipClosed({ $delivery.done = $true }.GetNewClosure())
        $icon.add_BalloonTipClicked({ $delivery.done = $true }.GetNewClosure())
        $icon.Visible = $true
        $icon.ShowBalloonTip(8500, $Title, $Body, [Windows.Forms.ToolTipIcon]::Info)
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            [Windows.Forms.Application]::DoEvents()
            if ($delivery.done) { break }
            Start-Sleep -Milliseconds 100
        } while ($timer.ElapsedMilliseconds -lt 11000)
        return $delivery.shown
    } finally {
        $icon.Visible = $false
        $icon.Dispose()
    }
}

function Get-TestForecast([string]$Scenario, [DateTimeOffset]$Now) {
    $hour = [DateTimeOffset]::new($Now.Year, $Now.Month, $Now.Day, $Now.Hour, 0, 0, [TimeSpan]::Zero)
    $hourly = @(
        foreach ($step in 1..5) {
            $text, $pop = '多云', '10'
            if ($Scenario -in 'Rain', 'RainShift', 'Severe' -and $step -eq 2) { $text, $pop = '小雨', '20' }
            if ($Scenario -in 'Rain', 'RainShift', 'Severe' -and $step -eq 3) { $text, $pop = '阴', '40' }
            if ($Scenario -eq 'RainShift' -and $step -eq 4) { $text, $pop = '小雪', '60' }
            if ($Scenario -eq 'Severe' -and $step -eq 2) { $text, $pop = '冻雨', '80' }
            [pscustomobject]@{ forecastTime = $hour.AddHours($step).ToString('o'); condition = @{text = $text}; precipitation = @{probability = [double]$pop / 100} }
        }
    )
    $origin = $hour.AddMinutes(5 * [Math]::Floor($Now.Minute / 5))
    $minutely = @(
        foreach ($step in 0..24) {
            $amount = '0'
            if (($Scenario -eq 'Minute' -and $step -ge 7) -or ($Scenario -eq 'MinuteEnding' -and $step -lt 16)) { $amount = '0.2' }
            [pscustomobject]@{ fxTime = $origin.AddMinutes($step * 5).ToString('o'); precip = $amount; type = 'rain' }
        }
    )
    $summary = switch ($Scenario) { Minute { '35分钟后开始下小雨' } MinuteEnding { '80分钟后雨就停了' } default { '未来两小时无降水' } }
    return @(@{ hours = $hourly }, @{ minutely = $minutely; summary = $summary })
}

function Save-ObservedCondition {
    $entry = Join-Path $PSScriptRoot 'app\server.mjs'
    if (![IO.File]::Exists($entry)) { $entry = Join-Path $PSScriptRoot 'CampusWeather\server.mjs' }
    if (![IO.File]::Exists($entry)) { return }
    $node = Join-Path $PSScriptRoot 'runtime\node.exe'
    if (![IO.File]::Exists($node)) {
        $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    }
    if ($node) { & $node $entry --record-current 2>$null | Out-Null }
}

$lock = $null
try {
    if ($TestNotification) {
        $shown = Show-WeatherNotice $title '这是一条来自任务栏天气的测试通知。'
        @{ posted = $true; bannerShown = $shown } | ConvertTo-Json -Compress
        exit 0
    }
    if (!$DryRun -and !$ForceTest) {
        try { Save-ObservedCondition } catch {}
    }
    if (!$ForceTest -and ![IO.File]::Exists($configPath)) {
        if ($DryRun) { Write-Output '请先在天气小窗配置和风天气' }
        exit 0
    }
    $place = $null
    $point = $null
    $stateName = 'hust_rain_alert_test_state.json'
    if (!$ForceTest) {
        $place = Read-SelectedPlace
        if (!$place) {
            if ($DryRun) { Write-Output '请先在天气小窗选择位置' }
            exit 0
        }
        $point = Format-Point $place.longitude $place.latitude
        $stateName = "hust_rain_alert_$($place.id)_$point" + '_state.json'
        $title = "$($place.name) 雨雪提醒"
        if ($title.Length -gt 63) { $title = $title.Substring(0, 63) }
    }
    $statePath = Join-Path $PSScriptRoot $stateName
    if (!$DryRun) {
        try { $lock = [IO.File]::Open("$statePath.lock", 'OpenOrCreate', 'ReadWrite', 'None') }
        catch [IO.IOException] {
            if (($_.Exception.HResult -band 0xFFFF) -in 32, 33) { exit 0 }
            throw
        }
    }
    $state = Read-State $statePath
    $problems = [Collections.Generic.List[string]]::new()
    $hourlyData = $null
    $minuteData = $null
    if ($ForceTest) {
        $hourlyData, $minuteData = Get-TestForecast $TestScenario $now
    } else {
        $settings = [IO.File]::ReadAllText($configPath, $utf8) | ConvertFrom-Json
        $apiHost = ([string]$settings.apiHost).Trim()
        $key = ([string]$settings.apiKey).Trim()
        if ($apiHost -notmatch '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$' -or
            $key -cnotmatch '^[A-Za-z0-9_-]{16,128}$') { throw '请在天气小窗配置有效的和风天气 API Host 和密钥' }
        if (!$point) {
            $lookup = Get-Weather $apiHost '/geo/v2/city/lookup' $key "location=$($place.id)&range=cn&lang=zh"
            $expectedName = $place.name -replace '[市县区旗]$', ''
            $matched = $lookup.location | Where-Object { $_.id -eq $place.id -and ($_.name -replace '[市县区旗]$', '') -eq $expectedName } | Select-Object -First 1
            if ($matched) { $point = Format-Point $matched.lon $matched.lat }
            if (!$point) { throw '当前城市缺少坐标，请在天气小窗补充经纬度' }
        }
        $query = "location=$point&lang=zh"
        $lon, $lat = $point.Split(',')
        try { $hourlyData = Get-Weather $apiHost "/weather/v1/hourly/$lat/$lon" $key 'hours=5&localTime=true&lang=zh' }
        catch { $problems.Add("逐小时预报：$($_.Exception.Message)") }
        try { $minuteData = Get-Weather $apiHost '/v7/minutely/5m' $key $query }
        catch { $problems.Add("分钟预报：$($_.Exception.Message)") }
    }
    $hourNotice = $null
    $minuteNotice = $null
    if ($null -ne $hourlyData) {
        try { $hourNotice = Update-Hourly $hourlyData $state $now }
        catch { $problems.Add("逐小时预报：$($_.Exception.Message)"); $hourlyData = $null }
    }
    if ($null -ne $minuteData) {
        try { $minuteNotice = Update-Minute $minuteData $state.minute $now }
        catch { $problems.Add("分钟预报：$($_.Exception.Message)"); $minuteData = $null }
    }
    $sections = @(@($minuteNotice, $hourNotice) | Where-Object { $_ })
    $posted = $false
    $bannerShown = $false
    if (!$DryRun -and $sections.Count) {
        if (!$ForceTest) {
            $latest = Read-SelectedPlace
            if ($latest.id -ne $place.id -or $latest.longitude -ne $place.longitude -or $latest.latitude -ne $place.latitude) { exit 0 }
        }
        $body = ($sections -join ($newLine * 2)) + $newLine + '来源：和风天气'
        if ($ForceTest) { $body = "测试通知$newLine$body" }
        $bannerShown = Show-WeatherNotice $title $body
        $posted = $true
    }
    if (!$DryRun -and ($null -ne $hourlyData -or $null -ne $minuteData)) { Write-State $statePath $state }
    if ($DryRun -or $ForceTest) {
        [pscustomobject]@{
            wouldNotify = ($sections.Count -gt 0); posted = $posted; bannerShown = $bannerShown
            hourlyAvailable = ($null -ne $hourlyData); minuteAvailable = ($null -ne $minuteData)
            notification = $sections -join ($newLine * 2); state = $state
        } | ConvertTo-Json -Depth 6
    }
    if ($problems.Count) {
        foreach ($problem in $problems) { [Console]::Error.WriteLine($problem) }
        exit 1
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $lock) { $lock.Dispose() }
}
