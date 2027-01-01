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
function Print-NativeButton([IntPtr] $Dialog,[int] $ButtonId,[string] $ButtonLabel) {
 # WindowFromPoint reports the transparent Select Printer group box over the
 # actual Preferences button. Use the observed native button's own mnemonic
 # with OS keyboard input instead; never infer a button from screen position.
 $choice=@{button=$null;key='';stable=0}
 Wait-Observed {
  # Do not call this variable Label: Wait-Observed has a Label parameter, and
  # PowerShell invokes this scriptblock in that dynamic scope.
  $button=@([MiloProductUi]::Controls($Dialog) | Where-Object {$_.Class -eq 'Button' -and $_.Id -eq $ButtonId -and $_.Text.Replace('&','') -eq $ButtonLabel -and $_.Enabled -and $_.Visible}) | Select-Object -First 1
  if($null -eq $button){$choice.stable=0;return $false}
  $matched=[MiloProductUi]::GetForegroundWindow() -eq $Dialog
  $key="$($button.Handle)|$($button.Text)|$matched"
  if($matched -and $key -eq $choice.key){$choice.stable++}else{$choice.stable=if($matched){1}else{0}}
  $choice.key=$key;$choice.button=$button
  Print-Event 'native-button-target' @{label=$ButtonLabel;button=$button;foregroundMatches=$matched;stable=$choice.stable}
  return $choice.stable -ge 2
 } "actual native $ButtonLabel button ready"
 if($ButtonId -eq 2 -and $ButtonLabel -eq 'Cancel') {
  Assert-Check ([MiloProductUi]::Chord(@(0x1b)) -eq 2) 'Native Cancel Escape failed'
 } else {
  Assert-Check ($choice.button.Text -match '&([A-Za-z])') 'Native button has no observed keyboard mnemonic'
  $virtualKey=[uint16][char]$Matches[1].ToUpperInvariant()
  Print-Event 'native-button-mnemonic' @{label=$ButtonLabel;key=$Matches[1];button=$choice.button.Handle}
  Assert-Check ([MiloProductUi]::Chord(@(0x12,$virtualKey)) -eq 4) "Native $ButtonLabel mnemonic failed"
 }
}
try {
 $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false;$start.ArgumentList.Add($Document)
 $p=[Diagnostics.Process]::Start($start)
 $h=Wait-ProductMainWindow $p 'Read'
 Wait-Observed {$null -ne (Product-Button $h 'Read')} 'Read control ready'
 $phase='read'
 Product-Click $h 'Read' "$Output/clicks.jsonl"
 # The card header can be visible while its iframe is below the scrollport.
 # WebView2 then exposes the document to UIA without the SVG text children.
 $diagram=@{frame=$null}
 Wait-Observed {
  $diagram.frame=Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Document -and $_.Current.Name -eq 'Mermaid'} | Select-Object -First 1
  return $null -ne $diagram.frame
 } 'Read Mermaid frame published'
 $frame=$diagram.frame
 $bounds=$frame.Current.BoundingRectangle
 $walker=[Windows.Automation.TreeWalker]::ControlViewWalker
 $scroll=$null
 for($parent=$walker.GetParent($frame);$parent;$parent=$walker.GetParent($parent)) {
  if($parent.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$scroll) -and $scroll.Current.VerticallyScrollable){break}
 }
 if($parent) {
  $viewport=$parent.Current.BoundingRectangle
  if($frame.Current.IsOffscreen -or $bounds.Height -le 0 -or $bounds.Bottom -gt $viewport.Bottom) {
   Print-Event 'reveal-diagram' @{frameTop=$bounds.Top;viewportBottom=$viewport.Bottom;method='scroll-parent'}
   $scroll.Scroll([Windows.Automation.ScrollAmount]::NoAmount,[Windows.Automation.ScrollAmount]::LargeIncrement)
  }
 } elseif($frame.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)) {
  Print-Event 'reveal-diagram' @{frameTop=$bounds.Top;method='scroll-item'}
  $scroll.ScrollIntoView()
 }
 Print-Event 'diagram-position' @{before=$bounds.ToString();after=$frame.Current.BoundingRectangle.ToString();offscreen=$frame.Current.IsOffscreen}
 Wait-Observed {$labels=@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Text} | ForEach-Object {$_.Current.Name});$labels -contains 'Start' -and $labels -contains 'End'} 'Read Mermaid SVG labels loaded'
 Print-Evidence 'read'
 Print-Event 'read-captured' 'Review screenshot separately; accessible frame alone does not prove SVG fits'
 $phase='print-action'
 Product-Click $h 'More actions' "$Output/clicks.jsonl"
 Product-Click $h 'Print current document…' "$Output/clicks.jsonl"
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
 $printHostPid=([MiloProductUi]::Describe($dialog)).Pid
 Print-Evidence 'system-print-dialog'
 # This disposable runner has exactly one installed printer. The common
 # dialog exposes a legacy list, not a UIA ComboBox; verify that actual list
 # has one item selected at index 0, and cross-check the sole OS device/driver.
 # Driver Preferences has a generic title and is not proof of device identity.
 $printers=@(Get-Printer | Select-Object Name,DriverName,PortName)
 Assert-Check ($printers.Count -eq 1 -and $printers[0].Name -eq 'Microsoft Print to PDF' -and $printers[0].DriverName -eq 'Microsoft Print To PDF') 'Runner does not have exactly the known Microsoft Print to PDF device; selection needs separate verification'
 $printerList=@{control=$null;selection=$null}
 Wait-Observed {
  $list=@([MiloProductUi]::Controls($dialog) | Where-Object {$_.Class -eq 'SysListView32' -and $_.Visible -and $_.Enabled}) | Select-Object -First 1
  if($null -eq $list){return $false}
  $selected=[MiloProductUi]::ReadListSelection([IntPtr]::new($list.Handle))
  $printerList.control=$list;$printerList.selection=$selected
  return $selected.Count -eq 1 -and $selected.Selected -eq 0
 } 'actual native single PDF printer selected'
 $report.selectedPrinterProof=[ordered]@{device=$printers[0];control=$printerList.control;selection=$printerList.selection;dialog=[MiloProductUi]::Describe($dialog)}
 Print-Evidence 'selected-system-printer'
 Print-Event 'printer-confirmed' $report.selectedPrinterProof
 Print-NativeButton $dialog 1 'Print'
 $phase='system-pdf-destination'
 Product-SavePicker $preview $pdf $printHostPid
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
