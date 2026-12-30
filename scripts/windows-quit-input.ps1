# Passive W-01 observations. Never raise the window, set focus or resend input
# after Keep editing. The provider can retire UIA objects while inert changes.
$quitClock=[Diagnostics.Stopwatch]::StartNew()
function Quit-Event([string] $Stage,$Detail) {
 [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');ms=$quitClock.ElapsedMilliseconds;stage=$Stage;detail=$Detail} |
  ConvertTo-Json -Depth 9 -Compress | Add-Content "$Output/input.jsonl" -Encoding utf8
}

function Read-QuitSelection($Field) {
 $pattern=$null
 if(-not $Field.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$pattern)){return @{supported=$false}}
 $ranges=$pattern.GetSelection()
 $selection=[ordered]@{supported=$true;count=$ranges.Length;all=$false;atEnd=$false}
 if($ranges.Length -eq 1){
  $range=$ranges[0];$doc=$pattern.DocumentRange
  $start=[Windows.Automation.Text.TextPatternRangeEndpoint]::Start
  $end=[Windows.Automation.Text.TextPatternRangeEndpoint]::End
  $selection.text=$range.GetText(-1)
  $selection.document=$doc.GetText(-1)
  # In run 52752644966 the visible selection contained the entire document
  # but WebView's selection and document endpoints compared unequal. Compare
  # actual text in the same TextPattern, never just the selection length.
  $selection.all=$selection.document.Length -gt 0 -and $selection.text.Equals($selection.document,[StringComparison]::Ordinal)
  if($selection.text.Length -eq 0 -and $selection.document.Length -gt 0){
   # Move a copy of the accessibility range, never the user's caret.
   $prefix=$doc.Clone()
   $prefix.MoveEndpointByRange($end,$range,$start)
   $selection.prefix=$prefix.GetText(-1)
   $selection.atEnd=$selection.prefix.Equals($selection.document,[StringComparison]::Ordinal)
  }
 }
 return $selection
}

function Read-QuitSource {
 $fg=[MiloProductUi]::GetForegroundWindow()
 $state=[ordered]@{pid=$p.Id;main=$h.ToInt64();foreground=[MiloProductUi]::Describe($fg)
  keys=[MiloProductUi]::ReadInputFocus($h);focused=$null;buttons=@();selected=@();field=$null}
 $focused=[Windows.Automation.AutomationElement]::FocusedElement
 if($focused){
  $state.focused=@{id=$focused.GetRuntimeId() -join ':';name=$focused.Current.Name;pid=$focused.Current.ProcessId;type=$focused.Current.ControlType.ProgrammaticName}
 }
 foreach($el in Product-Elements $h){
  $info=$el.Current
  if($info.ControlType -eq [Windows.Automation.ControlType]::Button -and $info.Name -in @('Keep editing','Discard changes','Save and close')){
   $state.buttons+=$info.Name
  }
  if($info.ControlType -eq [Windows.Automation.ControlType]::TabItem){
   $pattern=$el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
   if($pattern.Current.IsSelected){$state.selected+=@{name=$info.Name;path=$info.HelpText;id=$el.GetRuntimeId() -join ':'}}
  }
  if($info.ControlType -eq [Windows.Automation.ControlType]::Edit -and $info.Name -match ' Markdown source '){
   $value=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current
   $state.field=@{id=$el.GetRuntimeId() -join ':';name=$info.Name;focused=$info.HasKeyboardFocus
    enabled=$info.IsEnabled;offscreen=$info.IsOffscreen;readOnly=$value.IsReadOnly;text=$value.Value.Replace("`r`n","`n")
    selection=Read-QuitSelection $el}
  }
 }
 return $state
}

