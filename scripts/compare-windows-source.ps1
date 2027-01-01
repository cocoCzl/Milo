# One desktop, one audited NSIS payload, fixed order. Never count these runs
# towards the independent full/save gates. A deliberately retains SetFocus.
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_OS -eq 'Windows') 'Disposable Windows Actions only'
$package=Join-Path $env:RUNNER_TEMP 'milo-nsis-package'
$results=Join-Path $env:RUNNER_TEMP 'milo-focus'
$installed=Join-Path $env:RUNNER_TEMP 'milo-focus-app'
foreach($name in $results,$installed,"$env:APPDATA/io.github.milo.editor",'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Milo'){
 Assert-Check (-not (Test-Path -LiteralPath $name)) "Need a fresh runner: $name"
}
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Existing Milo'
$build=Get-Content "$package/build-report.json" -Raw | ConvertFrom-Json
Assert-Check ($build.sourceSha -eq (git rev-parse HEAD).Trim() -and $build.profile -eq 'diagnostic-release' -and $build.productFeatures -match 'diagnostics') 'Wrong source or profile'
$setup=Join-Path $package $build.installer.name
Assert-Check ((Get-FileHash $setup).Hash -eq $build.installer.sha256) 'Installer mismatch'
New-Item -ItemType Directory $results | Out-Null
Copy-Item "$package/build-report.json" $results
$installProcess=Start-Process $setup -ArgumentList "/S /D=$installed" -PassThru
Assert-Check ($installProcess.WaitForExit(180000) -and $installProcess.ExitCode -eq 0) 'Install failed'
$exe=Join-Path $installed 'milo.exe'
$summary=[Collections.Generic.List[object]]::new()
# The uninstrumented six trials already completed. Only collect the two
# missing DOM traces; do not repeat the original desktop comparisons.
$plan=@('domA','domB')
foreach($trial in $plan){
 $dir=Join-Path $results $trial
 $arm=$trial.Substring($trial.Length-1)
 $hash=(Get-FileHash -LiteralPath $exe).Hash
 Assert-Check ($hash -eq $build.application.sha256) 'Installed application differs from diagnostic payload'
 $record=[ordered]@{trial=$trial;hash=$hash;passed=$false}
 try {
  & "$PSScriptRoot/test-windows-save-target-case.ps1" -Executable $exe -Output $dir -Scenario unlock-source -FocusArm $arm
  $code=$LASTEXITCODE
  $case=Get-Content "$dir/case-result.json" -Raw | ConvertFrom-Json
  $record.passed=$code -eq 0 -and $case.passed -and $case.quitVerified
  if(-not $case.passed){$record.failure=$case.error}
  $trace=Join-Path $env:APPDATA 'io.github.milo.editor/open-profile.jsonl'
  $dom=@(Get-Content -LiteralPath $trace | Where-Object {($_ | ConvertFrom-Json).kind -eq 'source-focus'})
  $dom | Set-Content "$dir/dom-input.jsonl"
  Assert-Check ($dom.Count -gt 0) 'No DOM evidence'
 } catch {$record.passed=$false;$record.failure=$_.Exception.ToString();$record.stack=$_.ScriptStackTrace}
 $summary.Add($record)
 $summary | ConvertTo-Json -AsArray | Set-Content "$results/trials.json"
 Write-Host ($record | ConvertTo-Json -Compress)
}
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Still running'
$uninstall=Join-Path $env:RUNNER_TEMP 'milo-focus-uninstall.exe'
Copy-Item "$installed/uninstall.exe" $uninstall
$removal=Start-Process $uninstall -ArgumentList "/S _?=$installed" -PassThru
Assert-Check ($removal.WaitForExit(180000) -and $removal.ExitCode -eq 0 -and -not (Test-Path $exe)) 'Uninstall failed'
Assert-Check (@($summary | Where-Object {-not $_.passed}).Count -eq 0) 'Comparison contains failed trials; review every trace'
