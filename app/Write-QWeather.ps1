#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
$root = Split-Path $PSScriptRoot -Parent
$destination = Join-Path $root 'qweather.json'
$temporary = Join-Path $root ('.qweather-' + [Guid]::NewGuid().ToString('N') + '.tmp')

function Protect-Credentials([string]$Path) {
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $security = [Security.AccessControl.FileSecurity]::new()
    $security.SetAccessRuleProtection($true, $false)
    foreach ($identity in $owner, ([Security.Principal.SecurityIdentifier]::new('S-1-5-18')), ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
        $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
    }
    Set-Acl -LiteralPath $Path -AclObject $security
}

try {
    $selection = [Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($selection.apiHost -notmatch '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$' -or
        $selection.apiKey -cnotmatch '^[A-Za-z0-9_-]{16,128}$') { exit 1 }
    [IO.File]::WriteAllText($temporary, '', $utf8)
    Protect-Credentials $temporary
    [IO.File]::WriteAllText($temporary, ($selection | ConvertTo-Json -Compress), $utf8)
    if ([IO.File]::Exists($destination)) {
        Protect-Credentials $destination
        [IO.File]::Replace($temporary, $destination, [System.Management.Automation.Language.NullString]::Value)
    } else {
        [IO.File]::Move($temporary, $destination)
    }
} catch {
    exit 1
} finally {
    [IO.File]::Delete($temporary)
}
