# Diagnostic scope only. Sample just the retained Source element and the
# foreground GUI thread; never decode UIA RuntimeId or drive the caret.
$sourceTrace=@{arm=$FocusArm;field=$null;first=$true}
function Trace-SourceFocus([string] $Point,[int] $Queued=-1) {
 $traceStart=$sourceClock.Elapsed.TotalMilliseconds
 $snap=[ordered]@{point=$Point;arm=$sourceTrace.arm;ms=$traceStart;utc=[DateTime]::UtcNow.ToString('o');queued=$Queued}
 try {
  $snap.main=[MiloProductUi]::Describe($script:h)
  $snap.foreground=[MiloProductUi]::Describe([MiloProductUi]::GetForegroundWindow())
  $snap.keys=[MiloProductUi]::ReadInputFocus($script:h)
  $currentWindow=[IntPtr]::new([long]$snap.keys.Focus)
  $snap.root=[MiloProductUi]::GetAncestor($currentWindow,2).ToInt64()
  $snap.chain=@()
  while($currentWindow -ne [IntPtr]::Zero -and $snap.chain.Count -lt 12) {
   $snap.chain+=[MiloProductUi]::Describe($currentWindow)
   if($currentWindow.ToInt64() -eq $snap.root){break}
   $currentWindow=[MiloProductUi]::GetAncestor($currentWindow,1)
  }
 } catch {$snap.nativeError=$_.Exception.Message}
 $snap.nativeMs=$sourceClock.Elapsed.TotalMilliseconds-$traceStart
 try {
  $targetElement=$sourceTrace.field
  $globalElement=[Windows.Automation.AutomationElement]::FocusedElement
  if($globalElement){
   $snap.globalFocus=@{id=$globalElement.GetRuntimeId() -join ':';pid=$globalElement.Current.ProcessId;name=$globalElement.Current.Name}
  }
  if($targetElement){
   $snap.target=@{id=$targetElement.GetRuntimeId() -join ':';pid=$targetElement.Current.ProcessId;focused=$targetElement.Current.HasKeyboardFocus;name=$targetElement.Current.Name}
   $observedSelection=Read-SourceSelection $targetElement
   $snap.selection=$observedSelection
   if($observedSelection.Contains('prefix')){$snap.prefixLength=$observedSelection.prefix.Length}
  }
 } catch {$snap.uiaError=$_.Exception.Message}
 $snap.elapsedMs=$sourceClock.Elapsed.TotalMilliseconds-$traceStart
 $snap | ConvertTo-Json -Depth 7 -Compress | Add-Content "$Output/focus.jsonl" -Encoding utf8
}
function Start-DomObservation {
 $observer=[Diagnostics.ProcessStartInfo]::new('node')
 $observer.UseShellExecute=$false
 $observer.CreateNoWindow=$true
 $observer.RedirectStandardError=$true
 foreach($arg in "$PSScriptRoot/observe-source-focus.mjs","$DomPort","$Output"){$observer.ArgumentList.Add($arg)}
 $script:observerProcess=[Diagnostics.Process]::Start($observer)
 Wait-State {
  $script:observerProcess.HasExited -or (Test-Path -LiteralPath "$Output/dom-ready.txt")
 } 'diagnostic DOM observer handshake'
 if($script:observerProcess.HasExited) {
  $reason=$script:observerProcess.StandardError.ReadToEnd()
  $reason | Set-Content "$Output/dom-error.txt"
  throw "Observer exited before ready: $reason"
 }
 Assert-Check (Test-Path "$Output/dom-ready.txt") 'No ready signal'
}
