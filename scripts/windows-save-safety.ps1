# Dot-sourced only by the installed-product case driver. One profile per case,
# deliberately shared across the two ordinary launches in sessions-*.
function New-SafetyPair([string] $Folder,[string] $Id) {
 $directory=New-Item -ItemType Directory -Path (Join-Path $Output $Folder)
 $pair=@{}
 foreach($letter in 'A','B') {
  $path=Join-Path $directory.FullName "$letter.md"
  $pair[$letter]=$path
  $expected[$path]="# Note-$Id-$letter`n`nOrigin-$Id-$letter"
  [IO.File]::WriteAllText($path,$expected[$path],[Text.UTF8Encoding]::new($false))
 }
 return $pair
}

function Read-SafetyFiles {
 foreach($path in $expected.Keys) {
  $bytes=[IO.File]::ReadAllBytes($path)
  [ordered]@{path=$path;sha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
   bytes=[Convert]::ToBase64String($bytes);attributes=[IO.File]::GetAttributes($path).ToString()
   matches=[Convert]::ToBase64String($bytes) -ceq [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($expected[$path]))}
 }
}

function Test-SafetyPath([string] $Actual,[string] $Wanted) {
 # Only local drive fixtures. Never compare by leaf or fold case.
 return $Actual -ceq $Wanted -or $Actual -ceq ('\\?\'+$Wanted)
}

function Read-SafetyView {
 $tabsNow=@(Tabs)
 $selected=@($tabsNow | Where-Object {$_.selected})
 $names=@(Product-Elements $script:h | ForEach-Object {
  $c=$_.Current
  if(-not $c.IsOffscreen -and $c.Name){$c.Name}
 })
 $field=Product-Source $script:h
 return [ordered]@{tabs=$tabsNow;path=if($selected.Count -eq 1){$selected[0].pathHelp}else{''}
  names=$names;source=Product-Value $field;saveFailed=$names -ccontains '保存失败' -and $names -ccontains '重试'
  accessDenied=@($names | Where-Object { $_ -like '*os error 5*' }).Count -gt 0}
}

function Test-SafetyView($View,[string] $Path,[string] $Text,[bool] $Source) {
 if(-not (Test-SafetyPath $View.path $Path)){return $false}
 if($Source){return $null -ne $View.source -and $View.source.Replace("`r`n","`n") -ceq $Text}
 $parts=$Text.TrimEnd("`n").Split("`n")
 return $null -eq $View.source -and $View.names -ccontains $parts[0].Substring(2) -and $View.names -ccontains $parts[-1]
}

function Check-SafetyPoint([string] $Stage,[string] $Path='',[string] $Text='',[switch] $Dirty,[switch] $Visual) {
 $script:phase=$Stage
 $disk=@(Read-SafetyFiles)
 $view=if($Path){Read-SafetyView}else{$null}
 $entry=[ordered]@{stage=$Stage;atUtc=[DateTime]::UtcNow.ToString('o');native=State;view=$view;disk=$disk;expectedActive=$Path;expectedText=$Text}
 $checks.Add($entry);Event 'checkpoint' $entry
 Assert-Check (@($disk | Where-Object {-not $_.matches}).Count -eq 0) "Unexpected disk bytes at $Stage"
 if($Path){
  Assert-Check (Test-SafetyView $view $Path $Text ($sourceMode -and -not $Visual)) "Active path or visible text changed at $Stage"
  if($Dirty){Assert-Check ($view.saveFailed -and $view.accessDenied) "Lost original save error at $Stage"}
  Evidence $Stage
 }
}

function Enter-SafetyDocument([string] $Path,[string] $Stage,[switch] $Forward) {
 if($Forward) {
  $sender=[Diagnostics.ProcessStartInfo]::new($Executable);$sender.UseShellExecute=$false;$sender.ArgumentList.Add($Path)
  $child=[Diagnostics.Process]::Start($sender)
  Assert-Check ($child.WaitForExit(15000) -and $child.ExitCode -eq 0) 'Forwarded open failed'
  Event 'forwarded-open' @{path=$Path;pid=$child.Id;exitCode=$child.ExitCode;receiver=$script:p.Id}
 }
 Product-Foreground $script:h
 Wait-State {Test-SafetyView (Read-SafetyView) $Path $expected[$Path] $false} "$Stage-visual-open"
 Check-SafetyPoint "$Stage-visual" $Path $expected[$Path] -Visual
 if($sourceMode){
  Product-Click $script:h '源码'
  Wait-State {Test-SafetyView (Read-SafetyView) $Path $expected[$Path] $true} "$Stage-source-open"
  if($sourceTrace -and $Stage -eq 'readonly'){
   $sourceTrace.field=Product-Source $script:h
   Trace-SourceFocus 'source-entered'
  }
  Check-SafetyPoint "$Stage-source" $Path $expected[$Path]
 }
}

function Add-SafetyMarker([string] $Path,[string] $Text,[string] $Suffix) {
 if($sourceTrace){Trace-SourceFocus 'before-foreground'}
 Product-Foreground $script:h
 if($sourceTrace){Trace-SourceFocus 'after-foreground'}
 $label=[IO.Path]::GetFileName($Path)+$(if($sourceMode){' Markdown 源码（完整文件）'}else{' Markdown 文档'})
 $fields=@(Product-Elements $script:h | Where-Object {
  $_.Current.Name -ceq $label -and $_.Current.IsKeyboardFocusable -and -not $_.Current.IsOffscreen
 })
 Assert-Check ($fields.Count -eq 1) "Expected one focusable active editor: $label"
 $field=$fields[0]
 if($sourceTrace){
  $sourceTrace.field=$field
  $beforeFocus=Read-ProductSource $script:h
  Source-Event 'focus-baseline' $beforeFocus
  $hasFocus=$field.Current.HasKeyboardFocus
  Assert-Check ($beforeFocus.field.id -ceq ($field.GetRuntimeId() -join ':') -and
    (Test-SafetyView (Read-SafetyView) $Path $Text $true)) 'Unexpected input target'
  if($hasFocus){
   Assert-Check (Test-SourceReady $beforeFocus $Text $Path '') 'Inconsistent focus before comparison'
  } else {
   Assert-Check (-not $beforeFocus.field.focused -and
    (-not $beforeFocus.focused -or $beforeFocus.focused.id -cne $beforeFocus.field.id)) 'UIA focus disagreement'
  }
  Trace-SourceFocus 'before-focus'
  if($hasFocus -and $sourceTrace.arm -eq 'B'){Trace-SourceFocus 'skipped-focus'}
  else{$field.SetFocus();Trace-SourceFocus 'after-focus'}
 } else {$field.SetFocus()}
 Wait-State {$field.Current.HasKeyboardFocus -and $field.Current.IsEnabled -and [MiloProductUi]::GetForegroundWindow() -eq $script:h} 'actual editor focused'
 Assert-Check (Test-SafetyView (Read-SafetyView) $Path $Text $sourceMode) 'Unexpected path or text before append'
 if($sourceMode){
  $initial=Wait-ProductSource $script:h 'marker-before' $Text $Path
  $null=Send-SourceEdit $script:h $initial 'marker' $Text ($Text+$Suffix) $Path -Append
  Assert-Check (Test-SafetyView (Read-SafetyView) $Path ($Text+$Suffix) $true) 'Unexpected path or text after append'
  return
 }
 Assert-Check ([MiloProductUi]::Chord(@(0x11,0x23)) -eq 4) 'Ctrl+End input failed'
 $focus=[MiloProductUi]::ReadInputFocus($script:h)
 Event 'append-at-end' @{path=$Path;editor=$label;inputFocus=$focus;marker=$Suffix;native=State}
 Assert-Check ($field.Current.HasKeyboardFocus -and [MiloProductUi]::GetForegroundWindow() -eq $script:h) 'Focus changed before append'
 Assert-Check ([MiloProductUi]::Text($Suffix) -eq 2*$Suffix.Length) 'Marker input failed'
 Wait-State {Test-SafetyView (Read-SafetyView) $Path ($Text+$Suffix) $sourceMode} 'visible original and appended marker'
}

function Test-SafetySessions {
 $first=New-SafetyPair '1A-退出' 'one'
 $second=New-SafetyPair '1B-自动保存' 'two'
 Check-SafetyPoint 'baseline'
 Start-Product $first.A
 Enter-SafetyDocument $first.A 'first'
 SaveAs $first.B
 Replace-Choice $first.B -Cancel -Stage 'first'
 Check-SafetyPoint 'first-cancelled' $first.A $expected[$first.A]
 Quit-Once
 Check-SafetyPoint 'first-exited'
 Copy-Item -LiteralPath "$profile/settings.json" -Destination "$Output/first-exited-settings.json"
 Start-Product
 Product-Foreground $script:h
 Wait-State {Test-SafetyView (Read-SafetyView) $first.A $expected[$first.A] $false} 'restored first A before opening other A'
 Check-SafetyPoint 'restored' $first.A $expected[$first.A] -Visual
 Enter-SafetyDocument $second.A 'second' -Forward
 $both=@(Tabs)
 Assert-Check ($both.Count -eq 2 -and @($both | Where-Object {Test-SafetyPath $_.pathHelp $first.A}).Count -eq 1) 'Restored A missing from same-name tabs'
 SaveAs $second.B
 Replace-Choice $second.B -Cancel -Stage 'second'
 Check-SafetyPoint 'second-cancelled' $second.A $expected[$second.A]
 Test-SafetyAutosave $second.A
}

function Test-SafetyAutosave([string] $Path) {
 $suffix=' AUTO-1B'
 Add-SafetyMarker $Path $expected[$Path] $suffix
 $expected[$Path]+=$suffix
 if(-not $sourceMode){$expected[$Path]+="`n"} # Milkdown serializes a final LF.
 Wait-State {[IO.File]::ReadAllText($Path) -ceq $expected[$Path] -and (Read-SafetyView).names -ccontains '已保存'} 'autosave finished before quit'
 Check-SafetyPoint 'autosaved' $Path $expected[$Path]
 Quit-Once
 Check-SafetyPoint 'autosave-exited'
}

function Test-SafetyReplacement {
 $pair=New-SafetyPair '明确替换' 'control'
 Check-SafetyPoint 'baseline'
 Start-Product $pair.A
 Enter-SafetyDocument $pair.A 'control'
 SaveAs $pair.B
 Replace-Choice $pair.B -Stage 'control'
 $expected[$pair.B]=$expected[$pair.A]
 Wait-State {Test-SafetyView (Read-SafetyView) $pair.B $expected[$pair.B] $false} 'explicit replacement rebound tab to B'
 Check-SafetyPoint 'replaced' $pair.B $expected[$pair.B]
 Test-SafetyAutosave $pair.B
}

function Test-SafetyFocus([string] $Path,[string] $Local,[switch] $Unlock) {
 # Same external foreground window in both arms. No tab or mode change.
 Add-Type -AssemblyName System.Windows.Forms
 $other=[Windows.Forms.Form]::new()
 $other.Text='Synthetic focus control'
 $other.StartPosition='Manual';$other.Location=[Drawing.Point]::new(0,0)
 $other.Size=[Drawing.Size]::new(220,65)
 $stage=if($Unlock){'unlock'}else{'focus-only'}
 try {
  $other.Show();$other.Activate()
  if([MiloProductUi]::GetForegroundWindow() -ne $other.Handle) {
   Assert-Check ([MiloProductUi]::Chord(@(0x12)) -eq 2) 'Focus control Alt input failed'
   [void][MiloProductUi]::SetForegroundWindow($other.Handle)
  }
  Wait-State {[Windows.Forms.Application]::DoEvents();[MiloProductUi]::GetForegroundWindow() -eq $other.Handle} "$stage-foreground"
  Check-SafetyPoint "$stage-away" $Path $Local -Dirty
  $attrs=[IO.File]::GetAttributes($Path)
  Assert-Check (($attrs -band [IO.FileAttributes]::ReadOnly) -ne 0) 'B no longer readonly before control'
  if($Unlock){
   $writable=$attrs -band (-bnot [IO.FileAttributes]::ReadOnly)
   [IO.File]::SetAttributes($Path,$writable)
   Event 'external-attribute-only' @{path=$Path;pid=$PID;from=$attrs.ToString();to=$writable.ToString()}
   Assert-Check ([IO.File]::GetAttributes($Path) -eq $writable) 'Read-only bit not cleared as requested'
   Check-SafetyPoint 'unlock-immediate' $Path $Local -Dirty
   Wait-State {@(Get-Event -SourceIdentifier $attributeEvent -ErrorAction SilentlyContinue).Count -gt 0} 'independent filesystem attribute event'
   $change=Get-Event -SourceIdentifier $attributeEvent | Select-Object -First 1
   Event 'independent-attribute-event' @{path=$change.SourceEventArgs.FullPath;time=$change.TimeGenerated.ToUniversalTime().ToString('o');kind=$change.SourceEventArgs.ChangeType.ToString()}
   Check-SafetyPoint 'unlock-attribute-event' $Path $Local -Dirty
  }
 } finally {$other.Close();$other.Dispose()}
 Product-Foreground $script:h
 Check-SafetyPoint "$stage-return" $Path $Local -Dirty
 # Sample throughout a full fixed autosave interval plus the watcher debounce.
 # Fail on the first divergence, even if later snapshots would pass.
 $interval=[Diagnostics.Stopwatch]::StartNew()
 do {
  $view=Read-SafetyView
  $disk=@(Read-SafetyFiles)
  Event 'retention-sample' @{elapsedMs=$interval.ElapsedMilliseconds;pid=$script:p.Id;view=$view;disk=$disk}
  Assert-Check ((Test-SafetyView $view $Path $Local $sourceMode) -and $view.saveFailed -and $view.accessDenied) 'Dirty content or error disappeared during observation'
  Assert-Check (@($disk | Where-Object {-not $_.matches}).Count -eq 0) 'Disk changed during observation'
 } while($interval.ElapsedMilliseconds -lt 1120)
 Check-SafetyPoint "$stage-observed" $Path $Local -Dirty
}

function Test-SafetyUnlock {
 $pair=New-SafetyPair '2-标签保护' 'guard'
 $path=$pair.B
 [IO.File]::SetAttributes($path,([IO.File]::GetAttributes($path) -bor [IO.FileAttributes]::ReadOnly))
 Check-SafetyPoint 'baseline'
 Start-Product $path
 if($sourceTrace -and $DomPort){Start-DomObservation}
 Enter-SafetyDocument $path 'readonly'
 $local=$expected[$path]+' DIRTY-2'
 Add-SafetyMarker $path $expected[$path] ' DIRTY-2'
 Wait-State {(Read-SafetyView).accessDenied} 'real autosave failure on readonly B'
 Check-SafetyPoint 'failed-before-focus' $path $local -Dirty
 $attributeEvent='milo-attributes-'+[guid]::NewGuid()
 $observer=[IO.FileSystemWatcher]::new([IO.Path]::GetDirectoryName($path),'B.md')
 $observer.NotifyFilter=[IO.NotifyFilters]::Attributes
 Register-ObjectEvent $observer Changed -SourceIdentifier $attributeEvent | Out-Null
 $observer.EnableRaisingEvents=$true
 try {
  Test-SafetyFocus $path $local
  Assert-Check (@(Get-Event -SourceIdentifier $attributeEvent -ErrorAction SilentlyContinue).Count -eq 0) 'Unexpected attribute change in control'
  Test-SafetyFocus $path $local -Unlock
 } finally {
  Unregister-Event -SourceIdentifier $attributeEvent
  $observer.Dispose()
 }
 Assert-Check (([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReadOnly) -eq 0) 'B not writable before opening A'
 Enter-SafetyDocument $pair.A 'alongside' -Forward
 SaveAs $path
 Wait-State {@((Read-SafetyView).names | Where-Object {$_ -like '*destination is open in another tab*'}).Count -gt 0} 'Milo rejected save to open B'
 Check-SafetyPoint 'target-blocked' $pair.A $expected[$pair.A]
 $tab=@(Product-Elements $script:h | Where-Object {
  $_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and (Test-SafetyPath $_.Current.HelpText $path)
 })
 Assert-Check ($tab.Count -eq 1) 'No unique B tab to revisit'
 $tab[0].GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
 Wait-State {Test-SafetyView (Read-SafetyView) $path $local $sourceMode} 'return to dirty B'
 Check-SafetyPoint 'revisited-B' $path $local -Dirty
 # Only after proving retention, explicitly dispose both synthetic error tabs.
 Product-Menu $script:h 0 '退出 Milo'
 Event 'one-quit-command-posted' (State)
 foreach($index in 1,2) {
  Wait-State {$null -ne (Product-Button $script:h '放弃更改')} "protected-close-$index"
  Product-Click $script:h '放弃更改' "$Output/discard-$index.jsonl"
 }
 Wait-State {$script:p.HasExited} 'normal quit after protected target' 45
 Assert-Check ($script:p.ExitCode -eq 0) 'Abnormal exit after protected target'
 $report.quitVerified=$true
 Event 'normal-quit-exited' @{pid=$script:p.Id;exitCode=$script:p.ExitCode}
 Check-SafetyPoint 'guard-exited'
}

function Invoke-SaveSafety {
 $expected=[ordered]@{}
 $sourceMode=$Scenario.EndsWith('-source')
 New-Item -ItemType Directory -Path $profile | Out-Null
 [IO.File]::WriteAllText("$profile/settings.json",'{"settingsVersion":5,"locale":"zh-CN","sidebarVisible":false,"interfaceZoom":100}')
 $report.mode=if($sourceMode){'Source'}else{'Edit'}
 $report.locale='zh-CN'
 $report.observation='Checkpoint byte snapshots. Independent filesystem events do not establish product callback delivery or writer PID.'
 $files=[IO.FileSystemWatcher]::new($Output,'*.md')
 $files.IncludeSubdirectories=$true
 $prefix='milo-disk-'+[guid]::NewGuid()
 try {
  foreach($kind in 'Changed','Created','Deleted','Renamed','Error') {
   Register-ObjectEvent $files $kind -SourceIdentifier "$prefix-$kind" | Out-Null
  }
  $files.EnableRaisingEvents=$true
  switch -Wildcard ($Scenario) {
   'sessions-*' {Test-SafetySessions}
   'control-*' {Test-SafetyReplacement}
   'unlock-*' {Test-SafetyUnlock}
   default {throw "Unknown safety case: $Scenario"}
  }
 } catch {
  try {Event 'failure-disk' @(Read-SafetyFiles)} catch {Event 'disk-evidence-error' $_.Exception.Message}
  throw
 } finally {
  $files.EnableRaisingEvents=$false
  $events=@(Get-Event | Where-Object {$_.SourceIdentifier.StartsWith($prefix)} | ForEach-Object {
   $change=$_.SourceEventArgs
   if($change -is [IO.ErrorEventArgs]){ @{error=$change.GetException().Message} }
   else { @{atUtc=$_.TimeGenerated.ToUniversalTime().ToString('o');path=$change.FullPath;kind=$change.ChangeType.ToString()} }
  })
  ConvertTo-Json -InputObject $events | Set-Content "$Output/filesystem-events.json" -Encoding utf8
  Get-EventSubscriber | Where-Object {$_.SourceIdentifier.StartsWith($prefix)} | Unregister-Event
  $files.Dispose()
 }
}
