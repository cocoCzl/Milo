param(
 [Parameter(Mandatory)][string] $Executable,
 [Parameter(Mandatory)][string] $Output,
 [Parameter(Mandatory)][ValidateSet('names','replace','cancel','cancel-edit','changed','reload','copy','overwrite','open-target',
 'sessions-edit','sessions-source','control-edit','unlock-edit','unlock-source')][string] $Scenario,
 [ValidateSet('A','B')][string] $FocusArm,
 [int] $DomPort=0
)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh per-case evidence directory required'
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Previous test product still running'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$checks=[Collections.Generic.List[object]]::new()
$report=[ordered]@{scenario=$Scenario;sourceSha=(git rev-parse HEAD).Trim();executable=$Executable;sha256=(Get-FileHash -LiteralPath $Executable).Hash;passed=$false;checks=$checks;scope='installed ordinary Release; real OS menus/input, native dialogs and filesystem; no product probes or debugging ports; Unicode injection is not IME acceptance'}
$p=$null;$h=[IntPtr]::Zero;$phase='prepare';$clock=[Diagnostics.Stopwatch]::StartNew();$dialog=[IntPtr]::Zero
if($FocusArm){
 Assert-Check ($Scenario -eq 'unlock-source' -and $DomPort -in @(0,9281,9282)) 'Only diagnostic unlock-source'
 . "$PSScriptRoot/windows-focus-trace.ps1"
 if($DomPort){$report.scope='Separate diagnostic pair; passive WebView2 DOM observation, real OS input'}
}
$safety=$Scenario -match '^(sessions|control|unlock)-'
function Event([string] $Name,$Data=$null) {
 [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');elapsedMs=$clock.ElapsedMilliseconds;phase=$script:phase;event=$Name;data=$Data} | ConvertTo-Json -Depth 12 -Compress | Add-Content "$Output/events.jsonl" -Encoding utf8
}
function State {
 $state=[ordered]@{pid=if($script:p){$script:p.Id}else{$null};exited=if($script:p){$script:p.HasExited}else{$null};mainExists=[MiloProductUi]::IsWindow($script:h);mainEnabled=[MiloProductUi]::IsWindowEnabled($script:h);mainVisible=[MiloProductUi]::IsWindowVisible($script:h);dialog=$script:dialog.ToInt64();dialogExists=[MiloProductUi]::IsWindow($script:dialog);dialogVisible=[MiloProductUi]::IsWindowVisible($script:dialog);foreground=[MiloProductUi]::Describe([MiloProductUi]::GetForegroundWindow());windows=if($script:p){@([MiloProductUi]::Windows([uint32]$script:p.Id))}else{@()}}
 return $state
}
function Evidence([string] $Name) {
 # Capture each channel independently. A stale UIA window must not hide the
 # original timeout, desktop, process identity or native dialog observations.
 try {State | ConvertTo-Json -Depth 12 | Set-Content "$Output/$Name-native.json" -Encoding utf8} catch {Event 'native-evidence-error' $_.Exception.ToString()}
 try {Product-DesktopSnapshot "$Output/$Name"} catch {Event 'desktop-evidence-error' $_.Exception.ToString()}
 try {Product-Snapshot $script:h "$Output/$Name-product"} catch {Event 'uia-evidence-error' $_.Exception.ToString()}
 try {
  $root=[Windows.Automation.AutomationElement]::FromHandle($script:h)
  [ordered]@{hostPid=$PID;apartment=[Threading.Thread]::CurrentThread.GetApartmentState().ToString();rootName=$root.Current.Name;rootPid=$root.Current.ProcessId;rootHandle=$root.Current.NativeWindowHandle;descendantCount=@(Product-Elements $script:h).Count} | ConvertTo-Json | Set-Content "$Output/$Name-uia-client.json" -Encoding utf8
 } catch {Event 'uia-client-evidence-error' $_.Exception.ToString()}
 try {@(Get-CimInstance Win32_Process | Where-Object {$_.Name -in @('milo.exe','msedgewebview2.exe')} | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate) | ConvertTo-Json -Depth 4 | Set-Content "$Output/$Name-processes.json" -Encoding utf8} catch {Event 'process-evidence-error' $_.Exception.ToString()}
 try {
  $settings=Join-Path $env:APPDATA 'io.github.milo.editor/settings.json'
  if(Test-Path -LiteralPath $settings){Copy-Item -LiteralPath $settings -Destination "$Output/$Name-settings.json"}
 } catch {Event 'settings-evidence-error' $_.Exception.ToString()}
}
function Wait-State([scriptblock] $Check,[string] $Label,[int] $Seconds=30) {
 # Predicates execute in this scope. Never shadow a helper's mutable $state,
 # $key or $last: that prevented native Cancel from ever being clicked.
 $script:phase=$Label;Event 'wait-start' @{limitSeconds=$Seconds}
 $closureDeadline=[DateTime]::UtcNow.AddSeconds($Seconds);$closureLast='';$closureSampleAt=-2000L
 do {
  if($clock.ElapsedMilliseconds -ge 360000){Evidence 'case-budget-before-cleanup';throw 'Native case exceeded its 360-second observation budget'}
  try {if(& $Check){Event 'wait-complete' (State);return}} catch {Event 'observation-error' $_.Exception.Message}
  $closureNative=State;$closureKey=$closureNative | ConvertTo-Json -Depth 10 -Compress
  if($closureKey -ne $closureLast -or $clock.ElapsedMilliseconds-$closureSampleAt -ge 2000){Event 'wait-observation' $closureNative;$closureLast=$closureKey;$closureSampleAt=$clock.ElapsedMilliseconds}
  Start-Sleep -Milliseconds 200
 } while([DateTime]::UtcNow -lt $closureDeadline)
 if($sourceTrace){Trace-SourceFocus 'timeout'}
 Evidence 'timeout-before-cleanup'
 throw "Timed out waiting for observable state: $Label"
}
# Apply the same per-observation bounds and overall case budget to waits in
# the shared UI helpers, while retaining their existing observable predicates.
function Wait-Observed([scriptblock] $Check,[string] $Label,[int] $Seconds=30) {
 Wait-State $Check $Label $Seconds
}
function Start-Product([string] $Document='') {
 $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false
 if($sourceTrace -and $DomPort){
  $start.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']="--remote-debugging-address=127.0.0.1 --remote-debugging-port=$DomPort"
 }
 if($Document){$start.ArgumentList.Add($Document)}
 $script:p=[Diagnostics.Process]::Start($start)
 $newLabel=if($safety){'新建文档'}else{'New document'}
 $script:h=[IntPtr]::Zero
 $script:h=Wait-ProductMainWindow $script:p $newLabel
 if($Document -and -not $safety){
  $name=[IO.Path]::GetFileName($Document)
  Wait-State {@(Product-Elements $script:h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq $name}).Count -eq 1} 'requested-tab'
  Product-Click $script:h 'Source'
  Wait-State {(Product-Value (Product-Source $script:h)) -ceq [IO.File]::ReadAllText($Document)} 'exact-initial-source'
 }
 Event 'started' (State)
}
function Tabs {
 return @(Product-Elements $script:h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem} | ForEach-Object {
  $selected=$false;$pattern=$null
  if($_.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$pattern)){$selected=$pattern.Current.IsSelected}
  @{name=$_.Current.Name;selected=$selected;pathHelp=$_.Current.HelpText}
 })
}
function Workspace {
 $source=Product-Source $script:h
 return @{tabs=Tabs;source=Product-Value $source;sourceReadOnly=if($source){$source.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.IsReadOnly}else{$null};saveStatus=@(Product-Elements $script:h | Where-Object {$_.Current.Name -match 'Not saved|Saved|Saving|Save failed|Unsaved|External change'} | ForEach-Object {$_.Current.Name})}
}
function Ready-AfterDialog([string] $Label) {
 Event 'immediately-after-dialog-click' (State)
 Wait-State { -not [MiloProductUi]::IsWindow($script:dialog) -or -not [MiloProductUi]::IsWindowVisible($script:dialog) } "$Label-dialog-dismissed"
 Wait-State {
  $state=State
  return -not $state.exited -and $state.mainExists -and $state.mainEnabled -and $state.mainVisible -and
   @($state.windows | Where-Object {$_.Class -eq '#32770' -and $_.Visible -and $_.Enabled}).Count -eq 0
 } "$Label-main-restored"
 Product-Foreground $script:h
 $source=Product-Source $script:h
 $readOnly=if($source){$source.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.IsReadOnly}else{$null}
 Event 'dialog-dismissed-workspace' @{native=State;workspace=Workspace;sourceReadOnly=$readOnly}
 Evidence "$Label-restored"
}
function Replace-Choice([string] $Target,[switch] $Cancel,[string] $ExternalText='',[string] $Stage='version') {
 $accept=if($safety){'替换此版本'}else{'Replace this version'}
 $reject=if($safety){'取消'}else{'Cancel'}
 $buttonName=if($Cancel){$reject}else{$accept}
 $choice=@{handle=[IntPtr]::Zero}
 Wait-State {
  $top=[MiloProductUi]::GetForegroundWindow()
  if([MiloProductUi]::IsProductPicker($top,$script:h) -and $null -ne (Product-NativeButton $top $accept)){$choice.handle=$top;return $true}
  return $false
 } 'version-confirmation-visible'
 $script:dialog=$choice.handle
 $text=(Product-Elements $script:dialog | ForEach-Object {$_.Current.Name}) -join "`n"
 Product-Snapshot $script:dialog "$Output/$Stage-confirmation"
 Event 'version-confirmation' @{target=$Target;message=$text;native=State;tabs=Tabs}
 if($safety){
  $beforeChoice=@(Read-SafetyFiles)
  Event 'disk-before-choice' $beforeChoice
  Assert-Check (@($beforeChoice | Where-Object {-not $_.matches}).Count -eq 0) 'Disk changed before replacement choice'
 }
 # The Rust reader canonicalizes these local drive paths with the extended prefix.
 $lines=$text -split '\r?\n'
 Assert-Check ($lines -ccontains $Target -or $lines -ccontains ('\\?\'+$Target)) 'Confirmation full path does not match the intended target'
 if($ExternalText){External-Write $Target $ExternalText}
 Product-NativeClick $script:dialog $buttonName "$Output/$Stage-choice-click.jsonl"
 Event 'clicked-version-choice' @{button=$buttonName;target=$Target;native=State}
 Ready-AfterDialog "$Stage-$(if($Cancel){'cancel'}else{'replace'})"
}
function External-Write([string] $Path,[string] $Text) {
 $start=[Diagnostics.ProcessStartInfo]::new('pwsh');$start.UseShellExecute=$false
 $start.Environment['MILO_EXTERNAL_PATH']=$Path;$start.Environment['MILO_EXTERNAL_TEXT']=$Text
 foreach($arg in @('-NoProfile','-Command','[IO.File]::WriteAllText($env:MILO_EXTERNAL_PATH,$env:MILO_EXTERNAL_TEXT,[Text.UTF8Encoding]::new($false))')){$start.ArgumentList.Add($arg)}
 $child=[Diagnostics.Process]::Start($start)
 Assert-Check ($child.WaitForExit(15000) -and $child.ExitCode -eq 0) 'External process did not write successfully'
 Assert-Check ([IO.File]::ReadAllText($Path) -ceq $Text) 'External bytes were not actually on disk'
 $record=@{stage='external-process-write';pid=$child.Id;path=$Path;bytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($Path));sha256=(Get-FileHash -LiteralPath $Path).Hash}
 $checks.Add($record);Event 'external-write-verified' $record
 Copy-Item -LiteralPath $Path -Destination "$Output/external-written-version.md"
}
function Quit-Once([switch] $Discard) {
 $script:phase='quit-before-dispatch';Evidence "before-quit-$($script:p.Id)";Event 'quit-before-dispatch' @{native=State;workspace=Workspace}
 Assert-Check ([MiloProductUi]::IsWindowEnabled($script:h)) 'Do not send Quit to disabled main window'
 Product-Menu $script:h 0 $(if($safety){'退出 Milo'}else{'Quit Milo'})
 Event 'one-quit-command-posted' (State)
 if($Discard){
  Wait-State {$null -ne (Product-Button $script:h 'Discard changes')} 'actual-unsaved-quit-confirmation'
  Evidence 'quit-confirmation'
  Product-Click $script:h 'Discard changes'
 }
 Wait-State {$script:p.HasExited} 'normal-product-quit' 45
 Assert-Check ($script:p.ExitCode -eq 0) 'Product quit exit code failed'
 Event 'normal-quit-exited' @{pid=$script:p.Id;exitCode=$script:p.ExitCode;windowExists=[MiloProductUi]::IsWindow($script:h)}
 $report.quitVerified=$true
}
function SaveAs([string] $Target) {
 Product-Menu $script:h 1 $(if($safety){'另存为…'}else{'Save As…'})
 Product-SavePicker $script:h $Target -ConfirmOverwrite
}
try {
 # Each case runs in its own script scope and a fresh synthetic Milo session.
 # Archive (never delete) the preceding test session while no Milo is running.
 $profile=Join-Path $env:APPDATA 'io.github.milo.editor'
 if(Test-Path -LiteralPath $profile){Move-Item -LiteralPath $profile -Destination "$Output/prior-synthetic-profile";Event 'prior-synthetic-profile-archived'}
 if($safety) {
  . "$PSScriptRoot/windows-save-safety.ps1"
  Invoke-SaveSafety
 } else {
 $source=Join-Path $Output 'source A.md';$target=Join-Path $Output 'target B.md'
 $original='SOURCE_A_BYTES';$targetOriginal='TARGET_B_BYTES'
 [IO.File]::WriteAllText($source,$original);[IO.File]::WriteAllText($target,$targetOriginal)
 if($Scenario -eq 'names') {
  Start-Product
  foreach($name in @('无扩展名','普通.md','长扩展.markdown','大写.MD','混合.MarkDown','中文 空格 #%25.md')) {
   Product-Menu $h 1 'New Document';Product-Click $h 'Source';$text="NATIVE_$name";Product-Type $h $text
   Confirm-SourceDraft 'names' $text
   Product-Menu $h 1 'Save';$inputPath=Join-Path $Output $name;Product-SavePicker $h $inputPath
   $actual=if($name -match '\.(md|markdown)$'){$inputPath}else{"$inputPath.md"}
   $expectedBytes=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))
   Wait-State {
    (Test-Path -LiteralPath $actual) -and [Convert]::ToBase64String([IO.File]::ReadAllBytes($actual)) -ceq $expectedBytes
   } 'native-filename-exact-bytes'
   Wait-State {
    $current=@(Tabs | Where-Object {$_.selected})
    return $current.Count -eq 1 -and $current[0].pathHelp -cin @($actual,('\\?\'+$actual)) -and
     [MiloProductUi]::IsWindowEnabled($h) -and [MiloProductUi]::GetForegroundWindow() -eq $h -and
     (Product-Value (Product-Source $h)) -ceq $text
   } 'saved tab path and exact Source restored after picker'
   Source-Event 'names-saved' (Read-ProductSource $h)
   $checks.Add(@{stage='filename';input=$inputPath;actual=$actual;sha256=(Get-FileHash -LiteralPath $actual).Hash})
  }
  Product-Menu $h 1 'New Document';Product-Click $h 'Source';Product-Type $h 'DEFAULT_NAME_CONTENT'
  Product-Menu $h 1 'Save';$default=Join-Path $Output 'Untitled.md'
  Product-SavePicker $h $default -KeepDefault
  Wait-State {(Test-Path -LiteralPath $default) -and [IO.File]::ReadAllText($default) -ceq 'DEFAULT_NAME_CONTENT'} 'default-name-exact-bytes'
  $checks.Add(@{stage='native-default-name';path=$default;sha256=(Get-FileHash -LiteralPath $default).Hash})
  $htmlInput=Join-Path $Output 'HTML 中文 #%25.txt';$htmlSentinel="$htmlInput.html"
  [IO.File]::WriteAllText($htmlSentinel,'HTML_SENTINEL_UNCHANGED')
  Product-Click $h 'More actions';Product-Click $h 'Export current document as HTML…'
  Product-SavePicker $h $htmlInput -ConfirmOverwrite
  Wait-State {
   return @(Product-Elements $h | Where-Object {$_.Current.Name -like '*supported extension*'}).Count -gt 0 -or [IO.File]::ReadAllText($htmlSentinel).EndsWith('</html>')
  } 'HTML-native-extension-or-rejection'
  Assert-Check (-not (Test-Path -LiteralPath $htmlInput)) 'Unsupported HTML destination written'
  $html=Join-Path $Output '实际 HTML 中文 #%25.HTML';[IO.File]::WriteAllText($html,'OLD_HTML_TARGET')
  Product-Click $h 'More actions';Product-Click $h 'Export current document as HTML…'
  Product-SavePicker $h $html -ConfirmOverwrite
  Wait-State {[IO.File]::ReadAllText($html).EndsWith('</html>')} 'exact-HTML-authorized-destination'
  $checks.Add(@{stage='native-HTML';path=$html;sha256=(Get-FileHash -LiteralPath $html).Hash;otherExtensionBytes=[IO.File]::ReadAllText($htmlSentinel)})
  $unsupported=Join-Path $Output 'note.txt';$sentinel="$unsupported.md"
  [IO.File]::WriteAllText($sentinel,'DO_NOT_OVERWRITE_WITHOUT_FINAL_CONFIRMATION')
  Product-Menu $h 1 'New Document';Product-Click $h 'Source';Product-Type $h 'UNSUPPORTED_EXTENSION_DRAFT'
  Product-Menu $h 1 'Save';Product-SavePicker $h $unsupported -ConfirmOverwrite
  $outcome=@{dialog=[IntPtr]::Zero;rejected=$false}
  Wait-State {
   $outcome.rejected=@(Product-Elements $h | Where-Object {$_.Current.Name -like '*supported extension*'}).Count -gt 0
   $top=[MiloProductUi]::GetForegroundWindow()
   if([MiloProductUi]::IsProductPicker($top,$h) -and $null -ne (Product-NativeButton $top 'Replace this version')){$outcome.dialog=$top}
   return $outcome.rejected -or $outcome.dialog -ne [IntPtr]::Zero
  } 'Markdown-native-extension-or-rejection'
  if($outcome.dialog -ne [IntPtr]::Zero){Replace-Choice $sentinel -Cancel}
  Assert-Check ([IO.File]::ReadAllText($sentinel) -ceq 'DO_NOT_OVERWRITE_WITHOUT_FINAL_CONFIRMATION' -and -not (Test-Path -LiteralPath $unsupported)) 'Unauthorized sibling overwritten'
  $checks.Add(@{stage='unsupported-extension';input=$unsupported;sentinel=$sentinel;sentinelIntact=$true})
  Evidence 'unsupported-sentinel-preserved';Quit-Once -Discard
 } elseif($Scenario -in @('replace','cancel','cancel-edit','changed')) {
  Start-Product $source
  $initialTabPath=@(Tabs)[0].pathHelp
  if($Scenario -eq 'changed'){
   # Readonly failure leaves a real local dirty version with fixed autosave on.
   [IO.File]::SetAttributes($source,[IO.FileAttributes]::ReadOnly)
   Product-Type $h 'LOCAL_UNSAVED_A' $original $source;Product-Menu $h 1 'Save'
   Wait-State {$null -ne (Product-Button $h 'Try again')} 'local-save-failure-before-save-as'
   Assert-Check ((Product-Value (Product-Source $h)) -ceq 'LOCAL_UNSAVED_A') 'Local dirty text absent'
  }
  SaveAs $target
  if($Scenario -in @('cancel','cancel-edit')) {
   Replace-Choice $target -Cancel
   Assert-Check ([IO.File]::ReadAllText($source) -ceq $original -and [IO.File]::ReadAllText($target) -ceq $targetOriginal) 'Cancelled Save As changed A or B'
   Assert-Check ((Product-Value (Product-Source $h)) -ceq $original) 'Cancel changed editor contents'
   $afterTabs=@(Tabs)
   Assert-Check ($afterTabs.Count -eq 1 -and $afterTabs[0].selected -and $afterTabs[0].pathHelp -ceq $initialTabPath) 'Cancel changed the selected A path'
   Wait-State {
    $editor=Product-Source $h
    return $null -ne $editor -and $editor.Current.IsEnabled -and -not $editor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.IsReadOnly
   } 'cancelled-save-selection-restored-editable-A'
   $checks.Add(@{stage='cancel-disk-and-tab-preserved';source=$source;target=$target;tabs=$afterTabs;workspace=Workspace;quitBranch=$Scenario})
   if($Scenario -eq 'cancel-edit') {
    Product-Type $h 'EDITABLE_AFTER_CANCEL' $original $source
    Wait-State {[IO.File]::ReadAllText($source) -ceq 'EDITABLE_AFTER_CANCEL'} 'auto-save-resumed-on-A-after-cancel'
    Assert-Check ([IO.File]::ReadAllText($target) -ceq $targetOriginal) 'Post-cancel edit wrote B instead of A'
    Evidence 'cancel-editable-autosaved'
   }
   # The direct branch performs no edit or timer delay after native/frontend
   # readiness. Both independent branches dispatch exactly one normal Quit.
   Quit-Once
  } elseif($Scenario -eq 'changed') {
   Replace-Choice $target -ExternalText 'EXTERNAL_B_WHILE_CONFIRMING'
   Wait-State {@(Product-Elements $h | Where-Object {$_.Current.Name -like '*changed after confirmation*'}).Count -gt 0} 'changed-B-conflict-visible'
   Assert-Check ([IO.File]::ReadAllText($target) -ceq 'EXTERNAL_B_WHILE_CONFIRMING') 'Changed B overwritten'
   Assert-Check ([IO.File]::ReadAllText($source) -ceq $original) 'Source A modified'
   Assert-Check ((Product-Value (Product-Source $h)) -ceq 'LOCAL_UNSAVED_A') 'Local A lost'
   $checks.Add(@{stage='changed-B-preserved';sourceIntact=$true;localText='LOCAL_UNSAVED_A';targetSha256=(Get-FileHash -LiteralPath $target).Hash})
   Evidence 'changed-B-blocked';Quit-Once -Discard
  } else {
   Replace-Choice $target
   Wait-State {[IO.File]::ReadAllText($target) -ceq $original} 'B-explicitly-replaced'
   Assert-Check ([IO.File]::ReadAllText($source) -ceq $original) 'Source A changed'
   Product-Type $h 'CONTINUED_AUTOSAVE_ON_B' $original $target
   Wait-State {[IO.File]::ReadAllText($target) -ceq 'CONTINUED_AUTOSAVE_ON_B'} 'successful-save-as-autosaves-B'
   Assert-Check ([IO.File]::ReadAllText($source) -ceq $original) 'Continued editing wrote A'
   $checks.Add(@{stage='replacement-and-autosave';sourceIntact=$true;targetSha256=(Get-FileHash -LiteralPath $target).Hash;tabs=Tabs})
   Quit-Once
  }
 } elseif($Scenario -in @('reload','copy','overwrite')) {
  [IO.File]::SetAttributes($source,[IO.FileAttributes]::ReadOnly)
  Start-Product $source;$local="LOCAL_UNSAVED_$Scenario";$external="EXTERNAL_SUCCESS_$Scenario"
  Product-Type $h $local $original $source;Product-Menu $h 1 'Save'
  Wait-State {$null -ne (Product-Button $h 'Try again')} 'real-readonly-failure'
  Assert-Check ((Product-Value (Product-Source $h)) -ceq $local) 'Local dirty text missing'
  Assert-Check ([IO.File]::ReadAllText($source) -ceq $original) 'Failed save changed disk'
  Evidence 'local-dirty-before-external'
  [IO.File]::SetAttributes($source,[IO.FileAttributes]::Normal);External-Write $source $external
  Wait-State {$null -ne (Product-Button $h 'Reload file')} 'real-watcher-conflict-visible'
  Assert-Check ((Product-Value (Product-Source $h)) -ceq $local -and [IO.File]::ReadAllText($source) -ceq $external) 'Conflict silently replaced a version'
  Evidence 'watcher-conflict-two-versions'
  if($Scenario -eq 'reload') {
   Product-Click $h 'Reload file' "$Output/reload-click.jsonl"
   Wait-State {(Product-Value (Product-Source $h)) -ceq $external} 'reload-exact-external-version'
   Product-Type $h 'EDIT_AFTER_RELOAD_AUTOSAVED' $external $source
   Wait-State {[IO.File]::ReadAllText($source) -ceq 'EDIT_AFTER_RELOAD_AUTOSAVED'} 'autosave-recovers-after-reload'
  } else {
   Product-Click $h 'Keep local edits' "$Output/keep-local-click.jsonl"
   Wait-State {$null -ne (Product-Button $h 'Overwrite external version')} 'local-retained-with-explicit-choice'
   Assert-Check ([IO.File]::ReadAllText($source) -ceq $external) 'Keep local wrote disk'
   if($Scenario -eq 'copy') {
    $copy=Join-Path $Output 'local copy.md';SaveAs $copy
    Wait-State {(Test-Path -LiteralPath $copy) -and [IO.File]::ReadAllText($copy) -ceq $local} 'copy-local-exact-bytes'
    Assert-Check ([IO.File]::ReadAllText($source) -ceq $external) 'Copy overwrote external source'
   } else {
    Product-Click $h 'Overwrite external version'
    Wait-State {[IO.File]::ReadAllText($source) -ceq $local} 'explicit-overwrite-exact-local-bytes'
   }
  }
  $checks.Add(@{stage='watcher-and-decision';decision=$Scenario;localBefore=$local;externalBefore=$external;finalBytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($source));sha256=(Get-FileHash -LiteralPath $source).Hash})
  Evidence 'conflict-decision-complete';Quit-Once
 } elseif($Scenario -eq 'open-target') {
  $targetAttributes=[IO.File]::GetAttributes($target)
  [IO.File]::SetAttributes($target,[IO.FileAttributes]::ReadOnly)
  Start-Product $target;Product-Type $h 'UNSAVED_TARGET_B' $targetOriginal $target;Product-Menu $h 1 'Save'
  Wait-State {$null -ne (Product-Button $h 'Try again')} 'dirty-target-save-failure'
  Assert-Check ([IO.File]::ReadAllText($target) -ceq $targetOriginal -and (Product-Value (Product-Source $h)) -ceq 'UNSAVED_TARGET_B') 'Readonly failure did not retain both B versions'
  Evidence 'dirty-B-before-unlock'
  [IO.File]::SetAttributes($target,$targetAttributes)
  Wait-State {
   return ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReadOnly) -eq 0 -and
    [IO.File]::ReadAllText($target) -ceq $targetOriginal -and
    (Product-Value (Product-Source $h)) -ceq 'UNSAVED_TARGET_B' -and
    $null -ne (Product-Button $h 'Try again') -and
    @(Product-Elements $h | Where-Object {$_.Current.Name -eq 'Save failed'}).Count -gt 0
  } 'writable-B-still-dirty-with-save-error-and-original-disk'
  $checks.Add(@{stage='B-unlocked-before-save-as';attributes=[IO.File]::GetAttributes($target).ToString();disk=[IO.File]::ReadAllText($target);local=Product-Value (Product-Source $h);workspace=Workspace})
  Evidence 'dirty-B-after-unlock'
  $sender=[Diagnostics.ProcessStartInfo]::new($Executable);$sender.UseShellExecute=$false;$sender.ArgumentList.Add($source)
  $second=[Diagnostics.Process]::Start($sender);Assert-Check ($second.WaitForExit(15000) -and $second.ExitCode -eq 0) 'Second open process failed'
  Wait-State {@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq 'source A.md'}).Count -eq 1} 'A-opened-alongside-dirty-B'
  Assert-Check ([IO.File]::ReadAllText($target) -ceq $targetOriginal) 'Autosave wrote dirty B while opening A'
  Event 'B-disk-still-original-before-A-save-as' @{sha256=(Get-FileHash -LiteralPath $target).Hash;attributes=[IO.File]::GetAttributes($target).ToString()}
  Product-Click $h 'Source'
  Wait-State {
   return (Product-Value (Product-Source $h)) -ceq $original -and
    @(Tabs | Where-Object {$_.selected -and $_.name -eq 'source A.md'}).Count -eq 1
  } 'A-active-with-original-bytes-before-save-as-B'
  SaveAs $target
  Wait-State {@(Product-Elements $h | Where-Object {$_.Current.Name -like '*destination is open in another tab*'}).Count -gt 0} 'open-target-protection-visible'
  Assert-Check ([IO.File]::ReadAllText($target) -ceq $targetOriginal) 'Open dirty B disk overwritten'
  $tab=@(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq 'target B.md'}) | Select-Object -First 1
  $pattern=$tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern);$pattern.Select()
  Wait-State {(Product-Value (Product-Source $h)) -ceq 'UNSAVED_TARGET_B'} 'dirty-B-editor-preserved'
  Assert-Check ($null -ne (Product-Button $h 'Try again') -and [IO.File]::ReadAllText($target) -ceq $targetOriginal) 'Protected B lost its save error or original disk bytes'
  $checks.Add(@{stage='open-dirty-target-protected';sourceIntact=[IO.File]::ReadAllText($source) -ceq $original;targetDiskIntact=$true;targetLocalIntact=$true})
  # The close matrix handles multiple dirty/error tabs. Here retain this case's
  # outcome then explicitly process every observed decision after ONE Quit.
  Product-Menu $h 0 'Quit Milo';Event 'one-quit-command-posted' (State)
  for($i=0;$i -lt 2;$i++) {
   Wait-State {$null -ne (Product-Button $h 'Discard changes')} 'explicit-open-target-close-decision'
   Product-Click $h 'Discard changes'
  }
  Wait-State {$p.HasExited} 'open-target-case-normal-quit' 45
  Assert-Check ($p.ExitCode -eq 0) 'Open target case quit failed'
  $report.quitVerified=$true
 }
 }
 $report.passed=$true;Event 'case-passed'
} catch {
 $report.error=$_.Exception.ToString();$report.failedPhase=$script:phase;$report.stack=$_.ScriptStackTrace
 Event 'case-failed' $report.error;Evidence 'failure-before-cleanup'
} finally {
 if($p -and -not $p.HasExited){$report.forcedFailureCleanup=$true;Event 'forced-failure-cleanup' @{pid=$p.Id};$p.Kill($true);[void]$p.WaitForExit(10000)}
 $report.durationMs=$clock.ElapsedMilliseconds
 $report | ConvertTo-Json -Depth 12 | Set-Content "$Output/case-result.json" -Encoding utf8
}
if(-not $report.passed){exit 1}
exit 0
