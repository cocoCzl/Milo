param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-product-ui.ps1"
New-Item -ItemType Directory -Force $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$image=[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path 'src-tauri/icons/icon.png')))
$source="# Task export regression`n`n- [ ] Shape the draft`n- [x] Review the outline`n  - [ ] Nested pending`n  - [x] Nested complete`n`n| Area | Status |`n| --- | --- |`n| Export | Test |`n`n" + '```typescript' + "`nconst product = `"Milo`"`n" + '```' + "`n`n" + '```mermaid' + "`nflowchart LR; A[Start]-->B[End]`n" + '```' + "`n`n![local](data:image/png;base64,$image)`n"
$path=Join-Path $Output 'tasks.md';[IO.File]::WriteAllText($path,$source)
$start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false;$start.ArgumentList.Add($path)
$p=[Diagnostics.Process]::Start($start)
$baseline=$env:MILO_EXPORT_BASELINE -eq '1'
$report=[ordered]@{passed=$false;baseline=$baseline;scope='ordinary installed Milo actual HTML export; PDF rendering by independent Chromium, not Microsoft Print to PDF; baseline passed means characterization only'}
try {
 Wait-Observed {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'export product window' 45
 $h=$p.MainWindowHandle
 Wait-Observed {$null -ne (Product-Button $h 'More actions')} 'product export frontend ready' 45
 Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq 'tasks.md'}).Count -gt 0} 'export source document loaded'
 Product-Click $h 'More actions'
 $revealLabel=if($baseline){'Show in Finder'}else{'Show in File Explorer'}
 Wait-Observed {$null -ne (Product-Button $h $revealLabel)} 'installed Windows platform reveal label'
 $report.revealLabel=$revealLabel
 Product-Click $h 'Export current document as HTML…'
 $html=Join-Path $Output 'actual-product-export.html'
 Product-SavePicker $h $html
 Wait-Observed {(Test-Path $html) -and (Get-Item $html).Length -gt 0} 'actual exported HTML written' 45
 Product-Snapshot $h "$Output/export-complete"
 $report.html=$html;$report.sha256=(Get-FileHash $html).Hash
 $env:MILO_EXPORTED_HTML=$html;$env:MILO_OUTLINE_ARTIFACTS=Join-Path $Output 'rendered'
 node scripts/test-task-export-browser.mjs
 Assert-Check ($LASTEXITCODE -eq 0) 'Actual product export HTML/PDF state regression failed'
 Product-Menu $h 0 'Quit Milo'
 Wait-Observed {$p.HasExited} 'clean export product quits'
 $report.passed=$true
} catch {$report.error=$_.Exception.ToString();throw}
finally {if(-not $p.HasExited){$p.Kill($true);$report.forcedFailureCleanup=$true};$report | ConvertTo-Json -Depth 6 | Set-Content "$Output/native-export-report.json" -Encoding utf8}
