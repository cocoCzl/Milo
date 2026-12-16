param([Parameter(Mandatory)][string] $Executable,[Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh evidence directory required'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$checks=[Collections.Generic.List[object]]::new()
$report=[ordered]@{sourceSha=(git rev-parse HEAD).Trim();executable=$Executable;sha256=(Get-FileHash -LiteralPath $Executable).Hash;checks=$checks;passed=$false;scope='installed ordinary Release; native OS menus/keys; CDP path observations explicitly separate; synthetic Unicode is not IME validation'}
$p=$null;$observer=$null;$prefix=Join-Path $Output 'ipc-observation'
function Start-SaveProduct([string] $Document='',[switch] $Observe) {
 $start=[Diagnostics.ProcessStartInfo]::new($Executable);$start.UseShellExecute=$false
 if($Document){$start.ArgumentList.Add($Document)}
 if($Observe){$start.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']='--remote-debugging-port=19246';$start.Environment['WEBVIEW2_USER_DATA_FOLDER']=Join-Path $Output 'observed-webview'}
 $script:p=[Diagnostics.Process]::Start($start)
 Wait-Observed {$script:p.Refresh();-not $script:p.HasExited -and $script:p.MainWindowHandle -ne [IntPtr]::Zero} 'installed product window' 45
 $script:h=$script:p.MainWindowHandle
 Wait-Observed {$null -ne (Product-Button $script:h 'New document')} 'installed product frontend ready' 45
 if($Document){$name=[IO.Path]::GetFileName($Document);Wait-Observed {@(Product-Elements $script:h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -eq $name}).Count -gt 0} 'requested synthetic document tab'}
}
function Stop-SaveProduct([switch] $Discard) {
 Product-Menu $script:h 0 'Quit Milo'
 if($Discard){Wait-Observed {$null -ne (Product-Button $script:h 'Discard changes')} 'explicit dirty decision';Product-Click $script:h 'Discard changes'}
 Wait-Observed {$script:p.HasExited} 'normal product Quit' 45
 Assert-Check ($script:p.ExitCode -eq 0) 'Product quit failed'
}
function New-SaveDraft([string] $Text) {
 Product-Menu $script:h 1 'New Document'
 Product-Click $script:h 'Source'
 Product-Type $script:h $Text
}
function Read-SaveObservations {
 try {return @(Get-Content -LiteralPath "$prefix.json" -Raw | ConvertFrom-Json)} catch {return @()}
}
function Await-ReplaceDialog([string] $Path,[switch] $Cancel,[string] $ExternalText='') {
 $choice=@{handle=[IntPtr]::Zero}
 Wait-Observed {
  $top=[MiloProductUi]::GetForegroundWindow()
  if(-not [MiloProductUi]::IsProductPicker($top,$script:h)){return $false}
  if($null -eq (Product-Button $top 'Replace this version')){return $false}
  $choice.handle=$top;return $true
 } 'actual version-bound replacement confirmation'
 Product-Snapshot $choice.handle "$Path.version-confirmation"
 $text=(Product-Elements $choice.handle | ForEach-Object {$_.Current.Name}) -join "`n"
 Assert-Check ($text.Contains([IO.Path]::GetFileName($Path))) 'Confirmation names a different target'
 if($ExternalText){External-Save $Path $ExternalText}
 Product-Click $choice.handle $(if($Cancel){'Cancel'}else{'Replace this version'})
}
function External-Save([string] $Path,[string] $Text) {
 # Separate process, actual successful write, then exact byte/hash verification.
 $start=[Diagnostics.ProcessStartInfo]::new('pwsh');$start.UseShellExecute=$false
 $start.Environment['MILO_EXTERNAL_PATH']=$Path;$start.Environment['MILO_EXTERNAL_TEXT']=$Text
 foreach($arg in @('-NoProfile','-Command','[IO.File]::WriteAllText($env:MILO_EXTERNAL_PATH,$env:MILO_EXTERNAL_TEXT,[Text.UTF8Encoding]::new($false))')){$start.ArgumentList.Add($arg)}
 $child=[Diagnostics.Process]::Start($start)
 Assert-Check ($child.WaitForExit(15000) -and $child.ExitCode -eq 0) 'External process write did not succeed'
 Assert-Check ([IO.File]::ReadAllText($Path) -ceq $Text) 'External version was not actually on disk'
 $checks.Add(@{stage='external-process-write';pid=$child.Id;path=$Path;bytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($Path));sha256=(Get-FileHash -LiteralPath $Path).Hash})
}
try {
 Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Existing product process'
 Start-SaveProduct -Observe
 $observeStart=[Diagnostics.ProcessStartInfo]::new((Get-Command node).Source);$observeStart.UseShellExecute=$false
 foreach($arg in @('scripts/observe-native-save-paths.mjs','19246',$prefix)){$observeStart.ArgumentList.Add($arg)}
 $observer=[Diagnostics.Process]::Start($observeStart)
 $observationAvailable=$false
 try {
  Wait-Observed {Test-Path -LiteralPath "$prefix.ready"} 'real IPC path observer attached' 50
  $observationAvailable=$true
 } catch {
  # A disabled/unavailable debugging endpoint is a tooling limitation. Keep
  # its logs, then perform native GUI checks without debugging arguments.
  $report.pathObservationError=$_.Exception.ToString()
  New-Item -ItemType File "$prefix.stop" | Out-Null
  [void]$observer.WaitForExit(10000)
  Stop-SaveProduct
  Start-SaveProduct
 }
 $report.pathObservationAvailable=$observationAvailable
 foreach($name in @('无扩展名','普通.md','长扩展.markdown','大写.MD','混合.MarkDown','中文 空格 #%25.md')) {
  $inputPath=Join-Path $Output $name
  $expected=if($name -match '\.(md|markdown)$'){$inputPath}else{"$inputPath.md"}
  $content="SYNTHETIC_SAVE_$name"
  New-SaveDraft $content
  Product-Menu $h 1 'Save'
  Product-SavePicker $h $inputPath
  Wait-Observed {(Test-Path -LiteralPath $expected) -and [IO.File]::ReadAllText($expected) -ceq $content} 'exact named output bytes'
  $checks.Add(@{stage='observed-native-extension';input=$inputPath;expected=$expected;actual=(Get-Item -LiteralPath $expected).FullName;sha256=(Get-FileHash -LiteralPath $expected).Hash})
 }
 # The native default is retained; only navigate the containing directory.
 New-SaveDraft 'SYNTHETIC_DEFAULT_FILENAME'
 Product-Menu $h 1 'Save'
 $default=Join-Path $Output 'Untitled.md'
 Product-SavePicker $h $default -KeepDefault
 Wait-Observed {(Test-Path -LiteralPath $default) -and [IO.File]::ReadAllText($default) -ceq 'SYNTHETIC_DEFAULT_FILENAME'} 'native default filename output'
 $checks.Add(@{stage='native-default-name';path=$default;sha256=(Get-FileHash -LiteralPath $default).Hash})
 # HTML is an independent writer with native fs-scope authorization. Verify
 # its final path separately rather than importing Markdown conclusions.
 $htmlInput=Join-Path $Output 'HTML 中文 #%25.txt';$htmlSentinel="$htmlInput.html"
 [IO.File]::WriteAllText($htmlSentinel,'HTML_SENTINEL_UNCHANGED')
 Product-Click $h 'More actions'
 Product-Click $h 'Export current document as HTML…'
 Product-SavePicker $h $htmlInput -ConfirmOverwrite
 Wait-Observed {
  $rejected=@(Product-Elements $h | Where-Object {$_.Current.Name -like '*supported extension*'}).Count -gt 0
  return $rejected -or [IO.File]::ReadAllText($htmlSentinel).EndsWith('</html>')
 } 'HTML native extension decision or explicit rejection'
 Assert-Check (-not (Test-Path -LiteralPath $htmlInput)) 'Unsupported HTML literal destination was written'
 $report.htmlOtherExtensionOutcome=if([IO.File]::ReadAllText($htmlSentinel) -ceq 'HTML_SENTINEL_UNCHANGED'){'rejected; sibling intact'}else{'native dialog appended .html and user explicitly confirmed that final target'}
 $html=Join-Path $Output '实际 HTML 中文 #%25.HTML'
 [IO.File]::WriteAllText($html,'OLD_HTML_TARGET')
 Product-Click $h 'More actions'
 Product-Click $h 'Export current document as HTML…'
 Product-SavePicker $h $html -ConfirmOverwrite
 Wait-Observed {[IO.File]::ReadAllText($html).EndsWith('</html>')} 'HTML writes complete output to its native-authorized uppercase path'
 $checks.Add(@{stage='native-html-target';path=$html;sha256=(Get-FileHash -LiteralPath $html).Hash;otherExtensionOutcome=$report.htmlOtherExtensionOutcome;scope=$(if($observationAvailable){'independent HTML writer + CDP observation'}else{'independent HTML writer; raw return unobserved'})})
 # Real unsupported filename: a sibling .txt.md sentinel must not be touched.
 $unsupported=Join-Path $Output 'note.txt';$sentinel="$unsupported.md"
 [IO.File]::WriteAllText($sentinel,'DO_NOT_OVERWRITE_WITHOUT_FINAL_CONFIRMATION')
 $sentinelHash=(Get-FileHash -LiteralPath $sentinel).Hash
 New-SaveDraft 'UNSUPPORTED_EXTENSION_DRAFT'
 Product-Menu $h 1 'Save'
 Product-SavePicker $h $unsupported -ConfirmOverwrite
 $otherExtension=@{replace=[IntPtr]::Zero;rejected=$false}
 Wait-Observed {
  $otherExtension.rejected=@(Product-Elements $h | Where-Object {$_.Current.Name -like '*supported extension*'}).Count -gt 0
  $top=[MiloProductUi]::GetForegroundWindow()
  if([MiloProductUi]::IsProductPicker($top,$h) -and $null -ne (Product-Button $top 'Replace this version')){$otherExtension.replace=$top}
  return $otherExtension.rejected -or $otherExtension.replace -ne [IntPtr]::Zero
 } 'other-extension native outcome, without assuming what the OS appends'
 if($otherExtension.replace -ne [IntPtr]::Zero){Await-ReplaceDialog $sentinel -Cancel}
 if($observationAvailable){Wait-Observed {@(Read-SaveObservations | Where-Object {$_.command -eq 'plugin:dialog|save' -and $_.result -in @($unsupported,$sentinel)}).Count -gt 0} 'actual other-extension native return path'}
 Assert-Check ((Get-FileHash -LiteralPath $sentinel).Hash -eq $sentinelHash -and -not (Test-Path -LiteralPath $unsupported)) 'Post-dialog extension processing overwrote a different file'
 Product-Snapshot $h "$Output/unsupported-path-preserved"
 $checks.Add(@{stage='unsupported-native-path';nativePath=$unsupported;sentinel=$sentinel;sentinelIntact=$true;scope=$(if($observationAvailable){'native input + CDP path observation'}else{'native input/file evidence only; raw return unobserved'})})
 Stop-SaveProduct -Discard
 New-Item -ItemType File -Force "$prefix.stop" | Out-Null
 if($observationAvailable){Assert-Check ($observer.WaitForExit(10000) -and $observer.ExitCode -eq 0) 'Path observation did not finish'}
 $events=if($observationAvailable){Read-SaveObservations}else{@()}
 foreach($write in @($events | Where-Object {$_.command -like 'write_markdown_document*' -and -not $_.error})) {
  $dest=$write.args.request.path
  # Native selections retain their spelling until explicit canonical inspection.
  $matching=@($events | Where-Object {$_.command -eq 'inspect_markdown_save_target' -and -not $_.error -and $null -ne $_.result -and $_.result.path -eq $dest})
  Assert-Check ($matching.Count -gt 0) 'A real write lacks its selected target inspection'
  $native=@($events | Where-Object {$_.command -eq 'plugin:dialog|save' -and $_.result -eq $matching[0].args.path})
  Assert-Check ($native.Count -gt 0) 'Processed path differs from native save return'
 }
 foreach($write in @($events | Where-Object {$_.command -eq 'write_document_export' -and -not $_.error})) {
  $dest=$write.args.path
  Assert-Check (@($events | Where-Object {$_.command -eq 'plugin:dialog|save' -and $_.result -eq $dest}).Count -gt 0) 'HTML write path differs from native-authorized path'
 }
 # UNINSTRUMENTED installed product: Save As existing B, then conflict choices.
 $source=Join-Path $Output 'source A.md';$target=Join-Path $Output 'target B.md'
 [IO.File]::WriteAllText($source,'SOURCE_A_BYTES');[IO.File]::WriteAllText($target,'TARGET_B_BYTES')
 Start-SaveProduct $source
 Product-Menu $h 1 'Save As…'
 Product-SavePicker $h $target -ConfirmOverwrite
 Await-ReplaceDialog $target
 Wait-Observed {[IO.File]::ReadAllText($target) -ceq 'SOURCE_A_BYTES'} 'explicit B replacement exact bytes'
 Assert-Check ([IO.File]::ReadAllText($source) -ceq 'SOURCE_A_BYTES') 'Save As changed source A'
 $checks.Add(@{stage='uninstrumented-replace-B';source=$source;target=$target;sha256=(Get-FileHash -LiteralPath $target).Hash})
 Stop-SaveProduct
 foreach($variant in @('cancel','changed')) {
  [IO.File]::WriteAllText($target,'B_BEFORE_CONFIRMATION')
  Start-SaveProduct $source
  Product-Menu $h 1 'Save As…'
  Product-SavePicker $h $target -ConfirmOverwrite
  if($variant -eq 'cancel') {
   Await-ReplaceDialog $target -Cancel
   Assert-Check ([IO.File]::ReadAllText($target) -ceq 'B_BEFORE_CONFIRMATION') 'Cancelled confirmation changed B'
   Stop-SaveProduct
  } else {
   Await-ReplaceDialog $target -ExternalText 'B_EXTERNAL_WHILE_CONFIRMING'
   Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.Name -like '*changed after confirmation*'}).Count -gt 0} 'target version conflict visibly stops Save As'
   Assert-Check ([IO.File]::ReadAllText($target) -ceq 'B_EXTERNAL_WHILE_CONFIRMING') 'Changed target was overwritten'
   Product-Snapshot $h "$Output/target-version-conflict"
   Stop-SaveProduct -Discard
  }
  Assert-Check ([IO.File]::ReadAllText($source) -ceq 'SOURCE_A_BYTES') 'Failed/cancelled Save As changed A'
  $checks.Add(@{stage='uninstrumented-target-protection';variant=$variant;sourceIntact=$true;targetBytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($target));sha256=(Get-FileHash -LiteralPath $target).Hash})
 }
 foreach($decision in @('reload','copy','overwrite')) {
  $file=Join-Path $Output "conflict-$decision.md";$local="LOCAL_UNSAVED_$decision";$external="EXTERNAL_SUCCESS_$decision"
  [IO.File]::WriteAllText($file,'ORIGINAL_CONFLICT_BYTES');[IO.File]::SetAttributes($file,[IO.FileAttributes]::ReadOnly)
  Start-SaveProduct $file
  Product-Click $h 'Source';Product-Type $h $local
  Product-Menu $h 1 'Save'
  Wait-Observed {$null -ne (Product-Button $h 'Try again')} 'real readonly failure preserves local dirty content'
  Assert-Check ((Product-Value (Product-Source $h)) -ceq $local) 'Local unsaved text missing before external write'
  [IO.File]::SetAttributes($file,[IO.FileAttributes]::Normal)
  External-Save $file $external
  Wait-Observed {$null -ne (Product-Button $h 'Reload file')} 'real native file watcher discovers external conflict'
  Assert-Check ((Product-Value (Product-Source $h)) -ceq $local) 'Conflict replaced local text without consent'
  Assert-Check ([IO.File]::ReadAllText($file) -ceq $external) 'Milo silently overwrote external bytes'
  Product-Snapshot $h "$Output/conflict-$decision"
  if($decision -eq 'reload') {
   Product-Click $h 'Reload file'
   Wait-Observed {(Product-Value (Product-Source $h)) -ceq $external} 'explicit reload displays exact external version'
  } else {
   Product-Click $h 'Keep local edits'
   Wait-Observed {$null -ne (Product-Button $h 'Overwrite external version')} 'local retention remains explicit'
   Assert-Check ([IO.File]::ReadAllText($file) -ceq $external) 'Keep local edits wrote over external version'
   if($decision -eq 'copy') {
    Product-Menu $h 1 'Save As…'
    $copy=Join-Path $Output 'conflict-copy-saved.md'
    Product-SavePicker $h $copy
    Wait-Observed {(Test-Path -LiteralPath $copy) -and [IO.File]::ReadAllText($copy) -ceq $local} 'Save As preserves exact local version in copy'
    Assert-Check ([IO.File]::ReadAllText($file) -ceq $external) 'Copy save changed external original'
   } else {
    Product-Click $h 'Overwrite external version'
    Wait-Observed {[IO.File]::ReadAllText($file) -ceq $local} 'explicit overwrite writes exact local contents'
   }
  }
  $checks.Add(@{stage='uninstrumented-conflict';decision=$decision;file=$file;diskText=[IO.File]::ReadAllText($file);sha256=(Get-FileHash -LiteralPath $file).Hash;localBefore=$local;externalBefore=$external})
  Stop-SaveProduct
 }
 $report.nativeGuiPassed=$true;$report.fullRawPathAuditComplete=$observationAvailable;$report.passed=$true
} catch {
 $report.error=$_.Exception.ToString()
 if($p -and -not $p.HasExited){Product-Snapshot $h "$Output/failure-product";Product-DesktopSnapshot "$Output/failure";Product-NativeState $h | ConvertTo-Json -Depth 7 | Set-Content "$Output/failure-native.json" -Encoding utf8}
 throw
} finally {
 New-Item -ItemType File -Force "$prefix.stop" | Out-Null
 if($p -and -not $p.HasExited){$p.Kill($true);$report.forcedFailureCleanup=$true;[void]$p.WaitForExit(10000)}
 $report | ConvertTo-Json -Depth 10 | Set-Content "$Output/save-target-native-report.json" -Encoding utf8
}
