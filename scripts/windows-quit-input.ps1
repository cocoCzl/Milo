# Passive W-01 observations. Never raise the window, set focus or resend input
# after Keep editing. The provider can retire UIA objects while inert changes.
function Test-QuitInput([string] $Stage,[string] $Before,[string] $After,[switch] $Append,[switch] $Cancel,[string] $Path='Untitled') {
 if($Cancel){
  Wait-Observed {$null -ne (Product-Button $h 'Keep editing')} "$Stage decision"
  Source-Event "$Stage-decision" (Read-ProductSource $h)
  Product-Click $h 'Keep editing' "$Output/clicks.jsonl"
  Source-Event "$Stage-click" ([MiloProductUi]::ReadInputFocus($h))
 }
 $initial=Wait-ProductSource $h "$Stage-before" $Before $Path
 if($Cancel){
  $snapshot=if($Stage -eq 'failed-save-cancel'){'save-failure-cancelled'}else{"$Stage-restored"}
  Product-Snapshot $h "$Output/$snapshot"
 }
 $result=Send-SourceEdit $h $initial $Stage $Before $After $Path -Append:$Append
 if($Path -eq 'Untitled'){Confirm-SourceDraft $Stage $After}
 Product-Snapshot $h "$Output/$Stage-edited"
 $checks.Add(@{stage=$Stage;append=$Append.IsPresent;cancelled=$Cancel.IsPresent;resident=(-not $p.HasExited);editableFullSource=$result.field.text})
}
