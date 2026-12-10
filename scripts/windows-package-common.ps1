Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-Check([bool] $Condition, [string] $Message) {
    if (-not $Condition) { throw $Message }
}

function Read-PeInfo([string] $Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $pe = [BitConverter]::ToInt32($bytes, 0x3c)
    Assert-Check ([BitConverter]::ToUInt32($bytes, $pe) -eq 0x4550) "Not a PE file: $Path"
    return [ordered]@{
        machine = ('0x{0:x4}' -f [BitConverter]::ToUInt16($bytes, $pe + 4))
        subsystem = [BitConverter]::ToUInt16($bytes, $pe + 24 + 68)
    }
}

function Read-BinaryInfo([string] $Path, [string] $IconOutput) {
    $file = Get-Item $Path
    $signature = Get-AuthenticodeSignature $Path
    Add-Type -AssemblyName System.Drawing
    $icon = [Drawing.Icon]::ExtractAssociatedIcon($Path)
    Assert-Check ($null -ne $icon) "Missing associated icon: $Path"
    $stream = [IO.File]::Create($IconOutput)
    try { $icon.Save($stream) } finally { $stream.Dispose(); $icon.Dispose() }
    return [ordered]@{
        name = $file.Name
        size = $file.Length
        sha256 = (Get-FileHash $Path -Algorithm SHA256).Hash.ToLowerInvariant()
        productName = $file.VersionInfo.ProductName
        productVersion = $file.VersionInfo.ProductVersion
        fileVersion = $file.VersionInfo.FileVersion
        pe = Read-PeInfo $Path
        signature = $signature.Status.ToString()
        iconSha256 = (Get-FileHash $IconOutput -Algorithm SHA256).Hash.ToLowerInvariant()
    }
}

function Wait-Observed([scriptblock] $Check, [string] $Label, [int] $Seconds = 30) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    do {
        if (& $Check) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for observable state: $Label"
}
