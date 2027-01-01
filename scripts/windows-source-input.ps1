# One observation and input path for installed Milo Source tests. The caller
# owns the live process ($script:p) and a per-session evidence directory.
$sourceClock=[Diagnostics.Stopwatch]::StartNew()
function Source-Event([string] $Stage,$Detail) {
 [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');ms=$sourceClock.ElapsedMilliseconds;stage=$Stage;detail=$Detail} |
  ConvertTo-Json -Depth 9 -Compress | Add-Content "$Output/input.jsonl" -Encoding utf8
}

function Read-SourceSelection($Field) {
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

function Product-Source([IntPtr] $Handle) {
 $elements=Product-Elements $Handle
 $selected=@($elements | Where-Object {
  $_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and
   $_.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected
 })
 if($selected.Count -ne 1){return $null}
 # Same-name tabs include the parent folder in their accessible name.
 # Their title (HelpText) is the full path; the editor label uses the leaf.
 $tab=[IO.Path]::GetFileName($selected[0].Current.HelpText)
 $fields=@($elements | Where-Object {
  $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and -not $_.Current.IsOffscreen -and
   $_.Current.Name -cin @("$tab Markdown source (whole file)","$tab Markdown 源码（完整文件）")
 })
 if($fields.Count -eq 1){return $fields[0]}
 return $null
}

function Read-ProductSource([IntPtr] $Handle) {
 $fg=[MiloProductUi]::GetForegroundWindow()
 $state=[ordered]@{pid=$script:p.Id;main=$Handle.ToInt64();foreground=[MiloProductUi]::Describe($fg)
  keys=[MiloProductUi]::ReadInputFocus($Handle);focused=$null;buttons=@();selected=@();field=$null;candidates=@()}
 $focused=[Windows.Automation.AutomationElement]::FocusedElement
 if($focused){
  $state.focused=@{id=$focused.GetRuntimeId() -join ':';name=$focused.Current.Name;pid=$focused.Current.ProcessId;type=$focused.Current.ControlType.ProgrammaticName}
 }
 foreach($el in Product-Elements $Handle){
  $info=$el.Current
  if($info.ControlType -eq [Windows.Automation.ControlType]::Button -and $info.Name -in @('Keep editing','Discard changes','Save and close')){
   $state.buttons+=$info.Name
  }
  if($info.ControlType -eq [Windows.Automation.ControlType]::TabItem){
   $pattern=$el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
   if($pattern.Current.IsSelected){$state.selected+=@{name=$info.Name;path=$info.HelpText;id=$el.GetRuntimeId() -join ':'}}
  }
  if($info.ControlType -eq [Windows.Automation.ControlType]::Edit -and $info.Name -match ' Markdown (source|源码)' -and -not $info.IsOffscreen){
   $value=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current
   $state.candidates+=@{provider=$info.ProcessId;id=$el.GetRuntimeId() -join ':';name=$info.Name;focused=$info.HasKeyboardFocus
    enabled=$info.IsEnabled;offscreen=$info.IsOffscreen;readOnly=$value.IsReadOnly;text=$value.Value.Replace("`r`n","`n")
    selection=Read-SourceSelection $el}
  }
 }
 if($state.candidates.Count -eq 1){$state.field=$state.candidates[0]}
 return $state
}

# Validate the target independently of focus so a setup action cannot focus
# the wrong document. Every actual input still requires Test-SourceReady.
function Test-SourceTarget($Observation,[string] $Expected,[string] $Path) {
 $f=$Observation.field
 $name=[IO.Path]::GetFileName($Path)
 $keysNow=$Observation.keys
 if($Observation.buttons.Count -or $Observation.selected.Count -ne 1 -or
    $Observation.selected[0].path -cnotin @($Path,('\\?\'+$Path)) -or
    ($Observation.selected[0].name -cne $name -and
     ($Path -eq 'Untitled' -or $Observation.selected[0].name -cne "$name $([IO.Path]::GetFileName([IO.Path]::GetDirectoryName($Path)))")) -or
    -not $f -or $f.name -cnotin @("$name Markdown source (whole file)","$name Markdown 源码（完整文件）") -or
    -not $f.enabled -or $f.offscreen -or $f.readOnly -or
    $Observation.foreground.Handle -ne $Observation.main -or
    $Observation.foreground.Pid -ne $Observation.pid -or $Observation.foreground.Class -cne 'Tauri Window' -or
    -not $Observation.foreground.Enabled -or $keysNow.Active -ne $Observation.main -or
    -not $keysNow.Focus -or $keysNow.MenuOwner -or $keysNow.Ctrl -or $keysNow.Shift -or $keysNow.Alt -or $keysNow.Win -or
    -not $f.text.Equals($Expected,[StringComparison]::Ordinal)){return $false}
 return $true
}

function Test-SourceReady($Observation,[string] $Expected,[string] $Path,[string] $Position) {
 if(-not (Test-SourceTarget $Observation $Expected $Path)){return $false}
 $f=$Observation.field
 if(-not $f.focused -or -not $Observation.focused -or
    $Observation.focused.id -ne $f.id -or $Observation.focused.pid -ne $f.provider){return $false}
 if($Position){
  Assert-Check $f.selection.supported 'Source provider cannot observe text selection'
  return $f.selection[$Position] -and $f.selection.document.Replace("`r`n","`n").Equals($Expected,[StringComparison]::Ordinal)
 }
 return $true
}

function Wait-ProductSource([IntPtr] $Handle,[string] $Stage,[string] $Expected,[string] $Path,[string] $Position='') {
 $observed=@{identity='';stable=0;sample=$null}
 Wait-Observed {
  # An exception can be caught by the outer wait. Count only consecutive
  # valid observations, even when a query fails between two valid reads.
  $previous=$observed.stable
  $observed.stable=0
  Assert-Check (-not $script:p.HasExited -and [MiloProductUi]::IsWindowVisible($Handle)) "$Stage lost the live window"
  try {$sample=Read-ProductSource $Handle} catch {
   if(-not (Product-IsUnavailableUiaElement $_.Exception)){throw}
   Source-Event "$Stage-retired" $_.Exception.Message
   return $false
  }
  Source-Event $Stage $sample
  if(-not (Test-SourceReady $sample $Expected $Path $Position)){return $false}
  $identity=$sample.selected[0].id+'|'+$sample.field.id+'|'+$sample.keys.Focus
  $observed.stable=if($identity -eq $observed.identity){$previous+1}else{1}
  $observed.identity=$identity
  $observed.sample=$sample
  return $observed.stable -ge 2
 } "$Stage (global focus, editable Source, exact tab and full text)"
 return $observed.sample
}

function Confirm-SourceDraft([string] $Stage,[string] $Expected) {
 # A UIA value alone does not establish that the session accepted the edit.
 $directory=Join-Path $env:APPDATA 'io.github.milo.editor/unsaved-recovery-v1'
 Wait-Observed {
  if(-not (Test-Path -LiteralPath $directory)){return $false}
  $copies=@(Get-ChildItem -LiteralPath $directory -Filter '*.json' | ForEach-Object {
   [IO.File]::ReadAllText($_.FullName) | ConvertFrom-Json
  })
  Source-Event "$Stage-recovery" $copies
  return $copies.Count -eq 1 -and $copies[0].markdown.Equals($Expected,[StringComparison]::Ordinal)
 } "$Stage recovery copy matches the entire draft"
}

function Send-SourceEdit([IntPtr] $Handle,$Initial,[string] $Stage,[string] $Before,[string] $After,[string] $Path,[switch] $Append) {
 $typed=$After
 if($Before.Length -gt 0){
  $position='all';$key=0x41
  if($Append){
   Assert-Check ($After.StartsWith($Before,[StringComparison]::Ordinal) -and $After.Length -gt $Before.Length) 'Expected a real suffix'
   $position='atEnd';$key=0x23;$typed=$After.Substring($Before.Length)
  }
  $queued=[MiloProductUi]::Chord(@(0x11,$key))
  Source-Event "$Stage-chord" @{position=$position;queued=$queued;keys=[MiloProductUi]::ReadInputFocus($Handle)}
  Assert-Check ($queued -eq 4) "$Stage chord not queued"
  $ready=Wait-ProductSource $Handle "$Stage-selection" $Before $Path $position
  Assert-Check ($Initial.field.id -eq $ready.field.id -and $Initial.selected[0].id -eq $ready.selected[0].id) "$Stage input target changed"
 } else {
  # An empty textarea has no full-text selection to wait for. Do not send Ctrl+A.
  Assert-Check ($Initial.field.text.Length -eq 0 -and -not $Append) 'Expected an empty new draft'
  Source-Event "$Stage-empty" @{tab=$Initial.selected[0];field=$Initial.field.id;chord='none'}
 }
 $sent=[MiloProductUi]::Text($typed)
 Source-Event "$Stage-text" @{text=$typed;queued=$sent;keys=[MiloProductUi]::ReadInputFocus($Handle)}
 Assert-Check ($sent -eq 2*$typed.Length) "$Stage Unicode input not queued"
 $result=Wait-ProductSource $Handle "$Stage-after" $After $Path
 Assert-Check ($Initial.field.id -eq $result.field.id -and $Initial.selected[0].id -eq $result.selected[0].id) "$Stage editor remounted during input"
 Source-Event "$Stage-published" $result
 return $result
}

# Normal setup may focus a field once. W-01 cancellation bypasses this
# function so that its very first observation is always passive.
function Product-Type([IntPtr] $Handle,[string] $Text,[string] $Before='',[string] $Path='Untitled') {
 Product-Foreground $Handle
 $targetField=@{element=$null}
 Wait-Observed {
  $targetField.element=Product-Source $Handle
  return $null -ne $targetField.element -and $targetField.element.Current.IsEnabled -and
   $targetField.element.Current.Name -ceq "$([IO.Path]::GetFileName($Path)) Markdown source (whole file)"
 } 'visible Source belongs to active tab'
 if(-not $targetField.element.Current.HasKeyboardFocus){$targetField.element.SetFocus()}
 $initial=Wait-ProductSource $Handle 'type-before' $Before $Path
 $null=Send-SourceEdit $Handle $initial 'type' $Before $Text $Path
}
