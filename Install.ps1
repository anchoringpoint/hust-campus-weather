#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\HustCampusWeather'),
    [string]$PackageDirectory,
    [string]$QWeatherHost,
    [switch]$SkipQWeather,
    [switch]$SkipStartup,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (!$PackageDirectory) { $PackageDirectory = Join-Path $PSScriptRoot 'packages' }
$root = [IO.Path]::GetFullPath($InstallRoot)
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'dependencies.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$exe = Join-Path $root 'TrafficMonitor.exe'
$appConfig = Join-Path $root 'qweather.json'
$marker = Join-Path $root '.hust-campus-weather'
$taskName = 'HustCampusWeather-RainAlert'
$utf8 = [Text.UTF8Encoding]::new($true)
$powerShellExe = Join-Path $env:windir 'System32\WindowsPowerShell\v1.0\powershell.exe'
. (Join-Path $PSScriptRoot 'NativeMonitor.ps1')

function Get-Package($Package, [string]$Bundled, [string]$Scratch) {
    $candidate = Join-Path $Bundled $Package.name
    if (!(Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $candidate = Join-Path $Scratch $Package.name
        Write-Host "正在下载 $($Package.name)"
        & "$env:SystemRoot\System32\curl.exe" -q --fail --location --silent --show-error --connect-timeout 15 --max-time 240 --output $candidate $Package.url
        if ($LASTEXITCODE -ne 0) { throw "下载失败 $($Package.name)，curl 退出码 $LASTEXITCODE" }
    }
    if ((Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash -ne $Package.sha256) {
        throw "SHA-256 校验失败 $($Package.name)"
    }
    return $candidate
}

function Test-VcRuntime {
    foreach ($name in 'mfc140u.dll', 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll') {
        $item = Get-Item -LiteralPath (Join-Path $env:windir "System32\$name") -ErrorAction SilentlyContinue
        if (!$item -or $item.VersionInfo.FileMajorPart -ne 14 -or $item.VersionInfo.FileMinorPart -lt 44) { return $false }
    }
    return $true
}

function Install-VcRuntime([string]$Scratch) {
    if (Test-VcRuntime) { return }
    Write-Host '正在安装 Microsoft Visual C++ x64 运行库，Windows 可能请求管理员授权。'
    $runtime = Join-Path $Scratch 'vc_redist.x64.exe'
    Invoke-WebRequest -Uri 'https://aka.ms/vc14/vc_redist.x64.exe' -OutFile $runtime -UseBasicParsing -TimeoutSec 120
    $signature = Get-AuthenticodeSignature -LiteralPath $runtime
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=Microsoft Corporation(?:,|$)') {
        throw 'Microsoft Visual C++ 安装程序签名校验失败'
    }
    $result = Start-Process -FilePath $runtime -Verb RunAs -ArgumentList '/install','/quiet','/norestart' -Wait -PassThru -WindowStyle Hidden
    if ($result.ExitCode -notin 0, 1638, 3010 -or !(Test-VcRuntime)) {
        throw "Visual C++ 运行库尚未就绪，安装程序退出码 $($result.ExitCode)"
    }
}

function Remove-SetupFolder([string]$Folder, [string]$Parent) {
    if (!(Test-Path -LiteralPath $Folder)) { return }
    $resolved = (Resolve-Path -LiteralPath $Folder).ProviderPath
    $allowed = [IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    if (!$resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path $resolved -Leaf) -notmatch '^\.hust-weather-(?:setup|stage)-[a-f0-9]{32}$') {
        throw '安装临时目录校验失败'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}

function Install-Files {
    $parent = Split-Path $root -Parent
    if ([string]::IsNullOrWhiteSpace($parent)) { throw '请选择用户可写的安装子目录' }
    [IO.Directory]::CreateDirectory($parent) | Out-Null
    $suffix = [Guid]::NewGuid().ToString('N')
    $scratch = Join-Path $parent ".hust-weather-setup-$suffix"
    $stage = Join-Path $parent ".hust-weather-stage-$suffix"
    try {
        [IO.Directory]::CreateDirectory($scratch) | Out-Null
        $bridge = Join-Path $PSScriptRoot 'bridge\CampusWeather.dll'
        if ((Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash -ne $manifest.bridgeSha256) {
            throw '任务栏联动模块的 SHA-256 校验失败'
        }
        Install-VcRuntime $scratch
        foreach ($component in 'traffic', 'weather', 'node') {
            $zip = Get-Package $manifest.$component $PackageDirectory $scratch
            Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $scratch $component)
        }
        Copy-Item -LiteralPath (Join-Path $scratch 'traffic\TrafficMonitor') -Destination $stage -Recurse
        $plugins = Join-Path $stage 'plugins'
        $vendor = Join-Path $plugins 'vendor'
        $runtime = Join-Path $stage 'runtime'
        [IO.Directory]::CreateDirectory($vendor) | Out-Null
        [IO.Directory]::CreateDirectory($runtime) | Out-Null
        $nodeDirectory = Join-Path $scratch ('node\' + [IO.Path]::GetFileNameWithoutExtension($manifest.node.name))
        Copy-Item -LiteralPath (Join-Path $nodeDirectory 'node.exe'),(Join-Path $nodeDirectory 'LICENSE') -Destination $runtime
        Copy-Item -LiteralPath (Join-Path $scratch 'weather\WeatherPro.dll') -Destination $vendor
        Copy-Item -LiteralPath $bridge -Destination $plugins
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'app') -Destination $stage -Recurse
        foreach ($script in 'RainAlert.ps1','Apply-Location.ps1','NativeMonitor.ps1') {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $script) -Destination $stage
        }
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'bridge\TrafficMonitor-LICENSE.txt'),(Join-Path $PSScriptRoot 'bridge\WeatherPro-LICENSE.txt') -Destination $stage
        @'
[config]
portable_mode = true
'@ | Set-Content -LiteralPath (Join-Path $stage 'global_cfg.ini') -Encoding ascii
        @'
[general]
language = 2052
check_update_when_start = false

[config]
show_task_bar_wnd = true
hide_main_window = true

[task_bar]
tbar_display_item = 0
plugin_display_item = QvgpuGO5
horizontal_arrange = true
show_tool_tip = true
auto_adapt_light_theme = true
auto_set_background_color = true
avoid_overlap_with_widgets = true
'@ | Set-Content -LiteralPath (Join-Path $stage 'config.ini') -Encoding ascii
        $weatherConfig = @'
[weatherpro]
location_id =
location_name =
loc_longitude =
loc_latitude =
api_type = api_weather.com.cn
auto_locating = false
time_slot = realtime
update_interval = 30min
show_weather_in_tooltip = true
draw_weather_icon = true
draw_alerts_notification_dot = true
enable_dual_line_mode = false
format_geo_coords_in_summary = false

[wccs]
icon_style = blue
'@
        [IO.File]::WriteAllText((Join-Path $plugins 'WeatherPro.ini'), $weatherConfig, $utf8)
        $node = Join-Path $root 'runtime\node.exe'
        $entry = Join-Path $root 'app\server.mjs'
        @"
[app]
node = $node
arguments = -- "$entry"
"@ | Set-Content -LiteralPath (Join-Path $plugins 'campus-weather.ini') -Encoding Unicode
        Set-Content -LiteralPath (Join-Path $stage '.hust-campus-weather') -Value 'hust-campus-weather/3' -Encoding ascii
        foreach ($file in 'TrafficMonitor.exe','RainAlert.ps1','Apply-Location.ps1','NativeMonitor.ps1','app\Locate-Windows.ps1','plugins\CampusWeather.dll','plugins\vendor\WeatherPro.dll','runtime\node.exe') {
            Unblock-File -LiteralPath (Join-Path $stage $file)
        }
        [IO.Directory]::Move($stage, $root)
    } finally {
        Remove-SetupFolder $stage $parent
        Remove-SetupFolder $scratch $parent
    }
}

