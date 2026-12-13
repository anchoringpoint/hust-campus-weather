#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ZigPath)

$ErrorActionPreference = 'Stop'
$zig = (Resolve-Path -LiteralPath $ZigPath).ProviderPath
$output = Join-Path $PSScriptRoot '.build'
[IO.Directory]::CreateDirectory($output) | Out-Null

$exports = [ordered]@{
    kernel32 = @('GetModuleFileNameW','GetPrivateProfileStringW','GetCurrentThreadId','LoadLibraryW','GetProcAddress','lstrcpyW')
    user32 = @('EnumThreadWindows','GetClassNameW','GetWindowTextW','SendMessageW','FindWindowW','IsIconic','ShowWindow','SetForegroundWindow')
    shell32 = @('ShellExecuteW')
    comctl32 = @('SetWindowSubclass','RemoveWindowSubclass','DefSubclassProc')
    shlwapi = @('StrStrW')
}
$imports = foreach ($part in $exports.GetEnumerator()) {
    $name = $part.Key
    $definition = Join-Path $output "$name.def"
    $library = Join-Path $output "$name.lib"
    (@("LIBRARY $name.dll", 'EXPORTS') + $part.Value) | Set-Content -LiteralPath $definition -Encoding ascii
    & $zig dlltool -m i386:x86-64 -d $definition -l $library
    if ($LASTEXITCODE -ne 0) { throw "无法生成 $name 导入库" }
    $library
}

$source = Join-Path $PSScriptRoot 'bridge.cpp'
$object = Join-Path $output 'bridge.obj'
$dll = Join-Path $PSScriptRoot 'CampusWeather.dll'
$options = @('-target', 'x86_64-windows-msvc', '-std=c++20', '-O2', '-ffreestanding', '-nostdlib', '-nostdinc',
    '-Wno-unused-command-line-argument', '-fno-rtti', '-fno-exceptions', '-fno-stack-protector', '-fno-builtin')
& $zig c++ @options -c $source -o $object
if ($LASTEXITCODE -ne 0) { throw '构建插件失败' }
& $zig lld-link /dll /noentry /nodefaultlib /dynamicbase /nxcompat /Brepro "/out:$dll" "/implib:$output\CampusWeather.lib" $object @imports
if ($LASTEXITCODE -ne 0) { throw '链接插件失败' }
Get-FileHash -LiteralPath $dll -Algorithm SHA256
