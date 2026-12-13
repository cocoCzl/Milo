param([Parameter(Mandatory)][string] $Package,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh evidence directory required'
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Existing Milo process'
Assert-Check (-not (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo')) 'Existing Milo installation'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path;$Package=(Resolve-Path $Package).Path
$build=Get-Content "$Package/build-report.json" -Raw | ConvertFrom-Json
Assert-Check ($build.sourceSha -eq (git rev-parse HEAD).Trim()) 'Package/source mismatch'
Assert-Check ($build.productFeatures -eq '[]') 'Ordinary Release only'
$installer=Join-Path $Package $build.installer.name
Assert-Check ((Get-FileHash -LiteralPath $installer).Hash.ToLowerInvariant() -eq $build.installer.sha256) 'Installer hash mismatch'
$install=Join-Path $env:RUNNER_TEMP 'isolated export Milo 中文'
$report=[ordered]@{sourceSha=$build.sourceSha;passed=$false;scope='isolated export only; installed ordinary Release, no preceding shortcut or quit-matrix tests'}
try {
 $clock=[Diagnostics.Stopwatch]::StartNew()
 $setup=Start-Process $installer -ArgumentList "/S /D=$install" -PassThru
 Assert-Check ($setup.WaitForExit(180000) -and $setup.ExitCode -eq 0) 'Isolated install failed'
 $exe=Join-Path $install 'milo.exe'
 Assert-Check ((Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant() -eq $build.application.sha256) 'Installed payload mismatch'
 $report.installMs=$clock.ElapsedMilliseconds
 try {@(Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus) | ConvertTo-Json -Depth 4 | Set-Content "$Output/printers.json" -Encoding utf8} catch {$report.printerInventoryError=$_.Exception.Message}
 & "$PSScriptRoot/test-windows-task-export.ps1" -Executable $exe -Output (Join-Path $Output 'html-only')
 if($env:MILO_SYSTEM_PRINT -eq 'true') {
  & "$PSScriptRoot/test-windows-system-print.ps1" -Executable $exe -Document (Join-Path $Output 'html-only/tasks.md') -Output (Join-Path $Output 'system-print')
 }
 if($env:MILO_MEASURE_WEBVIEW -eq 'true') {
  node scripts/diagnose-mermaid-webview.mjs $exe (Join-Path $Output 'html-only/tasks.md') (Join-Path $Output 'webview-measurement')
  Assert-Check ($LASTEXITCODE -eq 0) 'Instrumented WebView measurement failed; not native acceptance'
 }
 $report.passed=$true
} catch {$report.error=$_.Exception.ToString();throw}
finally {
 $report.remainingMiloPids=@(Get-Process milo -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
 if($report.remainingMiloPids.Count -eq 0 -and (Test-Path "$install/uninstall.exe")) {
  Copy-Item "$install/uninstall.exe" "$env:RUNNER_TEMP/export-uninstall.exe"
  $remove=Start-Process "$env:RUNNER_TEMP/export-uninstall.exe" -ArgumentList "/S _?=$install" -PassThru
  $report.uninstallExited=$remove.WaitForExit(60000)
  if($report.uninstallExited){$report.uninstallExitCode=$remove.ExitCode}
 }
 Copy-Item "$Package/build-report.json" $Output
 $report | ConvertTo-Json -Depth 6 | Set-Content "$Output/isolated-report.json" -Encoding utf8
}
