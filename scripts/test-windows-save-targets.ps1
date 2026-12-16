param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh evidence directory required'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$results=[Collections.Generic.List[object]]::new()
# Syntax-check before any native interaction. Each case then gets an independent
# PowerShell process, fresh app session, synthetic files and failure evidence.
foreach($script in @('test-windows-save-target-case.ps1','windows-product-ui.ps1')) {
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $script),[ref]$tokens,[ref]$errors)
 Assert-Check ($errors.Count -eq 0) "PowerShell parse failed: $script : $errors"
}
foreach($scenario in @('cancel','changed','reload','copy','overwrite','replace','open-target','names')) {
 $directory=Join-Path $Output $scenario
 $start=[Diagnostics.ProcessStartInfo]::new((Get-Command pwsh).Source);$start.UseShellExecute=$false
 $start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 foreach($arg in @('-NoProfile','-File',"$PSScriptRoot/test-windows-save-target-case.ps1",'-Executable',$Executable,'-Output',$directory,'-Scenario',$scenario)){$start.ArgumentList.Add($arg)}
 $child=[Diagnostics.Process]::Start($start)
 $stdout=$child.StandardOutput.ReadToEndAsync();$stderr=$child.StandardError.ReadToEndAsync()
 $exited=$child.WaitForExit(360000)
 if(-not $exited){$child.Kill($true);[void]$child.WaitForExit(10000)}
 $stdout.GetAwaiter().GetResult() | Set-Content "$Output/$scenario-stdout.log" -Encoding utf8
 $stderr.GetAwaiter().GetResult() | Set-Content "$Output/$scenario-stderr.log" -Encoding utf8
 $path=Join-Path $directory 'case-result.json'
 $record=if(Test-Path -LiteralPath $path){Get-Content -LiteralPath $path -Raw | ConvertFrom-Json}else{$null}
 $result=[ordered]@{scenario=$scenario;processExitedWithinLimit=$exited;exitCode=$child.ExitCode;passed=$exited -and $child.ExitCode -eq 0 -and $null -ne $record -and $record.passed;report=$path}
 $results.Add($result)
 # Never short-circuit the remaining independent scenarios after a failure.
 $results | ConvertTo-Json -Depth 6 | Set-Content "$Output/case-summary.json" -Encoding utf8
}
$failed=@($results | Where-Object {-not $_.passed})
[ordered]@{sourceSha=(git rev-parse HEAD).Trim();passed=$failed.Count -eq 0;cases=$results;failedCases=@($failed | ForEach-Object {$_.scenario});scope='installed ordinary Release, isolated actual GUI cases; all cases required; no production debugging ports or probes'} | ConvertTo-Json -Depth 8 | Set-Content "$Output/save-target-native-report.json" -Encoding utf8
Assert-Check ($failed.Count -eq 0) "Native save verification failed: $($failed.scenario -join ', ')"