function Upgrade-Files {
    $node = Join-Path $root 'runtime\node.exe'
    if (Get-Process node -ErrorAction SilentlyContinue | Where-Object Path -eq $node) {
        throw '请先关闭任务栏天气小窗，再运行安装程序。'
    }
    $bridge = Join-Path $PSScriptRoot 'bridge\CampusWeather.dll'
    if ((Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash -ne $manifest.bridgeSha256) {
        throw '任务栏联动模块的 SHA-256 校验失败'
    }
    $files = [ordered]@{
        'plugins\CampusWeather.dll' = $bridge
        'RainAlert.ps1' = Join-Path $PSScriptRoot 'RainAlert.ps1'
        'Apply-Location.ps1' = Join-Path $PSScriptRoot 'Apply-Location.ps1'
        'NativeMonitor.ps1' = Join-Path $PSScriptRoot 'NativeMonitor.ps1'
    }
    foreach ($name in 'index.html','style.css','chart.js','weather-icons.js','manifest.webmanifest','precipitation.mjs','server.mjs','location.mjs','location-picker.js','automatic-location.mjs','Locate-Windows.ps1') {
        $files.Add("app\$name", (Join-Path $PSScriptRoot "app\$name"))
    }
    $bak = @{}
    $restart = Stop-NativeWeatherMonitor $root
    try {
        Import-LegacyWeatherLocation $root
        foreach ($file in $files.Keys) {
            $destination = Join-Path $root $file
            $bak[$destination] = if ([IO.File]::Exists($destination)) { [IO.File]::ReadAllBytes($destination) }
            Copy-Item -LiteralPath $files[$file] -Destination $destination -Force
            Unblock-File -LiteralPath $destination
        }
        Set-Content -LiteralPath $marker -Value 'hust-campus-weather/3' -Encoding ascii
    } catch {
        foreach ($destination in $bak.Keys) {
            if ($null -eq $bak[$destination]) { [IO.File]::Delete($destination) }
            else { [IO.File]::WriteAllBytes($destination, [byte[]]$bak[$destination]) }
        }
        throw
    } finally {
        if ($restart) { Start-NativeWeatherMonitor $root }
    }
}

function Set-CredentialPermissions([string]$Path) {
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $security = [Security.AccessControl.FileSecurity]::new()
    $security.SetAccessRuleProtection($true, $false)
    foreach ($identity in $owner, ([Security.Principal.SecurityIdentifier]::new('S-1-5-18')), ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
        $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
    }
    Set-Acl -LiteralPath $Path -AclObject $security
}

function Configure-QWeather([string]$ApiHost) {
    if (!$ApiHost -and (Test-Path -LiteralPath $appConfig -PathType Leaf)) { return }
    if (!$ApiHost) { $ApiHost = Read-Host '可选配置 · 输入和风天气 API Host，直接回车跳过' }
    $ApiHost = $ApiHost.Trim()
    if (!$ApiHost) { return }
    if ($ApiHost -notmatch '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$') {
        throw '请输入控制台显示的和风天气域名'
    }
    $secure = Read-Host '输入和风天气 API Key' -AsSecureString
    $key = [Net.NetworkCredential]::new('', $secure).Password.Trim()
    $secure.Dispose()
    if ($key -cnotmatch '^[A-Za-z0-9_-]{16,128}$') { throw 'API Key 格式无效' }
    $temporary = Join-Path $root ('.qweather-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, '', $utf8)
        Set-CredentialPermissions $temporary
        [IO.File]::WriteAllText($temporary, (@{ apiHost = $ApiHost; apiKey = $key } | ConvertTo-Json), $utf8)
        if ([IO.File]::Exists($appConfig)) {
            [IO.File]::Replace($temporary, $appConfig, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $appConfig)
        }
        Set-CredentialPermissions $appConfig
        Write-Host '和风天气配置已保存。'
    } finally {
        [IO.File]::Delete($temporary)
    }
}

function Register-RainAlert {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $start = [DateTimeOffset]::Now.AddHours(1).ToString('yyyy-MM-ddTHH:mm:sszzz')
    $shell = [Security.SecurityElement]::Escape($powerShellExe)
    $script = [Security.SecurityElement]::Escape((Join-Path $root 'RainAlert.ps1'))
    $directory = [Security.SecurityElement]::Escape($root)
    $xml = @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>所选位置的雨雪预报提醒</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><UserId>$sid</UserId></LogonTrigger>
    <TimeTrigger>
      <Repetition><Interval>PT1H</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
      <StartBoundary>$start</StartBoundary>
    </TimeTrigger>
  </Triggers>
  <Principals><Principal id="WeatherUser"><UserId>$sid</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT2M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="WeatherUser">
    <Exec><Command>$shell</Command><Arguments>-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File &quot;$script&quot;</Arguments><WorkingDirectory>$directory</WorkingDirectory></Exec>
  </Actions>
</Task>
"@
    Register-ScheduledTask -TaskName $taskName -Xml $xml -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
}

try {
    $processor = Get-CimInstance Win32_Processor | Select-Object -First 1
    $build = (Get-CimInstance Win32_OperatingSystem).BuildNumber
    if (![Environment]::Is64BitProcess -or $processor.Architecture -ne 9 -or [int]$build -lt 22000) {
        throw '本安装包支持 Windows 11 x64，请从 64 位 Windows PowerShell 运行。'
    }
    if (Test-Path -LiteralPath $root) {
        $current = if (Test-Path -LiteralPath $marker -PathType Leaf) { (Get-Content $marker -Raw).Trim() } else { '' }
        if ($current -notin 'hust-campus-weather/1','hust-campus-weather/2','hust-campus-weather/3' -or !(Test-Path -LiteralPath $exe)) {
            throw '安装目录已有其他内容，请使用一个新的安装目录。'
        }
        if ($current -ne 'hust-campus-weather/3') { Upgrade-Files }
    } else {
        Write-Host '正在安装任务栏天气…'
        Install-Files
    }
    if (!$SkipQWeather) { Configure-QWeather $QWeatherHost }
    $otherMonitor = Get-Process TrafficMonitor -ErrorAction SilentlyContinue | Where-Object { $_.Path -ne $exe }
    if (!$SkipStartup) {
        if ($otherMonitor) {
            Write-Warning '检测到另一个正在运行的 TrafficMonitor。退出原实例后，再运行安装程序即可登记天气自启动。'
        } else {
            $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
            if (!(Test-Path -LiteralPath $runKey)) { New-Item -Path $runKey | Out-Null }
            Set-ItemProperty -LiteralPath $runKey -Name HustCampusWeather -Value ('"{0}"' -f $exe) -Type String
        }
        if (Test-Path -LiteralPath $appConfig -PathType Leaf) { Register-RainAlert }
    }
    if (!$NoLaunch -and !$otherMonitor -and !(Get-Process TrafficMonitor -ErrorAction SilentlyContinue)) {
        Start-NativeWeatherMonitor $root
    }
    if (!$NoLaunch -and !(Test-Path -LiteralPath (Join-Path $root 'location.json'))) {
        $entry = Join-Path $root 'app\server.mjs'
        Start-Process -FilePath (Join-Path $root 'runtime\node.exe') -ArgumentList ('"{0}"' -f $entry) -WorkingDirectory $root -WindowStyle Hidden
    }
    Write-Host "任务栏天气已安装到 $root"
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
