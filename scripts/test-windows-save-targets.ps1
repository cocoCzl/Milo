param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh evidence directory required'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$results=[Collections.Generic.List[object]]::new()
# Syntax-check before any native interaction. Keep the established UIA client
# host: a fresh redirected pwsh process returned an empty WebView tree in all
# eight cases in run 49772585674, despite the product rendering normally.
# Each invocation still has a separate script scope, Milo process, profile,
# synthetic files and failure evidence. No failed case skips a later case.
foreach($script in @('test-windows-save-target-case.ps1','windows-product-ui.ps1')) {
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $script),[ref]$tokens,[ref]$errors)
 Assert-Check ($errors.Count -eq 0) "PowerShell parse failed: $script : $errors"
}
# Isolate the fake UIA provider used by host regressions from the real UIA
# client below. This checks tool recovery only, never counts as native GUI.
& (Get-Command pwsh).Source -NoProfile -File "$PSScriptRoot/test-windows-uia-observation.ps1" 1> "$Output/uia-host-regression.log" 2> "$Output/uia-host-regression-errors.log"
Assert-Check ($LASTEXITCODE -eq 0) 'UIA observation host regression failed'
foreach($scenario in @('cancel','cancel-edit','changed','reload','copy','overwrite','replace','open-target','names')) {
 $directory=Join-Path $Output $scenario
 $exitCode=1
 try {
  & "$PSScriptRoot/test-windows-save-target-case.ps1" -Executable $Executable -Output $directory -Scenario $scenario 1> "$Output/$scenario-stdout.log" 2> "$Output/$scenario-stderr.log"
  $exitCode=$LASTEXITCODE
 } catch { $_ | Out-String | Add-Content "$Output/$scenario-stderr.log" -Encoding utf8 }
 $path=Join-Path $directory 'case-result.json'
 $record=if(Test-Path -LiteralPath $path){Get-Content -LiteralPath $path -Raw | ConvertFrom-Json}else{$null}
 $result=[ordered]@{scenario=$scenario;exitCode=$exitCode;passed=$exitCode -eq 0 -and $null -ne $record -and $record.passed;report=$path}
 $results.Add($result)
 # Never short-circuit the remaining independent scenarios after a failure.
 $results | ConvertTo-Json -Depth 6 | Set-Content "$Output/case-summary.json" -Encoding utf8
}
$failed=@($results | Where-Object {-not $_.passed})
[ordered]@{sourceSha=(git rev-parse HEAD).Trim();passed=$failed.Count -eq 0;cases=$results;failedCases=@($failed | ForEach-Object {$_.scenario});scope='installed ordinary Release, isolated actual GUI cases; all cases required; no production debugging ports or probes'} | ConvertTo-Json -Depth 8 | Set-Content "$Output/save-target-native-report.json" -Encoding utf8
Assert-Check ($failed.Count -eq 0) "Native save verification failed: $(($failed | ForEach-Object { $_.scenario }) -join ', ')"
