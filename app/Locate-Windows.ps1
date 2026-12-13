#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $type = [Windows.Devices.Geolocation.Geoposition, Windows.Devices.Geolocation, ContentType = WindowsRuntime]
    $locator = New-Object -TypeName ([Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType = WindowsRuntime].FullName)
    $locator.DesiredAccuracy = 'High'
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    $operation = $locator.GetGeopositionAsync([TimeSpan]::FromMinutes(2), [TimeSpan]::FromSeconds(8))
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $point = $task.GetAwaiter().GetResult().Coordinate
    if ($point.PositionSource.ToString() -notin @('WiFi', 'Satellite', 'Cellular')) {
        @{ status = 'unsupported-source' } | ConvertTo-Json -Compress
        exit
    }
    $position = $point.Point.Position
    @{
        status = 'ok'
        longitude = $position.Longitude
        latitude = $position.Latitude
        accuracy = $point.Accuracy
    } | ConvertTo-Json -Compress
} catch {
    $errorCode = $_.Exception.GetBaseException().HResult
    $status = if ($errorCode -eq -2147024891) { 'denied' } else { 'unavailable' }
    @{ status = $status } | ConvertTo-Json -Compress
}
