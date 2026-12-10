param(
    [Parameter(Mandatory)][string] $Package,
    [Parameter(Mandatory)][string] $Output
)
. "$PSScriptRoot/windows-package-common.ps1"
# Installs and edits synthetic HKCU state ONLY on an ephemeral Actions runner.
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_OS -eq 'Windows') 'Only run on an isolated Windows Actions runner'
Assert-Check (-not (Test-Path $Output)) 'Evidence directory must be fresh'
Assert-Check (-not (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo')) 'Refuse to touch an existing Milo installation'
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Refuse to touch an existing Milo process'
New-Item -ItemType Directory $Output | Out-Null
$Output = (Resolve-Path $Output).Path
$Package = (Resolve-Path $Package).Path
$build = Get-Content "$Package/build-report.json" -Raw | ConvertFrom-Json
Assert-Check ($build.sourceSha -eq (git rev-parse HEAD).Trim()) 'Package/source SHA mismatch'
$installer = Join-Path $Package $build.installer.name
Assert-Check ((Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant() -eq $build.installer.sha256) 'Installer hash mismatch'
$root = Join-Path $env:RUNNER_TEMP ('milo-install-' + [Guid]::NewGuid().ToString('N'))
$install = Join-Path $root 'Milo 中文 空格 #%25'
$document = Join-Path $root '合成 笔记 #%25.md'
$progId = 'io.github.milo.editor.Markdown'
$commandKey = "Software\Classes\$progId\shell\open\command"
$uninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo'
$registry = [Microsoft.Win32.Registry]::CurrentUser
Assert-Check ($null -eq $registry.OpenSubKey("Software\Classes\$progId")) 'Refuse to touch existing Milo ProgID'
New-Item -ItemType Directory $root | Out-Null
[IO.File]::WriteAllText($document, "# Synthetic NSIS test`r`n`r`n仅合成文件。 #%`r`n", [Text.UTF8Encoding]::new($true))
$documentHash = (Get-FileHash $document).Hash
$observations = [Collections.Generic.List[object]]::new()
$defaults = @{}
$userChoices = @{}
$process = $null
$report = [ordered]@{ sourceSha = $build.sourceSha; version = $build.version; installerSha256 = $build.installer.sha256; passed = $false; observations = $observations; limitations = @('Same-version reinstall only; no cross-version upgrade acceptance', 'Native window/WebView startup and clean close are not full editing GUI acceptance', 'Existing runner WebView2 does not test missing-runtime download or offline deployment', 'Unsigned; SmartScreen trust and interactive installer pages need real desktop validation') }

function Snapshot-Values([string] $Key) {
    $keyObject = $registry.OpenSubKey($Key)
    if ($null -eq $keyObject) { return '<absent>' }
    try {
        $values = [ordered]@{}
        foreach ($name in @($keyObject.GetValueNames() | Sort-Object)) { $values[$name] = $keyObject.GetValue($name) }
        return ($values | ConvertTo-Json -Compress -Depth 6)
    } finally { $keyObject.Dispose() }
}

function Check-ProtectedState {
    Assert-Check ((Get-FileHash $document).Hash -eq $documentHash) 'Synthetic document changed'
    foreach ($ext in @('md', 'markdown')) {
        $key = $registry.OpenSubKey("Software\Classes\.$ext")
        try { Assert-Check ($key.GetValue('') -eq "Milo.NsisTest.Previous.$ext") "Default .$ext editor was changed" } finally { $key.Dispose() }
        Assert-Check ((Snapshot-Values "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$ext\UserChoice") -ceq $userChoices[$ext]) 'Explorer UserChoice was changed'
        $openWith = $registry.OpenSubKey("Software\Classes\.$ext\OpenWithProgids")
        try { Assert-Check ($null -ne $openWith -and $openWith.GetValueNames().Contains('Milo.NsisTest.Unrelated')) 'Unrelated Open With registration removed' } finally { if ($openWith) { $openWith.Dispose() } }
    }
}

function Check-Installed([string] $Stage) {
    $exe = Join-Path $install 'milo.exe'
    $installedHash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    $observations.Add([ordered]@{ stage = "$Stage-payload-hash"; installedSha256 = $installedHash; expectedPayloadSha256 = $build.application.sha256 })
    Assert-Check ($installedHash -eq $build.application.sha256) 'Installed application differs from audited ordinary Release NSIS payload'
    $key = $registry.OpenSubKey($commandKey)
    try { $command = $key.GetValue('') } finally { if ($key) { $key.Dispose() } }
    Assert-Check ($command -ceq ('"' + $exe + '" "%1"')) 'Association command is missing or incorrectly quoted'
    foreach ($ext in @('md', 'markdown')) {
        $key = $registry.OpenSubKey("Software\Classes\.$ext\OpenWithProgids")
        try { Assert-Check ($key.GetValueNames().Contains($progId)) "Missing .$ext Open With registration" } finally { $key.Dispose() }
    }
    $key = $registry.OpenSubKey($uninstallKey)
    try {
        Assert-Check ($key.GetValue('DisplayName') -eq 'Milo') 'Installed product name mismatch'
        Assert-Check ($key.GetValue('DisplayVersion') -eq $build.version) 'Installed version mismatch'
    } finally { if ($key) { $key.Dispose() } }
    Check-ProtectedState
    $observations.Add([ordered]@{ stage = $Stage; installedBinaryHash = $build.application.sha256; associationCommand = $command; defaultsAndUserChoicePreserved = $true })
}

function Run-Installer([string] $File, [string] $Arguments, [string] $Stage) {
    $p = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru
    Assert-Check ($p.WaitForExit(180000)) "$Stage timed out (no retry)"
    Assert-Check ($p.ExitCode -eq 0) "$Stage returned $($p.ExitCode)"
    $observations.Add([ordered]@{ stage = $Stage; exitCode = $p.ExitCode; arguments = $Arguments })
}

try {
    foreach ($ext in @('md', 'markdown')) {
        $path = "Software\Classes\.$ext"
        $defaults[$ext] = Snapshot-Values $path
        $userChoices[$ext] = Snapshot-Values "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$ext\UserChoice"
        $key = $registry.CreateSubKey($path)
        $key.SetValue('', "Milo.NsisTest.Previous.$ext"); $key.Dispose()
        $key = $registry.CreateSubKey("$path\OpenWithProgids")
        $key.SetValue('Milo.NsisTest.Unrelated', [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None); $key.Dispose()
    }
    $webview = @(Get-ChildItem 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients', 'HKCU:\Software\Microsoft\EdgeUpdate\Clients' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.name -like '*WebView2*' } | Select-Object name, pv)
    $report.webviewBeforeInstall = $webview
    Run-Installer $installer "/S /D=$install" 'first-install'
    Check-Installed 'first-install-inspection'
    $insideDocument = Join-Path $install '用户保留文档.md'
    [IO.File]::WriteAllText($insideDocument, 'synthetic user document inside install directory')
    $insideHash = (Get-FileHash $insideDocument).Hash
    $uninstaller = Read-BinaryInfo "$install/uninstall.exe" "$Output/uninstaller.ico"
    Assert-Check ($uninstaller.signature -eq 'NotSigned') 'Unexpected uninstaller signature'
    $report.uninstaller = $uninstaller

    # Launch the INSTALLED ordinary product. No probe, diagnostics or automation IPC.
    $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $install 'milo.exe'))
    $start.UseShellExecute = $false
    $start.ArgumentList.Add($document)
    $process = [Diagnostics.Process]::Start($start)
    Wait-Observed { $process.Refresh(); -not $process.HasExited -and $process.MainWindowHandle -ne [IntPtr]::Zero } 'installed main window' 45
    $handle = $process.MainWindowHandle
    $children = @()
    Wait-Observed {
        $script:children = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object { $_.ParentProcessId -eq $process.Id })
        $script:children.Count -gt 0
    } 'installed WebView2 child process' 30
    $observations.Add([ordered]@{ stage = 'installed-ordinary-launch'; pid = $process.Id; windowHandle = $handle.ToInt64(); windowTitle = $process.MainWindowTitle; webviewChildren = @($children | Select-Object ProcessId, ParentProcessId, ExecutablePath) })
    # Preserve optional accessibility/screenshot evidence; do not call it full GUI acceptance.
    try {
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
        $report.syntheticFilenameAccessible = $false
        try {
            Wait-Observed {
                $elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
                $names = @($elements | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique)
                $names | ConvertTo-Json | Set-Content "$Output/accessibility-names.json" -Encoding utf8
                $report.syntheticFilenameAccessible = @($names | Where-Object { $_ -like '*合成 笔记 #%25*' }).Count -gt 0
                $report.syntheticFilenameAccessible
            } 'optional accessible synthetic document tab' 30
        } catch { $report.accessibilityObservation = $_.Exception.Message }
        $bounds = $window.Current.BoundingRectangle
        $bitmap = [Drawing.Bitmap]::new([int]$bounds.Width, [int]$bounds.Height)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        try { $graphics.CopyFromScreen([int]$bounds.X, [int]$bounds.Y, 0, 0, $bitmap.Size); $bitmap.Save("$Output/installed-window.png") } finally { $graphics.Dispose(); $bitmap.Dispose() }
    } catch { $report.optionalGuiEvidenceError = $_.Exception.Message }
    Assert-Check ($process.CloseMainWindow()) 'Could not request normal window close'
    Wait-Observed { $process.HasExited } 'normal clean close via product frontend' 45
    $observations.Add([ordered]@{ stage = 'normal-close'; exitCode = $process.ExitCode })
    Assert-Check ($process.ExitCode -eq 0) 'Installed product exited with error'
    Run-Installer $installer "/S /D=$install" 'same-version-reinstall'
    Check-Installed 'same-version-reinstall-inspection'
    Assert-Check ((Get-FileHash $insideDocument).Hash -eq $insideHash) 'Reinstall changed a user document'
    # NSIS _?= must be last and unquoted; execute an evidence copy to allow deletion.
    Copy-Item "$install/uninstall.exe" "$root/uninstall-test.exe"
    Run-Installer "$root/uninstall-test.exe" "/S _?=$install" 'uninstall'
    Wait-Observed { -not (Test-Path "$install/milo.exe") -and -not (Test-Path "$install/uninstall.exe") } 'application files removed'
    Assert-Check ($null -eq $registry.OpenSubKey($uninstallKey)) 'Uninstall registration remains'
    Assert-Check ($null -eq $registry.OpenSubKey("Software\Classes\$progId")) 'Milo ProgID remains'
    foreach ($ext in @('md', 'markdown')) {
        $key = $registry.OpenSubKey("Software\Classes\.$ext\OpenWithProgids")
        try { Assert-Check (-not $key.GetValueNames().Contains($progId)) 'Milo Open With registration remains' } finally { $key.Dispose() }
    }
    Check-ProtectedState
    Assert-Check ((Get-FileHash $insideDocument).Hash -eq $insideHash) 'Uninstall removed/changed a user document'
    $observations.Add([ordered]@{ stage = 'uninstall-inspection'; appAndUninstallerRemoved = $true; uninstallRegistrationRemoved = $true; associationCandidateRemoved = $true; previousDefaultsPreserved = $true; syntheticDocumentsIntact = $true })
    $report.passed = $true
} catch {
    $report.error = $_.Exception.ToString()
    throw
} finally {
    # No force-close of real user work: this is a disposable runner with synthetic files.
    # A failed clean close stays a failure even if process cleanup is necessary.
    if ($process -and -not $process.HasExited) { $process.Kill($true); $report.forcedCleanupAfterFailure = $true }
    $report.syntheticRoot = $root
    $report.priorExtensionValues = $defaults
    $report.userChoices = $userChoices
    $report | ConvertTo-Json -Depth 15 | Set-Content "$Output/install-report.json" -Encoding utf8
    Copy-Item "$Package/build-report.json", $document $Output
    Write-Host ($report | ConvertTo-Json -Depth 15)
}
