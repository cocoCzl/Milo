param(
    [Parameter(Mandatory)][string] $Package,
    [Parameter(Mandatory)][string] $Output,
    [switch] $SaveOnly
)
. "$PSScriptRoot/windows-product-ui.ps1"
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
Assert-Check ($build.profile -eq 'release' -and $build.productFeatures -eq '[]') 'Ordinary Release required'
$installer = Join-Path $Package $build.installer.name
Assert-Check ((Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant() -eq $build.installer.sha256) 'Installer hash mismatch'
$root = Join-Path $env:RUNNER_TEMP ('milo-install-' + [Guid]::NewGuid().ToString('N'))
$install = Join-Path $root 'Milo 中文 空格 #%25'
$document = Join-Path $root '合成 笔记 #%25.md'
$progId = 'io.github.milo.editor.Markdown'
$commandKey = "Software\Classes\$progId\shell\open\command"
$uninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo'
$registry = [Microsoft.Win32.Registry]::CurrentUser
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MiloInstallerUi {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetMenuString(IntPtr menu, uint item, StringBuilder text, int max, uint flags);
    [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr menu, int index);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, UIntPtr wParam, IntPtr lParam);
}
'@

Assert-Check ($null -eq $registry.OpenSubKey("Software\Classes\$progId")) 'Refuse to touch existing Milo ProgID'
New-Item -ItemType Directory $root | Out-Null
[IO.File]::WriteAllText($document, "# Synthetic NSIS test`r`n`r`n仅合成文件。 #%`r`n", [Text.UTF8Encoding]::new($true))
$documentHash = (Get-FileHash $document).Hash
$observations = [Collections.Generic.List[object]]::new()
$defaults = @{}
$userChoices = @{}
$process = $null
$report = [ordered]@{ sourceSha = $build.sourceSha; version = $build.version; installerSha256 = $build.installer.sha256; passed = $false; observations = $observations; limitations = @('Same-version reinstall only; no cross-version upgrade acceptance', 'Native window/WebView startup, hide/restore and menu quit are not full editing GUI acceptance', 'Existing runner WebView2 does not test missing-runtime download or offline deployment', 'Unsigned; SmartScreen trust and interactive installer pages need real desktop validation') }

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
    $report.saveOnly = $SaveOnly.IsPresent
    if ($SaveOnly) {
        # Independent fresh runner. Preserve the full installation gate below,
        # including its existing save cases, even if this job fails.
        Assert-Check (-not (Test-Path (Join-Path $env:APPDATA 'io.github.milo.editor'))) 'Expected a clean synthetic profile'
        & "$PSScriptRoot/test-windows-save-targets.ps1" -Executable (Join-Path $install 'milo.exe') -Output (Join-Path $Output 'save-targets') -IncludeSafety
    } else {

    # Launch the INSTALLED ordinary product. No probe, diagnostics or automation IPC.
    $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $install 'milo.exe'))
    $start.UseShellExecute = $false
    $start.ArgumentList.Add($document)
    $process = [Diagnostics.Process]::Start($start)
    $handle = Wait-ProductMainWindow $process
    $children = @()
    Wait-Observed {
        $script:children = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object { $_.ParentProcessId -eq $process.Id })
        $script:children.Count -gt 0
    } 'installed WebView2 child process' 30
    $observations.Add([ordered]@{ stage = 'installed-ordinary-launch'; pid = $process.Id; windowHandle = $handle.ToInt64(); windowTitle = [MiloProductUi]::Describe($handle).Text; webviewChildren = @($children | Select-Object ProcessId, ParentProcessId, ExecutablePath) })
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
    . "$PSScriptRoot/test-windows-shortcuts.ps1"
    Test-InstalledShortcuts -Handle $handle -Output $Output -Report $report
    # CloseMainWindow resolves MainWindowHandle again, potentially closing a helper.
    Assert-Check ([MiloProductUi]::PostMessage($handle,0x10,[UIntPtr]::Zero,[IntPtr]::Zero)) 'Could not request normal window close'
    # Product complete_close("window") intentionally hides; it does not quit.
    Wait-Observed { -not [MiloInstallerUi]::IsWindowVisible($handle) } 'normal window-close hides installed product' 45
    Assert-Check (-not $process.HasExited) 'Window close unexpectedly terminated the resident app'
    $observations.Add([ordered]@{ stage = 'normal-window-close'; hidden = $true; resident = $true })
    $activate = [Diagnostics.ProcessStartInfo]::new((Join-Path $install 'milo.exe'))
    $activate.UseShellExecute = $false
    $second = [Diagnostics.Process]::Start($activate)
    Assert-Check ($second.WaitForExit(30000)) 'Ordinary installed second process did not exit'
    Assert-Check ($second.ExitCode -eq 0) 'Ordinary installed second process failed'
    Wait-Observed { [MiloInstallerUi]::IsWindowVisible($handle) } 'duplicate startup restores original main window' 30
    Assert-Check ((Wait-ProductMainWindow $process) -eq $handle) 'Restored a different main window'
    $observations.Add([ordered]@{ stage = 'ordinary-installed-repeat-launch'; originalPid = $process.Id; secondaryPid = $second.Id; secondaryExitCode = $second.ExitCode; originalWindowRestored = $true })
    # Invoke the real native Quit menu with WM_COMMAND. No custom product IPC,
    # diagnostic feature or probe; this goes through normal exit protection.
    $menu = [MiloInstallerUi]::GetSubMenu([MiloInstallerUi]::GetMenu($handle), 0)
    Assert-Check ($menu -ne [IntPtr]::Zero) 'Installed native Milo menu not found'
    $quitId = [uint32]::MaxValue
    $quitLabel = ''
    for ($index = 0; $index -lt [MiloInstallerUi]::GetMenuItemCount($menu); $index++) {
        $text = [Text.StringBuilder]::new(256)
        [void][MiloInstallerUi]::GetMenuString($menu, $index, $text, $text.Capacity, 0x400)
        if ($text.ToString() -match 'Quit Milo|退出 Milo') {
            $quitId = [MiloInstallerUi]::GetMenuItemID($menu, $index)
            $quitLabel = $text.ToString()
            break
        }
    }
    Assert-Check ($quitId -ne [uint32]::MaxValue) 'Actual Quit Milo menu action not found'
    Assert-Check ([MiloInstallerUi]::PostMessage($handle, 0x111, [UIntPtr]::new($quitId), [IntPtr]::Zero)) 'Could not invoke installed Quit menu'
    Wait-Observed { $process.HasExited } 'normal native-menu quit via product frontend' 45
    $observations.Add([ordered]@{ stage = 'normal-menu-quit'; label = $quitLabel; exitCode = $process.ExitCode })
    Assert-Check ($process.ExitCode -eq 0) 'Installed product exited with error'
    # Keep independent failure evidence for both input paths. A failed
    # comparison remains fatal, even if every later installation check passes.
    $report.quitFailures = @()
    foreach ($suite in @('menu-quit', 'menu-quit-append')) {
        $append = $suite -eq 'menu-quit-append'
        $caseOutput = Join-Path $Output $suite
        try {
            & "$PSScriptRoot/test-windows-menu-quit.ps1" -Executable (Join-Path $install 'milo.exe') -Output $caseOutput -AppendControl:$append
            $quit = Get-Content "$caseOutput/menu-quit-report.json" -Raw | ConvertFrom-Json
            Assert-Check ($quit.passed -and $quit.appendControl -eq $append) "$suite did not complete"
        } catch {
            $report.quitFailures += @{ suite = $suite; error = $_.Exception.Message; stack = $_.ScriptStackTrace }
        }
        Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) "$suite still running"
        # Only the disposable runner's synthetic profile. Never recover an
        # earlier failed comparison's draft into the other control.
        $syntheticProfile = Join-Path $env:APPDATA 'io.github.milo.editor'
        if (Test-Path -LiteralPath $syntheticProfile) {
            Move-Item -LiteralPath $syntheticProfile -Destination "$caseOutput/synthetic-profile"
        }
    }
    & "$PSScriptRoot/test-windows-save-targets.ps1" -Executable (Join-Path $install 'milo.exe') -Output (Join-Path $Output 'save-targets') -IncludeSafety
    & "$PSScriptRoot/test-windows-task-export.ps1" -Executable (Join-Path $install 'milo.exe') -Output (Join-Path $Output 'task-export')
    & "$PSScriptRoot/test-windows-system-print.ps1" -Executable (Join-Path $install 'milo.exe') -Document (Join-Path $Output 'task-export/tasks.md') -Output (Join-Path $Output 'system-print')
    & "$PSScriptRoot/test-windows-pdf-export.ps1" -Executable (Join-Path $install 'milo.exe') -Document (Join-Path $Output 'task-export/tasks.md') -Output (Join-Path $Output 'direct-pdf')
    Run-Installer $installer "/S /D=$install" 'same-version-reinstall'
    Check-Installed 'same-version-reinstall-inspection'
    Assert-Check ((Get-FileHash $insideDocument).Hash -eq $insideHash) 'Reinstall changed a user document'
    }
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
    if (-not $SaveOnly) {
        Assert-Check ($report.quitFailures.Count -eq 0) "W-01 failed: $(($report.quitFailures | ForEach-Object { $_.suite }) -join ', ')"
    }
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
