param(
 [Parameter(Mandatory)][string] $Executable,
 [Parameter(Mandatory)][string] $Document,
 [Parameter(Mandatory)][string] $Output
)
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true') 'Disposable Windows runner only'
Assert-Check (-not (Test-Path -LiteralPath $Output)) 'Fresh direct PDF evidence directory required'
Assert-Check (@(Get-Process milo -ErrorAction SilentlyContinue).Count -eq 0) 'Previous Milo still running'
New-Item -ItemType Directory $Output | Out-Null
$Output=(Resolve-Path $Output).Path
$cache=Join-Path $env:LOCALAPPDATA 'io.github.milo.editor'
$h=[IntPtr]::Zero
$p=$null
$phase='startup'
$checks=[Collections.Generic.List[object]]::new()
$report=[ordered]@{
 passed=$false;sourceSha=(git rev-parse HEAD).Trim();executable=$Executable
 sha256=(Get-FileHash -LiteralPath $Executable).Hash
 documentSha256=(Get-FileHash -LiteralPath $Document).Hash
 scope='installed ordinary Milo; direct PDF via OS input, no probes, no browser reprint'
 checks=$checks
}

function Pdf-Record([string] $Action,$Data) {
 $step=[ordered]@{utc=[DateTime]::UtcNow.ToString('o');phase=$script:phase;action=$Action;data=$Data}
 $checks.Add($step)
 $line=$step | ConvertTo-Json -Compress -Depth 6
 Add-Content "$Output/stages.jsonl" $line -Encoding utf8
 Write-Host $line
}
function Pdf-MenuIdentity {
 $bar=[MiloProductUi]::GetMenu($h)
 $sub=[MiloProductUi]::GetSubMenu($bar,0)
 $entries=@(for($i=0;$i -lt [MiloProductUi]::GetMenuItemCount($sub);$i++){
  $name=[Text.StringBuilder]::new(256)
  [void][MiloProductUi]::GetMenuString($sub,$i,$name,256,0x400)
  @{name=$name.ToString().Split("`t")[0].Replace('&','');id=[MiloProductUi]::GetMenuItemID($sub,$i)}
 })
 Pdf-Record 'main-menu' @{hwnd=$h.ToInt64();menu=$bar.ToInt64();submenu=$sub.ToInt64();items=$entries}
 $quit=@($entries | Where-Object {$_.name -eq 'Quit Milo'})
 Assert-Check ($quit.Count -eq 1 -and $quit[0].id -ne [uint32]::MaxValue) 'Main Quit command missing'
 return "$bar/$sub/$($quit[0].id)"
}
function Pdf-Launch([string] $InputFile) {
 $start=[Diagnostics.ProcessStartInfo]::new($Executable)
 $start.UseShellExecute=$false
 $start.ArgumentList.Add($InputFile)
 $script:p=[Diagnostics.Process]::Start($start)
 Wait-Observed {$p.Refresh();-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero} 'installed window' 45
 $script:h=$p.MainWindowHandle
 $tabName=[IO.Path]::GetFileName($InputFile)
 Wait-Observed {
  @(Product-Elements $h | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem -and $_.Current.Name -ceq $tabName}).Count -eq 1
 } "opened $tabName"
 Assert-Check ($p.MainModule.FileName -eq [IO.Path]::GetFullPath($Executable)) 'Unexpected executable'
 Pdf-Record 'launch' @{pid=$p.Id;input=$InputFile;sha256=(Get-FileHash -LiteralPath $InputFile).Hash}
 $script:initialMenu=Pdf-MenuIdentity
}
function Pdf-Quit {
 Product-Menu $h 0 'Quit Milo'
 Wait-Observed {$p.HasExited} 'clean product quit'
 Assert-Check ($p.ExitCode -eq 0) 'PDF session did not exit cleanly'
 Pdf-Record 'exit' @{pid=$p.Id;exitCode=$p.ExitCode}
}
function Pdf-Start([string] $Case) {
 $script:phase=$Case
 Product-Click $h 'More actions' "$Output/clicks.jsonl"
 Product-Click $h 'Export current document as PDF…' "$Output/clicks.jsonl"
}
function Pdf-Text([string] $Fragment) {
 Wait-Observed {
  @(Product-Elements $h | Where-Object {$_.Current.Name -like "*$Fragment*"}).Count -gt 0
 } "product result: $Fragment"
 Product-Snapshot $h "$Output/$script:phase-result"
 Pdf-Record 'observed-message' $Fragment
}
function Pdf-Clean {
 Wait-Observed {
  [MiloProductUi]::IsWindowEnabled($h) -and
  @([MiloProductUi]::Windows($p.Id) | Where-Object {$_.Text -eq 'Milo — PDF export'}).Count -eq 0 -and
  @(Product-Elements $h | Where-Object {$_.Current.Name -eq 'Exporting PDF'}).Count -eq 0
 } 'export view and progress dismissed'
 $left=@(Get-ChildItem -LiteralPath $cache,$Output -Filter '.milo-pdf-*' -Force -File)
 Pdf-Record 'remaining-temporary-files' @($left | ForEach-Object {$_.FullName})
 Assert-Check ($left.Count -eq 0) 'PDF staging files remain'
 Assert-Check ((Pdf-MenuIdentity) -eq $script:initialMenu) 'Export changed the main native menu'
}
function Pdf-Written([string] $Destination,[string] $Before='') {
 Wait-Observed {
  (Test-Path -LiteralPath $Destination) -and (Get-FileHash -LiteralPath $Destination).Hash -ne $Before
 } "new bytes in $Destination" 60
 $bytes=[IO.File]::ReadAllBytes($Destination)
 $hash=(Get-FileHash -LiteralPath $Destination).Hash
 Assert-Check ($bytes.Length -gt 10 -and [Text.Encoding]::ASCII.GetString($bytes,0,5) -eq '%PDF-' -and [Text.Encoding]::ASCII.GetString($bytes,$bytes.Length-10,10).Trim().EndsWith('%%EOF')) 'Incomplete PDF'
 Pdf-Record 'file' @{path=$Destination;bytes=$bytes.Length;sha256=$hash;previous=$Before}
 Pdf-Clean
}
function Pdf-Replacement([string] $Mode) {
 $target=Join-Path $Output "$Mode.pdf"
 # Different known bytes on every attempt. The original real PDF remains untouched.
 [IO.File]::WriteAllText($target,"SENTINEL:$Mode")
 $before=(Get-FileHash -LiteralPath $target).Hash
 Pdf-Start $Mode
 Product-SavePicker $h $target -ConfirmOverwrite
 Wait-Observed {
  $fg=[MiloProductUi]::GetForegroundWindow()
  [MiloProductUi]::IsProductPicker($fg,$h) -and $null -ne (Product-NativeButton $fg 'Replace this version')
 } 'explicit version confirmation'
 $dialog=[MiloProductUi]::GetForegroundWindow()
 $message=(Product-Elements $dialog | ForEach-Object {$_.Current.Name}) -join "`n"
 Product-Snapshot $dialog "$Output/$Mode-confirm"
 Assert-Check (($message -split '\r?\n') -ccontains $target) 'Confirmed path differs from picker'
 Assert-Check ((Get-FileHash -LiteralPath $target).Hash -eq $before) 'Overwritten before authorization'
 Pdf-Record 'before-choice' @{path=$target;sha256=$before;dialog=$dialog.ToInt64()}
 $held=$null
 try {
  if($Mode -eq 'changed'){
   [IO.File]::WriteAllText($target,'EXTERNAL_WRITE')
   $changed=(Get-FileHash -LiteralPath $target).Hash
   Assert-Check ($changed -ne $before) 'External write failed'
   $before=$changed
  }
  if($Mode -eq 'locked'){
   # Deny replacement after the real dialog has appeared, not in the OS picker.
   $held=[IO.File]::Open($target,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
  }
  $decision=if($Mode -eq 'declined'){'Cancel'}else{'Replace this version'}
  Product-NativeClick $dialog $decision "$Output/clicks.jsonl"
  Wait-Observed {-not [MiloProductUi]::IsWindowVisible($dialog)} 'replacement confirmation dismissed'
  if($Mode -eq 'replaced'){Pdf-Written $target $before;return}
  switch($Mode) {
   'declined' {Pdf-Text 'Export cancelled.'}
   'changed' {Pdf-Text 'The destination changed.'}
   'locked' {Pdf-Text 'Could not save PDF:'}
  }
  Pdf-Clean
  Assert-Check ((Get-FileHash -LiteralPath $target).Hash -eq $before) 'Existing bytes changed'
  Pdf-Record 'preserved' @{path=$target;sha256=$before}
 } finally {
  if($held){$held.Dispose()}
 }
}

try {
 Pdf-Launch $Document
 $direct=Join-Path $Output 'actual-direct.pdf'
 Pdf-Start 'create'
 Product-SavePicker $h $direct
 Pdf-Written $direct
 $original=(Get-FileHash -LiteralPath $direct).Hash

 Pdf-Start 'picker-cancel'
 $cancelPath=Join-Path $Output 'cancelled.pdf'
 Wait-Observed {
  $fg=[MiloProductUi]::GetForegroundWindow()
  [MiloProductUi]::IsProductPicker($fg,$h) -and $null -ne (Product-NativeButton $fg 'Save')
 } 'native Save before cancel'
 $picker=[MiloProductUi]::GetForegroundWindow()
 Product-PasteFilename $picker $cancelPath
 Product-Snapshot $picker "$Output/cancel-picker"
 # IFileDialog can suggest the adjacent filename-input evidence log. Escape
 # dismisses that dropdown alone. Target the actual dialog button once.
 Product-NativeClick $picker 'Cancel' "$Output/clicks.jsonl"
 Wait-Observed {-not [MiloProductUi]::IsWindowVisible($picker)} 'native Save cancelled'
 Pdf-Text 'Export cancelled.'
 Assert-Check (-not (Test-Path -LiteralPath $cancelPath)) 'File created after cancel'
 Pdf-Clean
 foreach($mode in @('declined','replaced','changed','locked')){
  Pdf-Replacement $mode
  if($mode -ne 'replaced'){Move-Item -LiteralPath "$Output/$mode.pdf" -Destination "$Output/$mode.sentinel"}
 }
 Pdf-Start 'retry-after-failure'
 $retry=Join-Path $Output 'retry.pdf'
 Product-SavePicker $h $retry
 Pdf-Written $retry
 Pdf-Quit
 Assert-Check ((Get-FileHash -LiteralPath $direct).Hash -eq $original) 'First export altered on retry/exit'
 Assert-Check ((Get-FileHash -LiteralPath $Document).Hash -eq $report.documentSha256) 'Markdown changed'

 $phase='long-document'
 $long=Join-Path $Output '长文 #50%.md'
 $rows=1..96 | ForEach-Object {'Row-{0:D3} 中文第{0}段，内容完整。 Verify searchable text and numbers 12345.' -f $_}
 $body=@('# Milo long document','中文标点：搜索、复制！ AZ-9012 #50% (a+b)') + $rows + @('END-98765')
 [IO.File]::WriteAllText($long,($body -join "`n`n"))
 $longHash=(Get-FileHash -LiteralPath $long).Hash
 Pdf-Launch $long
 Pdf-Start 'multipage'
 $longPdf=[IO.Path]::ChangeExtension($long,'pdf')
 Product-SavePicker $h $longPdf
 Pdf-Written $longPdf
 Pdf-Quit
 Assert-Check ((Get-FileHash -LiteralPath $long).Hash -eq $longHash) 'Long Markdown changed'
 $report.passed=$true
} catch {
 $report.error=$_.Exception.ToString()
 $report.stack=$_.ScriptStackTrace
 $report.failedPhase=$phase
 try {Product-DesktopSnapshot "$Output/failure"} catch {Write-Warning $_}
 try {Product-NativeState $h | ConvertTo-Json -Depth 8 | Set-Content "$Output/failure-native.json" -Encoding utf8} catch {Write-Warning $_}
 try {Product-Snapshot $h "$Output/failure"} catch {Write-Warning $_}
 throw
} finally {
 if($p -and -not $p.HasExited){$report.forcedFailureCleanup=$true;$p.Kill($true);[void]$p.WaitForExit(10000)}
 $report | ConvertTo-Json -Depth 10 | Set-Content "$Output/direct-report.json" -Encoding utf8
}
