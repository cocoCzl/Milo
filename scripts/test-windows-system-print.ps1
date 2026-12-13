param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Document,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Only disposable Windows runner'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh system print evidence required'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$clock=[Diagnostics.Stopwatch]::StartNew();$p=$null;$h=[IntPtr]::Zero;$preview=[IntPtr]::Zero
$phase='launch';$pdf=Join-Path $Output 'actual-windows-system.pdf'
$report=[ordered]@{passed=$false;sourceSha=(git rev-parse HEAD).Trim();scope='installed ordinary Milo Read + native Microsoft Print to PDF; generated PDF requires separate visual review';documentSha256=(Get-FileHash -LiteralPath $Document).Hash}
function Print-Event([string] $Name,$Details=$null) {
 $entry=[ordered]@{atMs=$clock.ElapsedMilliseconds;phase=$script:phase;event=$Name;details=$Details}
 $line=$entry | ConvertTo-Json -Depth 6 -Compress
 Add-Content "$Output/stages.jsonl" $line -Encoding utf8
 Write-Host $line
}
function Print-Evidence([string] $Name) {
 try {Product-DesktopSnapshot "$Output/$Name"} catch {Print-Event 'desktop-error' $_.Exception.Message}
 foreach($window in @($h,$preview) | Where-Object {$_ -ne [IntPtr]::Zero -and [MiloProductUi]::IsWindowVisible($_)}) {
  try {Product-Snapshot $window "$Output/$Name-$($window.ToInt64())"} catch {Print-Event 'ui-error' $_.Exception.Message}
 }
 $fg=[MiloProductUi]::GetForegroundWindow()
 try {Product-Snapshot $fg "$Output/$Name-foreground"} catch {Print-Event 'foreground-error' $_.Exception.Message}
 [ordered]@{foreground=[MiloProductUi]::Describe($fg);windows=@([MiloProductUi]::Windows(0) | Where-Object {$_.Visible});controls=@([MiloProductUi]::Controls($fg))} | ConvertTo-Json -Depth 6 | Set-Content "$Output/$Name-native.json" -Encoding utf8
}
try {
 $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false;$start.ArgumentList.Add($Document)
 $p=[Diagnostics.Process]::Start($start)
 Wait-Observed {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'system print product window' 45
 $h=$p.MainWindowHandle
 Wait-Observed {$null -ne (Product-Button $h 'Read')} 'Read control ready'
 $phase='read'
 Product-Click $h 'Read' "$Output/clicks.jsonl"
 Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.Name -eq 'Mermaid'}).Count -gt 0} 'Read Mermaid frame published'
 Print-Evidence 'read'
 Print-Event 'read-captured' 'Review screenshot separately; accessible frame alone does not prove SVG fits'
 $phase='print-action'
 Product-Click $h 'More actions' "$Output/clicks.jsonl"
 Product-Click $h 'Print current document / Save as PDF…' "$Output/clicks.jsonl"
 Wait-Observed {@([MiloProductUi]::Windows($p.Id) | Where-Object {$_.Visible -and $_.Text -eq 'Milo — Print / Save as PDF'}).Count -eq 1} 'actual product print window'
 $preview=[IntPtr]::new(@([MiloProductUi]::Windows($p.Id) | Where-Object {$_.Visible -and $_.Text -eq 'Milo — Print / Save as PDF'})[0].Handle)
 $phase='webview-print-ui'
 Wait-Observed {@(Product-Elements $preview | Where-Object {$_.Current.Name -match 'system dialog'}).Count -gt 0} 'WebView print system-dialog action'
 Print-Evidence 'webview-print-ui'
 $systemLink=@(Product-Elements $preview | Where-Object {$_.Current.Name -match 'system dialog' -and $_.Current.IsEnabled -and $_.Current.ControlType -in @([Windows.Automation.ControlType]::Hyperlink,[Windows.Automation.ControlType]::Button)}) | Select-Object -First 1
 Assert-Check ($null -ne $systemLink) 'Observed system print action missing'
 Print-Event 'system-dialog-action' $systemLink.Current.Name
 $systemLink.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
 $phase='system-print-dialog'
 Wait-Observed {$fg=[MiloProductUi]::GetForegroundWindow();$state=[MiloProductUi]::Describe($fg);$state.Class -eq '#32770' -and $state.Text -eq 'Print'} 'Windows system Print dialog'
 $dialog=[MiloProductUi]::GetForegroundWindow()
 Print-Evidence 'system-print-dialog'
 $printerValues=@(Product-Elements $dialog | ForEach-Object {
  $value=$null;$selection=$null
  if($_.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox) {
   if($_.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value)){$value.Current.Value}
   if($_.TryGetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern,[ref]$selection)){$selection.GetCurrentSelection() | ForEach-Object {$_.Current.Name}}
  }
 })
 $report.selectedPrinterValues=$printerValues
 Assert-Check ($printerValues -contains 'Microsoft Print to PDF') 'Actual system dialog did not select Microsoft Print to PDF; do not silently substitute browser PDF'
 Print-Event 'printer-confirmed' $printerValues
 Product-Click $dialog 'Print' "$Output/clicks.jsonl"
 $phase='system-pdf-destination'
 Product-SavePicker $preview $pdf
 Print-Event 'system-destination-confirmed'
 $phase='system-pdf-written'
 Wait-Observed {
  if(-not (Test-Path -LiteralPath $pdf)){return $false}
  try {
   $bytes=[IO.File]::ReadAllBytes($pdf);$text=[Text.Encoding]::ASCII.GetString($bytes)
   return $text.StartsWith('%PDF-') -and $text.TrimEnd().EndsWith('%%EOF')
  } catch {return $false}
 } 'complete Microsoft Print to PDF output' 45
 $report.pdf=[ordered]@{bytes=(Get-Item -LiteralPath $pdf).Length;sha256=(Get-FileHash -LiteralPath $pdf).Hash}
 Print-Evidence 'system-pdf-complete'
 Print-Event 'system-pdf-complete' $report.pdf
 $phase='normal-exit'
 # Close only the synthetic print preview through its ordinary WM_CLOSE.
 [void][MiloProductUi]::PostMessage($preview,0x10,[UIntPtr]::Zero,[IntPtr]::Zero)
 Wait-Observed {-not [MiloProductUi]::IsWindowVisible($preview)} 'print preview closed'
 Product-Menu $h 0 'Quit Milo'
 Wait-Observed {$p.HasExited} 'ordinary product quit after printing'
 Assert-Check ($p.ExitCode -eq 0) 'Printing product exit failed'
 Assert-Check ((Get-FileHash -LiteralPath $pdf).Hash -eq $report.pdf.sha256) 'System PDF changed during exit'
 Assert-Check ((Get-FileHash -LiteralPath $Document).Hash -eq $report.documentSha256) 'Synthetic document changed during printing'
 $report.passed=$true;$report.exitCode=$p.ExitCode
} catch {
 $report.failedPhase=$phase;$report.error=$_.Exception.ToString()
 Print-Event 'failure' $report.error
 Print-Evidence 'failure-before-cleanup'
 throw
} finally {
 if($p -and -not $p.HasExited){$report.forcedFailureCleanup=$true;$p.Kill($true);$report.cleanupExited=$p.WaitForExit(10000)}
 $report.durationMs=$clock.ElapsedMilliseconds
 $report | ConvertTo-Json -Depth 8 | Set-Content "$Output/native-system-print-report.json" -Encoding utf8
}
