param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output,[switch] $Baseline,[switch] $AppendControl)
. "$PSScriptRoot/windows-product-ui.ps1"
. "$PSScriptRoot/windows-quit-input.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Only disposable Windows runner'
New-Item -ItemType Directory -Force $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$checks=[Collections.Generic.List[object]]::new()
$report=[ordered]@{baseline=$Baseline.IsPresent;appendControl=$AppendControl.IsPresent;executable=$Executable;checks=$checks;passed=$false;scope='installed ordinary Release; OS menu WM_COMMAND, Unicode SendInput and UIAutomation; not IME acceptance'}
$p=$null
try {
 $cleanPath=Join-Path $Output 'clean.md'
 [IO.File]::WriteAllText($cleanPath,'CLEAN_NAMED_TAB')
 $initial=[Diagnostics.ProcessStartInfo]::new($Executable);$initial.UseShellExecute=$false;$initial.ArgumentList.Add($cleanPath)
 $p=[Diagnostics.Process]::Start($initial)
 Wait-Observed {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'ordinary application main window' 45
 $h=$p.MainWindowHandle
 Wait-Observed {$null -ne (Product-Button $h 'New document')} 'ordinary frontend ready' 45
 Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq 'clean.md'}).Count -gt 0} 'initial clean document loaded'
 Product-Menu $h 1 'New Document'
 Product-Click $h 'Source'
 $draft="# W-01 native menu quit`n`nUNSAVED_中文_001"
 if($Baseline){
  Product-Type $h $draft
 } else {
  $seed=if($AppendControl){"# W-01 native menu quit"}else{'REPLACE_CONTROL'}
  Product-Type $h $seed
  Test-QuitInput 'ordinary' $seed $draft -Append:$AppendControl
 }
 Product-Snapshot $h "$Output/dirty-before-quit"
 $checks.Add(@{stage='dirty-source-before-quit';source=(Product-Value (Product-Source $h));pid=$p.Id;visible=[MiloProductUi]::IsWindowVisible($h)})
 Product-Menu $h 0 'Quit Milo'
 if($Baseline) {
  Wait-Observed {$p.HasExited} 'baseline native Quit bypasses confirmation' 15
  $checks.Add(@{stage='baseline-quit';processExited=$p.HasExited;exitCode=$p.ExitCode;hiddenOnly=$false;unsavedConfirmationObserved=$false})
  $report.reproduced=$true
 } else {
  Wait-Observed {$null -ne (Product-Button $h 'Keep editing')} 'unsaved close confirmation'
  Assert-Check (-not $p.HasExited -and [MiloProductUi]::IsWindowVisible($h)) 'Quit terminated or hid dirty app'
  Product-Snapshot $h "$Output/dirty-quit-confirmation"
  $after=$draft+"`nAFTER_CANCEL"
  Test-QuitInput 'cancel' $draft $after -Append:$AppendControl -Cancel
  Product-Menu $h 0 'Quit Milo'
  Test-QuitInput 'repeat-cancel' $after ($after+"`nAFTER_SECOND_CANCEL") -Append:$AppendControl -Cancel
  if($AppendControl){
   Product-Menu $h 0 'Quit Milo'
   Product-Click $h 'Discard changes'
   Wait-Observed {$p.HasExited} 'explicit discard exits append control'
   Assert-Check ($p.ExitCode -eq 0) 'Append control quit failed'
   $report.passed=$true
   return
  }
  # A clean named tab plus two independently dirty drafts. Discarding one
  # must not approve exit for the remaining draft; cancellation stays editable.
  Product-Menu $h 1 'New Document'
  Product-Click $h 'Source'
  Product-Type $h 'SECOND_DIRTY_002'
  Product-Menu $h 0 'Quit Milo'
  Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.Name -like '*2 documents remaining*'}).Count -gt 0} 'two dirty documents reviewed individually'
  Product-Click $h 'Discard changes'
  Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.Name -like '*1 document remaining*'}).Count -gt 0} 'remaining dirty document still protected'
  Assert-Check (-not $p.HasExited) 'First discard bypassed remaining dirty tab'
  Test-QuitInput 'remaining' 'SECOND_DIRTY_002' 'REMAINING_EDIT_AFTER_CANCEL' -Cancel
  Product-Menu $h 0 'Quit Milo'
  Product-Click $h 'Discard changes'
  Wait-Observed {$p.HasExited} 'explicit final discard exits'
  $checks.Add(@{stage='mixed-tabs-discard-cancel';exitCode=$p.ExitCode;remainingDraftEditable=$true})

  function Start-Product([string] $Path = '') {
   $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false
   if($Path){$start.ArgumentList.Add($Path)}
   $script:p=[Diagnostics.Process]::Start($start)
   Wait-Observed {$script:p.Refresh();-not $script:p.HasExited -and $script:p.MainWindowHandle -ne [IntPtr]::Zero} 'product relaunch' 45
   $script:h=$script:p.MainWindowHandle
   Wait-Observed {$null -ne (Product-Button $script:h 'New document')} 'frontend relaunch ready' 45
   if($Path) {
    $name=[IO.Path]::GetFileName($Path)
    Wait-Observed {@(Product-Elements $script:h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq $name}).Count -gt 0} 'requested document loaded'
   }
  }
  # Actual clean quit must remain possible. No blanket exit block.
  Start-Product
  Product-Menu $h 0 'Quit Milo'
  Wait-Observed {$p.HasExited} 'clean application quits normally'
  $checks.Add(@{stage='clean-quit';exitCode=$p.ExitCode})

  Start-Product
  Product-Menu $h 1 'New Document'
  Product-Click $h 'Source'
  $saveText='SAVE_FROM_QUIT_中文_003'
  Product-Type $h $saveText
  Product-Menu $h 0 'Quit Milo'
  Product-Click $h 'Save and close'
  $savePath=Join-Path $Output '菜单保存 中文 #%25.md'
  Product-SavePicker $h $savePath
  Wait-Observed {$p.HasExited} 'successful explicit save completes quit' 45
  $checks.Add(@{stage='save-exit-observed';exitCode=$p.ExitCode;expectedPath=$savePath;expectedFileExists=(Test-Path -LiteralPath $savePath)})
  Assert-Check ([IO.File]::ReadAllText($savePath) -ceq $saveText) 'Quit save lost source text'
  $checks.Add(@{stage='save-and-quit';exitCode=$p.ExitCode;path=$savePath;sha256=(Get-FileHash $savePath).Hash;fullText=$saveText})

  # Named-file autosave remains enabled. Read-only is a real filesystem failure
  # injection, not a preference or replacement writer. Quit must retain the app.
  $failurePath=Join-Path $Output '只读退出失败.md'
  [IO.File]::WriteAllText($failurePath,'ORIGINAL_BYTES')
  $permissions=[IO.File]::GetAttributes($failurePath)
  Start-Product $failurePath
  Product-Click $h 'Source'
  [IO.File]::SetAttributes($failurePath,$permissions -bor [IO.FileAttributes]::ReadOnly)
  try {
   Product-Type $h 'UNSAVED_AFTER_WRITE_FAILURE'
   Product-Menu $h 0 'Quit Milo'
   Wait-Observed {$null -ne (Product-Button $h 'Keep editing')} 'save failure retains close decision'
   Assert-Check (-not $p.HasExited -and [MiloProductUi]::IsWindowVisible($h)) 'Save failure lost live window'
   Assert-Check ([IO.File]::ReadAllText($failurePath) -ceq 'ORIGINAL_BYTES') 'Save failure changed original'
   Product-Snapshot $h "$Output/save-failure-confirmation"
   Test-QuitInput 'failed-save-cancel' 'UNSAVED_AFTER_WRITE_FAILURE' 'EDITABLE_AFTER_FAILED_QUIT' -Cancel -TabName '只读退出失败.md'
   $checks.Add(@{stage='save-failure';originalIntact=$true;windowVisible=$true;cancelledAndEditable=$true;source=(Product-Value (Product-Source $h))})
   Product-Menu $h 0 'Quit Milo'
   Product-Click $h 'Discard changes'
   Wait-Observed {$p.HasExited} 'explicit discard following failure'
  } finally { [IO.File]::SetAttributes($failurePath,$permissions) }

 }
 $report.passed=$true
} catch {
 $report.error=$_.Exception.ToString();$report.stack=$_.ScriptStackTrace
 try {Product-DesktopSnapshot "$Output/failure";Quit-Event 'failure' (Read-QuitSource)}catch{$report.observationError=$_.Exception.Message}
 # Preserve actual startup/recent paths if a native picker outcome differs
 # from its visible filename. These profiles exist only on a fresh runner.
 try {
  foreach($location in @('APPDATA','LOCALAPPDATA')) {
   $settings=Join-Path ([Environment]::GetEnvironmentVariable($location)) 'io.github.milo.editor/settings.json'
   if(Test-Path -LiteralPath $settings){Copy-Item -LiteralPath $settings -Destination "$Output/failure-$location-settings.json"}
  }
  git status --short | Set-Content "$Output/failure-repository-status.txt" -Encoding utf8
 } catch {$report.failureEvidenceError=$_.Exception.ToString()}
 throw
}
finally {
 if($p -and -not $p.HasExited) {try{Product-Snapshot $p.MainWindowHandle "$Output/failure"}catch{};$p.Kill($true);[void]$p.WaitForExit(10000);$report.forcedFailureCleanup=$true}
 $report | ConvertTo-Json -Depth 8 | Set-Content "$Output/menu-quit-report.json" -Encoding utf8
 Write-Host ($report | ConvertTo-Json -Depth 8)
}
