param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Only disposable Windows runner'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Export evidence directory must be fresh'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$clock=[Diagnostics.Stopwatch]::StartNew()
$events=[Collections.Generic.List[object]]::new()
$phase='initialize';$phaseAt=0L;$p=$null;$h=[IntPtr]::Zero
$html=Join-Path $Output 'actual-product-export.html'
$baseline=$env:MILO_EXPORT_BASELINE -eq '1'
$report=[ordered]@{passed=$false;baseline=$baseline;sourceSha=(git rev-parse HEAD).Trim();scope='installed ordinary Release HTML; independent Chromium PDF is NOT Windows system PDF';events=$events}
function Export-Event([string] $Name,$Details=$null) {
 $entry=[ordered]@{atMs=$clock.ElapsedMilliseconds;phase=$script:phase;event=$Name;details=$Details}
 $events.Add($entry)
 $line=$entry | ConvertTo-Json -Depth 8 -Compress
 Add-Content "$Output/stages.jsonl" $line -Encoding utf8
 Write-Host $line
}
function Export-Phase([string] $Name) {
 Export-Event 'phase-complete' @{durationMs=$clock.ElapsedMilliseconds-$script:phaseAt}
 $script:phase=$Name;$script:phaseAt=$clock.ElapsedMilliseconds
 Export-Event 'phase-start'
}
function Export-Evidence([string] $Name) {
 try {Product-DesktopSnapshot "$Output/$Name"} catch {Export-Event 'desktop-evidence-error' $_.Exception.Message}
 if($h -ne [IntPtr]::Zero) {
  try {Product-NativeState $h | ConvertTo-Json -Depth 8 | Set-Content "$Output/$Name-native.json" -Encoding utf8} catch {Export-Event 'native-evidence-error' $_.Exception.Message}
  try {Product-Snapshot $h "$Output/$Name"} catch {Export-Event 'accessibility-evidence-error' $_.Exception.Message}
 }
 try {@(Get-CimInstance Win32_Process | Where-Object {$_.Name -in @('milo.exe','msedgewebview2.exe')} | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate) | ConvertTo-Json -Depth 5 | Set-Content "$Output/$Name-processes.json" -Encoding utf8} catch {Export-Event 'process-evidence-error' $_.Exception.Message}
 @(Get-ChildItem -LiteralPath $Output -Recurse -Force -File | Where-Object {$_.Extension -in @('.html','.tmp')} | Select-Object FullName,Length,LastWriteTimeUtc) | ConvertTo-Json -Depth 4 | Set-Content "$Output/$Name-files.json" -Encoding utf8
}
function Export-Wait([scriptblock] $Check,[string] $Label,[int] $Seconds=30) {
 $start=$clock.ElapsedMilliseconds;$deadline=[DateTime]::UtcNow.AddSeconds($Seconds);$sampleAt=-2000L;$last=''
 Export-Event 'wait-start' @{label=$Label;limitSeconds=$Seconds}
 do {
  if(& $Check){Export-Event 'wait-complete' @{label=$Label;durationMs=$clock.ElapsedMilliseconds-$start};return}
  $exists=Test-Path -LiteralPath $html
  $sample=[ordered]@{processExited=if($p){$p.HasExited}else{$null};foreground=[MiloProductUi]::GetForegroundWindow().ToInt64();htmlExists=$exists;htmlLength=if($exists){(Get-Item -LiteralPath $html).Length}else{0}}
  $key=$sample | ConvertTo-Json -Compress
  if($key -ne $last -or $clock.ElapsedMilliseconds-$sampleAt -ge 2000){Export-Event 'wait-observation' $sample;$last=$key;$sampleAt=$clock.ElapsedMilliseconds}
  Start-Sleep -Milliseconds 200
 } while([DateTime]::UtcNow -lt $deadline)
 Export-Event 'wait-timeout' @{label=$Label;durationMs=$clock.ElapsedMilliseconds-$start}
 Export-Evidence 'timeout-before-cleanup'
 throw "Timed out waiting for observable state: $Label"
}
try {
 Export-Event 'start' @{executable=$Executable;sha256=(Get-FileHash -LiteralPath $Executable).Hash;version=(Get-Item -LiteralPath $Executable).VersionInfo.ProductVersion}
 $image=[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path 'src-tauri/icons/icon.png')))
 $source="# Task export regression`n`n中文导出验证：任务状态、图片与分页。`n`n- [ ] Shape the draft`n- [x] Review the outline`n  - [ ] Nested pending`n  - [x] Nested complete`n`n| Area | Status |`n| --- | --- |`n| Export | Test |`n`n" + '```typescript' + "`nconst product = `"Milo`"`n" + '```' + "`n`n" + '```mermaid' + "`nflowchart LR; A[Start]-->B[End]`n" + '```' + "`n`n![local](data:image/png;base64,$image)`n"
 $path=Join-Path $Output 'tasks.md';[IO.File]::WriteAllText($path,$source)
 Export-Phase 'launch'
 $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false;$start.ArgumentList.Add($path)
 $p=[Diagnostics.Process]::Start($start)
 Export-Wait {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'export product window' 45
 $h=$p.MainWindowHandle
 Export-Phase 'frontend-ready'
 Export-Wait {$null -ne (Product-Button $h 'More actions')} 'product export frontend ready' 45
 Export-Wait {@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq 'tasks.md'}).Count -gt 0} 'export source document loaded'
 Export-Phase 'html-action'
 Product-Click $h 'More actions' "$Output/clicks.jsonl"
 $revealLabel=if($baseline){'Show in Finder'}else{'Show in File Explorer'}
 Export-Wait {$null -ne (Product-Button $h $revealLabel)} 'installed Windows platform reveal label'
 $report.revealLabel=$revealLabel
 Product-Click $h 'Export current document as HTML…' "$Output/clicks.jsonl"
 Export-Phase 'native-save-picker'
 Product-SavePicker $h $html
 Export-Event 'picker-enter-sent' (Product-NativeState $h)
 Export-Phase 'html-file-written'
 Export-Wait {(Test-Path -LiteralPath $html) -and (Get-Item -LiteralPath $html).Length -gt 0} 'actual exported HTML written' 45
 Export-Phase 'html-integrity'
 $bytes=[IO.File]::ReadAllBytes($html);$text=[Text.Encoding]::UTF8.GetString($bytes)
 Assert-Check ($text.StartsWith('<!doctype html>') -and $text.EndsWith('</html>')) 'Export HTML incomplete'
 $report.html=$html;$report.sha256=(Get-FileHash -LiteralPath $html).Hash;$report.bytes=$bytes.Length
 Export-Event 'html-complete' @{path=$html;sha256=$report.sha256;bytes=$bytes.Length}
 Export-Evidence 'export-complete'
 Export-Phase 'independent-html-rendering'
 $env:MILO_EXPORTED_HTML=$html;$env:MILO_OUTLINE_ARTIFACTS=Join-Path $Output 'rendered'
 node scripts/test-task-export-browser.mjs
 Assert-Check ($LASTEXITCODE -eq 0) 'Actual product export HTML/PDF state regression failed'
 Export-Phase 'native-quit'
 Product-Menu $h 0 'Quit Milo'
 Export-Wait {$p.HasExited} 'clean export product quits'
 Assert-Check ($p.ExitCode -eq 0) 'Ordinary export product exit failed'
 Assert-Check ((Get-FileHash -LiteralPath $html).Hash -eq $report.sha256) 'Export HTML changed during quit'
 $report.exitCode=$p.ExitCode;$report.fileIntactAfterExit=$true;$report.passed=$true
 Export-Phase 'complete'
} catch {
 $report.error=$_.Exception.ToString();$report.failedPhase=$phase
 Export-Event 'failure' $report.error
 Export-Evidence 'failure-before-cleanup'
 throw
} finally {
 Export-Phase 'cleanup'
 if($p -and -not $p.HasExited){$report.processAliveBeforeCleanup=$true;$p.Kill($true);$report.forcedFailureCleanup=$true;$report.cleanupExited=$p.WaitForExit(10000)}
 $report.durationMs=$clock.ElapsedMilliseconds
 $report | ConvertTo-Json -Depth 12 | Set-Content "$Output/native-export-report.json" -Encoding utf8
 Export-Event 'cleanup-complete' @{durationMs=$clock.ElapsedMilliseconds-$phaseAt}
}
