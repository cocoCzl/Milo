param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output,[switch] $Baseline)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Only disposable Windows runner'
New-Item -ItemType Directory -Force $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$checks=[Collections.Generic.List[object]]::new()
$report=[ordered]@{baseline=$Baseline.IsPresent;executable=$Executable;checks=$checks;passed=$false;scope='installed ordinary Release; OS menu WM_COMMAND, Unicode SendInput and UIAutomation; not IME acceptance'}
$p=$null
try {
 $p=Start-Process -FilePath $Executable -PassThru
 Wait-Observed {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'ordinary application main window' 45
 $h=$p.MainWindowHandle
 Wait-Observed {$null -ne (Product-Button $h 'New document')} 'ordinary frontend ready' 45
 Product-Menu $h 1 'New Document'
 Product-Click $h 'Source'
 $draft="# W-01 native menu quit`n`nUNSAVED_中文_001"
 Product-Type $h $draft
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
  Product-Click $h 'Keep editing'
  Product-Type $h ($draft+"`nAFTER_CANCEL")
  $checks.Add(@{stage='cancel';resident=$true;editableFullSource=(Product-Value (Product-Source $h))})
  Product-Menu $h 0 'Quit Milo'
  Product-Click $h 'Discard changes'
  Wait-Observed {$p.HasExited} 'explicit discard exits'
  $checks.Add(@{stage='discard';exitCode=$p.ExitCode})
 }
 $report.passed=$true
} catch {$report.error=$_.Exception.ToString();throw}
finally {
 if($p -and -not $p.HasExited) {try{Product-Snapshot $p.MainWindowHandle "$Output/failure"}catch{};$p.Kill($true);$report.forcedFailureCleanup=$true}
 $report | ConvertTo-Json -Depth 8 | Set-Content "$Output/menu-quit-report.json" -Encoding utf8
 Write-Host ($report | ConvertTo-Json -Depth 8)
}