function Wait-QuitSource([string] $Stage,[string] $Expected,[string] $TabName,[string] $Position='') {
 $observed=@{identity='';stable=0;sample=$null}
 Wait-Observed {
  Assert-Check (-not $p.HasExited -and [MiloProductUi]::IsWindowVisible($h)) "$Stage lost the live window"
  try {$s=Read-QuitSource} catch {
   if(-not (Product-IsUnavailableUiaElement $_.Exception)){throw}
   Quit-Event "$Stage-retired" $_.Exception.Message
   $observed.stable=0;return $false
  }
  Quit-Event $Stage $s
  $f=$s.field
  if($s.buttons.Count -or $s.selected.Count -ne 1 -or $s.selected[0].name -cne $TabName -or
     -not $f -or $f.name -cne "$TabName Markdown source (whole file)" -or
     -not $f.enabled -or $f.offscreen -or $f.readOnly -or -not $f.focused -or
     -not $s.focused -or $s.focused.id -ne $f.id -or $s.foreground.Handle -ne $s.main -or
     $s.keys.Ctrl -or $s.keys.Shift -or $s.keys.Alt -or $s.keys.Win -or
     -not $f.text.Equals($Expected,[StringComparison]::Ordinal)){
   $observed.stable=0;return $false
  }
  if($Position){
   Assert-Check $f.selection.supported 'Source provider cannot observe text selection'
   if(-not $f.selection[$Position]){$observed.stable=0;return $false}
  }
  $identity=$s.selected[0].id+'|'+$f.id+'|'+$s.keys.Focus
  if($identity -eq $observed.identity){$observed.stable++}else{$observed.identity=$identity;$observed.stable=1}
  $observed.sample=$s
  return $observed.stable -ge 2
 } "W-01 $Stage (natural focus, editable Source, exact tab and full text)"
 return $observed.sample
}

function Confirm-QuitDraft([string] $Stage,[string] $Expected) {
 # A UIA value alone does not establish that the session accepted the edit.
 $directory=Join-Path $env:APPDATA 'io.github.milo.editor/unsaved-recovery-v1'
 Wait-Observed {
  if(-not (Test-Path -LiteralPath $directory)){return $false}
  $copies=@(Get-ChildItem -LiteralPath $directory -Filter '*.json' | ForEach-Object {
   [IO.File]::ReadAllText($_.FullName) | ConvertFrom-Json
  })
  Quit-Event "$Stage-recovery" $copies
  return $copies.Count -eq 1 -and $copies[0].markdown.Equals($Expected,[StringComparison]::Ordinal)
 } "W-01 $Stage recovery copy matches the entire draft"
}

function Test-QuitInput([string] $Stage,[string] $Before,[string] $After,[switch] $Append,[switch] $Cancel,[string] $TabName='Untitled') {
 if($Cancel){
  Wait-Observed {$null -ne (Product-Button $h 'Keep editing')} "$Stage decision"
  Quit-Event "$Stage-decision" (Read-QuitSource)
  Product-Click $h 'Keep editing' "$Output/clicks.jsonl"
  Quit-Event "$Stage-click" ([MiloProductUi]::ReadInputFocus($h))
 }
 $initial=Wait-QuitSource "$Stage-before" $Before $TabName
 if($Cancel){
  $snapshot=if($Stage -eq 'failed-save-cancel'){'save-failure-cancelled'}else{"$Stage-restored"}
  Product-Snapshot $h "$Output/$snapshot"
 }
 $position='all';$key=0x41;$typed=$After
 if($Append){
  Assert-Check ($After.StartsWith($Before,[StringComparison]::Ordinal) -and $After.Length -gt $Before.Length) 'Expected a real suffix'
  $position='atEnd';$key=0x23;$typed=$After.Substring($Before.Length)
 }
 $queued=[MiloProductUi]::Chord(@(0x11,$key))
 Quit-Event "$Stage-chord" @{position=$position;queued=$queued;keys=[MiloProductUi]::ReadInputFocus($h)}
 Assert-Check ($queued -eq 4) "$Stage chord not queued"
 # A SendInput count is not proof that WebView processed Ctrl+A / Ctrl+End.
 $ready=Wait-QuitSource "$Stage-selection" $Before $TabName $position
 Assert-Check ($initial.field.id -eq $ready.field.id -and $initial.selected[0].id -eq $ready.selected[0].id) "$Stage input target changed"
 $sent=[MiloProductUi]::Text($typed)
 Quit-Event "$Stage-text" @{text=$typed;queued=$sent;keys=[MiloProductUi]::ReadInputFocus($h)}
 Assert-Check ($sent -eq 2*$typed.Length) "$Stage Unicode input not queued"
 $result=Wait-QuitSource "$Stage-after" $After $TabName
 if($TabName -eq 'Untitled'){Confirm-QuitDraft $Stage $After}
 Product-Snapshot $h "$Output/$Stage-edited"
 $checks.Add(@{stage=$Stage;append=$Append.IsPresent;cancelled=$Cancel.IsPresent;resident=(-not $p.HasExited);editableFullSource=$result.field.text})
}
