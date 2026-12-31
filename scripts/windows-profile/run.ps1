param([ValidateSet('pilot','1','2','3')][string]$Trial)
. "$PSScriptRoot/../windows-product-ui.ps1"
. "$PSScriptRoot/disk.ps1"
. "$PSScriptRoot/interact.ps1"

Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true' -and $env:MILO_PROFILE_RUNNER -eq 'github-hosted' -and
    $env:GITHUB_EVENT_NAME -eq 'workflow_dispatch') 'Disposable hosted Windows desktop only'
Assert-Check (-not (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo')) 'Existing installation'
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Existing Milo process'
foreach($base in @($env:APPDATA,$env:LOCALAPPDATA)){
    Assert-Check (-not (Test-Path (Join-Path $base 'io.github.milo.editor'))) 'Existing app profile'
}
$package=Join-Path $env:RUNNER_TEMP 'profile-package'
$Output=Join-Path $env:RUNNER_TEMP 'milo-metrics'
$files=Join-Path $env:RUNNER_TEMP 'milo-documents'
$install=Join-Path $env:RUNNER_TEMP 'milo-installed'
$exe=Join-Path $install 'milo.exe'
$build=Get-Content "$package/build-report.json" -Raw | ConvertFrom-Json
Assert-Check ($build.sourceSha -eq $env:GITHUB_SHA -and $build.profile -eq 'release' -and $build.productFeatures -eq '[]') 'Ordinary Release of this SHA required'
$installer=Join-Path $package $build.installer.name
Assert-Check ((Get-FileHash $installer).Hash -eq $build.installer.sha256) 'NSIS SHA mismatch'
New-Item -ItemType Directory $Output | Out-Null
node scripts/windows-profile/fixtures.mjs $files "$Output/fixtures.json"
Assert-Check ($LASTEXITCODE -eq 0) 'Could not create fixtures'
$os=Get-CimInstance Win32_OperatingSystem
$report=[ordered]@{
    trial=$Trial;sha=$build.sourceSha;version=$build.version;features=$build.productFeatures
    run=$env:GITHUB_RUN_ID;attempt=$env:GITHUB_RUN_ATTEMPT;installer=$build.installer;app=$build.application
    command=$build.command;rust=$build.rust;disk=[ordered]@{};complete=$false
    environment=[ordered]@{os=$os.Caption;build=$os.BuildNumber;osVersion=$os.Version;memoryKiB=$os.TotalVisibleMemorySize
        freeKiB=$os.FreePhysicalMemory;logical=[Environment]::ProcessorCount;runner=$env:RUNNER_ARCH
        image=$env:ImageOS;imageVersion=$env:ImageVersion;locale=(Get-UICulture).Name
        cpu=@(Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors)
        desktop=@([MiloProductUi]::GetSystemMetrics(0),[MiloProductUi]::GetSystemMetrics(1))}
}
$phase='install'
$p=$null;$sampler=$null;$h=[IntPtr]::Zero
try {
    Assert-Check (-not (Test-Path $install)) 'Expected empty installation target'
    $setup=Start-Process $installer -ArgumentList "/S /D=$install" -PassThru
    Assert-Check ($setup.WaitForExit(180000) -and $setup.ExitCode -eq 0) 'Installer failed'
    Assert-Check ((Get-FileHash $exe).Hash -eq $build.application.sha256 -and (Get-Item $exe).VersionInfo.ProductVersion -eq $build.version) 'Installed binary mismatch'
    Record-Disk 'installed'
    Assert-Check ($report.disk.installed.install.skipped -eq 0) 'Incomplete install footprint'
    # Windows PowerShell includes .NET Framework Process counters. The driver is pwsh 7.
    $phase='sampler'
    $sampler=Start-Process powershell.exe -NoNewWindow -PassThru -ArgumentList @(
        '-NoProfile','-NonInteractive','-File',('"'+$PSScriptRoot+'\sample.ps1"'),('"'+$Output+'"'),$PID,('"'+$exe+'"')
    ) -RedirectStandardError "$Output/sampler-error.txt" -RedirectStandardOutput "$Output/sampler-out.txt"
    Wait-Observed {
        Assert-Check (-not $sampler.HasExited) 'No Process counter stream'
        Test-Path "$Output/ready"
    } 'sampler warmup'
    Start-Sleep -Seconds 5
    Start-Main 'first'
    Observe 'home'
    Record-Disk 'firstHome'
    $null=Await-Ui 'new document button' {Control 'New document'}
    $t=Now-Ms
    Assert-Check ([MiloProductUi]::Chord(@(0x11,0x4e)) -eq 4) 'Ctrl+N failed'
    Foreground-Field (Await-Editor 'Untitled' 1)
    Emit 'action' 'create' $t
    Observe 'blank'
    Close-All
    Visit-Notes 1
    Observe 'tabs1'
    Visit-Notes 5 2
    Observe 'tabs5'
    Visit-Notes 10 6
    Observe 'tabs10'
    Visit-Notes 20 11
    Observe 'tabs20'

    # Switch by keyboard from the selected tab, not by opening a new file.
    $selected=Selected-Tab 20
    Foreground-Field $selected
    $t=Now-Ms
    Assert-Check ([MiloProductUi]::Chord(@(0x24)) -eq 2) 'Home input failed'
    Foreground-Field (Await-Editor 'note-01.md' 20)
    Emit 'action' 'switch' $t
    Assert-Check ([MiloProductUi]::PostMessage($h,0x10,[UIntPtr]::Zero,[IntPtr]::Zero)) 'Window close failed'
    $null=Await-Ui 'hidden resident window' {-not [MiloProductUi]::IsWindowVisible($h)}
    Observe 'hidden20'
    Assert-Check (-not [MiloProductUi]::IsWindowVisible($h)) 'Unexpected window reappearance'
    $t=Now-Ms
    $second=Start-Forward ''
    $null=Await-Ui 'same HWND restored' {[MiloProductUi]::IsWindowVisible($h) -and [MiloProductUi]::GetForegroundWindow() -eq $h}
    Foreground-Field (Await-Editor 'note-01.md' 20)
    Emit 'action' 'activate' $t
    Check-Sender $second
    Observe 'restored20'
    Close-All
    Observe 'closed' 120
    foreach($i in 1..5){
        Visit-Notes 5
        Close-All
        Observe "loop$i"
    }
    Save-Control
    Stop-Main 'first'
    Record-Disk 'firstExit'

    # Recreate the process for each workload. Shared runtime and profile stay warm.
    foreach($name in 'note-01','large','long','untyped','javascript','tables','pictures','mixed'){
        Start-Main $name
        if($name -eq 'note-01'){Observe 'restart'}
        Visit "$name.md" 1
        Observe $name
        if($name -in 'tables','pictures','mixed'){
            Switch-Mode "$name.md" 'Read'
            Observe "$name-read"
            $images=@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Image -and $_.Current.Name -match '^MiloPicture\d$'})
            $report[$name]=@{imageElements=$images.Count;diagramTitles=@(Named 'Mermaid').Count
                startNodes=@(Named 'StartNode').Count;endNodes=@(Named 'EndNode').Count}
        }
        if($name -eq 'mixed'){
            Switch-Mode 'mixed.md' 'Source'
            Observe 'source'
            Switch-Mode 'mixed.md' 'Edit'
            Observe 'edit-again'
        }
        Close-All
        Stop-Main $name
    }
    Record-Disk 'lastExit'
    $phase='final-fixture-check'
    foreach($entry in (Get-Content "$Output/fixtures.json" -Raw | ConvertFrom-Json)){
        $expectedHash=if($entry.name -eq 'save.md'){$report.saveHash}else{$entry.sha256}
        Assert-Check ((Get-FileHash (Join-Path $files $entry.name)).Hash -eq $expectedHash) "Unexpected file change: $($entry.name)"
    }
    $report.complete=$true
} catch {
    $report.failure=@{stage=$phase;message=$_.Exception.Message;where=$_.ScriptStackTrace}
    try {
        if($p -and -not $p.HasExited -and $h -ne [IntPtr]::Zero){
            $report.controls=@(Product-Elements $h | Select-Object -First 80 | ForEach-Object {
                $c=$_.Current
                @($c.ControlType.ProgrammaticName,($c.Name -replace '(?s)^(.{0,80}).*','$1'),$c.IsEnabled,$c.IsOffscreen,$c.HasKeyboardFocus) -join '|'
            })
            if([MiloProductUi]::GetForegroundWindow() -eq $h){Product-DesktopSnapshot "$Output/failure"}
        }
    }catch{$report.captureError=$_.Exception.Message}
    throw
} finally {
    [IO.File]::WriteAllText("$Output/stop",'')
    if($sampler){$report.collectorOk=$sampler.WaitForExit(15000) -and $sampler.ExitCode -eq 0}
    $report | ConvertTo-Json -Depth 8 | Set-Content "$Output/report.json" -Encoding utf8
    if(Test-Path "$Output/sampler-error.txt"){Get-Content "$Output/sampler-error.txt"}
}
Assert-Check $report.collectorOk 'Collector incomplete'
