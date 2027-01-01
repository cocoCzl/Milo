# UI Automation and Win32 against the installed app only. Never poll the UI
# during an idle interval. Keep timed actions separate from setup and guards.
function Now-Ms { [math]::Round([Diagnostics.Stopwatch]::GetTimestamp()*1000.0/[Diagnostics.Stopwatch]::Frequency,2) }
function Emit([string]$Kind,[string]$Name,[double]$Start,$Details=$null) {
    $event=[ordered]@{kind=$Kind;name=$Name;start=$Start;end=Now-Ms;main=$script:p.Id;details=$Details}
    $event | ConvertTo-Json -Depth 6 -Compress | Add-Content "$Output/events.jsonl" -Encoding utf8
}
function Await-Ui([string]$What,[scriptblock]$Check) {
    $limit=(Now-Ms)+30000
    $script:phase=$What
    do {
        Assert-Check (-not $script:p.HasExited) "Exited during $What"
        try {
            $observed=& $Check
            if($observed){return $observed}
        } catch {
            if(-not (Product-IsUnavailableUiaElement $_.Exception)){throw}
        }
        Start-Sleep -Milliseconds 20
    }while((Now-Ms) -lt $limit)
    throw "Not observed: $What"
}
function Named([string]$Label,$Root=$script:window) {
    $byName=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$Label)
    $Root.FindAll([Windows.Automation.TreeScope]::Descendants,$byName)
}
function Control([string]$Label,$Root=$script:window) {
    foreach($e in (Named $Label $Root)){
        $info=$e.Current
        if($info.ControlType -eq [Windows.Automation.ControlType]::Button -and $info.IsEnabled -and -not $info.IsOffscreen){return $e}
    }
}
function Tabs-Now {
    $byType=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::TabItem)
    $script:window.FindAll([Windows.Automation.TreeScope]::Descendants,$byType)
}
function Selected-Tab([int]$Count) {
    $open=@(Tabs-Now)
    if($open.Count -ne $Count){return}
    foreach($tab in $open){
        if($tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected){return $tab}
    }
}
function Await-Editor([string]$Name,[int]$Count,[switch]$Source) {
    $wanted=if($Name -eq 'Untitled'){$Name}else{Join-Path $files $Name}
    $fieldName=if($Source){"$Name Markdown source (whole file)"}else{"$Name Markdown document"}
    Await-Ui "editor $Name / $Count" {
        $tab=Selected-Tab $Count
        if(-not $tab -or $tab.Current.Name -cne $Name -or $tab.Current.HelpText -cnotin @($wanted,('\\?\'+$wanted))){return}
        foreach($el in (Named $fieldName)){
            $info=$el.Current
            if($info.IsEnabled -and $info.IsKeyboardFocusable -and -not $info.IsOffscreen){
                if($Source){
                    $value=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current
                    if($value.IsReadOnly -or $value.Value.Replace("`r`n","`n") -cne [IO.File]::ReadAllText($wanted)){return}
                }
                return $el
            }
        }
    }
}
function Foreground-Field($Field) {
    if([MiloProductUi]::GetForegroundWindow() -ne $script:h){Product-Foreground $script:h}
    $Field.SetFocus()
    $null=Await-Ui 'actual keyboard focus' {
        $Field.Current.HasKeyboardFocus -and [MiloProductUi]::GetForegroundWindow() -eq $script:h
    }
}
function Start-Main([string]$Label) {
    $start=[Diagnostics.ProcessStartInfo]::new($exe)
    $start.UseShellExecute=$false
    $script:phase="launch $Label"
    $t=Now-Ms
    $script:p=[Diagnostics.Process]::Start($start)
    [IO.File]::WriteAllText("$Output/next","$($script:p.Id)")
    [IO.File]::Move("$Output/next","$Output/owner",$true)
    $script:h=[IntPtr]::Zero
    $observed=Await-Ui 'visible native main' {
        foreach($w in [MiloProductUi]::Windows($script:p.Id)){
            if($w.Visible -and !$w.Owner -and $w.Class -ceq 'Tauri Window' -and $w.Width -gt 16 -and $w.Height -gt 16 -and
                [MiloProductUi]::GetMenu([IntPtr]::new($w.Handle)) -ne [IntPtr]::Zero){return $w}
        }
    }
    $visible=Now-Ms
    $script:h=[IntPtr]::new($observed.Handle)
    $script:window=[Windows.Automation.AutomationElement]::FromHandle($script:h)
    Product-Foreground $script:h
    # A temporary toolbar button has the same name and can take focus during
    # session restore. Only the completed home region owns the measured action.
    $button=Await-Ui 'home action' {
        foreach($region in (Named 'Recent')){
            $action=Control 'New document' $region
            if($action){return $action}
        }
    }
    Foreground-Field $button
    $ready=Now-Ms
    Assert-Check (@(Tabs-Now).Count -eq 0) 'Unexpected restored tab'
    Assert-Check ($script:p.Path -eq $exe -and [MiloProductUi]::Describe($script:h).Pid -eq $script:p.Id) 'Wrong main window'
    Emit 'launch' $Label $t @{visible=$visible;ready=$ready;width=$observed.Width;height=$observed.Height}
}
function Observe([string]$Name,[int]$Seconds=45) {
    $script:phase=$Name
    Write-Host "Observing $Name for $Seconds s"
    Assert-Check (-not $sampler.HasExited) 'Collector exited early'
    Assert-Check (@(Get-Process rustc,cargo,cl,link -ErrorAction SilentlyContinue).Count -eq 0) 'Concurrent compiler'
    $t=Now-Ms
    Start-Sleep -Milliseconds ($Seconds*1000)
    Assert-Check (-not $script:p.HasExited -and -not $sampler.HasExited) 'Unexpected process exit'
    Emit 'idle' $Name $t @{seconds=$Seconds}
}
function Start-Forward([string]$Name) {
    $next=[Diagnostics.ProcessStartInfo]::new($exe)
    $next.UseShellExecute=$false
    if($Name){$next.ArgumentList.Add((Join-Path $files $Name))}
    return [Diagnostics.Process]::Start($next)
}
function Check-Sender($Sender) {
    Assert-Check ($Sender.WaitForExit(15000) -and $Sender.ExitCode -eq 0) 'Forward failed'
    $Sender.Dispose()
}
function Visit([string]$Name,[int]$Count) {
    $t=Now-Ms
    $sender=Start-Forward $Name
    $field=Await-Editor $Name $Count
    Foreground-Field $field
    Emit 'open' $Name $t @{tabs=$Count}
    Check-Sender $sender
}
function Visit-Notes([int]$To,[int]$From=1) {
    foreach($idx in $From..$To){Visit ('note-{0:d2}.md' -f $idx) $idx}
}
function Close-All {
    $count=@(Tabs-Now).Count
    while($count -gt 0){
        $tab=Await-Ui "selected before close $count" {Selected-Tab $count}
        $label='Close '+$tab.Current.Name
        $button=Await-Ui $label {
            foreach($e in (Named $label)){
                if($e.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $e.Current.IsEnabled){return $e}
            }
        }
        $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        $count--
        $null=Await-Ui "closed to $count" {@(Tabs-Now).Count -eq $count}
    }
    $null=Await-Ui 'home after close' {Control 'New document'}
}
function Stop-Main([string]$Label) {
    Assert-Check (@(Tabs-Now).Count -eq 0) 'Close documents before Quit'
    $t=Now-Ms
    Product-Menu $script:h 0 'Quit Milo'
    Assert-Check ($script:p.WaitForExit(30000) -and $script:p.ExitCode -eq 0) 'Normal menu quit failed'
    Emit 'quit' $Label $t
    # Fixed post-exit observation. The external collector keeps the prior graph.
    Start-Sleep -Seconds 10
    Emit 'residual' $Label $t
    $script:window=$null
    $script:p.Dispose()
}
function Click-TimedButton([string]$Label) {
    Product-Foreground $script:h
    $button=Await-Ui "button $Label" {Control $Label}
    $rect=$button.Current.BoundingRectangle
    $point=[MiloProductUi+Point]::new([int]($rect.X+$rect.Width/2),[int]($rect.Y+$rect.Height/2))
    Assert-Check ([MiloProductUi]::GetAncestor([MiloProductUi]::WindowFromPoint($point),2) -eq $script:h) "Button obscured: $Label"
    $hit=[Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($point.x,$point.y))
    $id=$button.GetRuntimeId() -join ':'
    while($hit -and ($hit.GetRuntimeId() -join ':') -ne $id){
        $hit=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($hit)
    }
    Assert-Check ($null -ne $hit) "Button hit test failed: $Label"
    $t=Now-Ms
    [MiloProductUi]::Click($point.x,$point.y)
    return $t
}
function Switch-Mode([string]$Name,[string]$Mode) {
    $t=Click-TimedButton $Mode
    $null=Await-Ui "pressed $Mode" {
        $choice=Control $Mode
        if(-not $choice){return}
        $pattern=$null
        if($choice.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)){
            return $pattern.Current.ToggleState -eq [Windows.Automation.ToggleState]::On
        }
        $property=[Windows.Automation.AutomationProperty]::LookupById(30102)
        if($property){return $choice.GetCurrentPropertyValue($property) -match 'pressed=true'}
        return $false
    }
    if($Mode -eq 'Source'){$null=Await-Editor $Name 1 -Source}
    elseif($Mode -eq 'Edit'){$null=Await-Editor $Name 1}
    else{$null=Await-Ui 'read content' {@(Named 'Mixed').Count -gt 0}}
    Emit 'mode' "$Name-$Mode" $t
}
function Save-Control {
    Visit 'save.md' 1
    $file=Join-Path $files 'save.md'
    $expected='SAVE_ORIGINAL_NATIVE'
    Assert-Check ([MiloProductUi]::Chord(@(0x11,0x23)) -eq 4) 'Ctrl+End failed'
    Assert-Check ([MiloProductUi]::Text('_NATIVE') -eq 14) 'Text injection failed'
    $null=Await-Ui 'marker visible' {@(Named $expected).Count -gt 0}
    Assert-Check ([IO.File]::ReadAllText($file) -ceq 'SAVE_ORIGINAL') 'Autosave already won'
    $t=Now-Ms
    Product-Menu $script:h 1 'Save'
    # Compare serialized UTF-8, not the UIA text. Milkdown escapes both
    # underscores and emits a final LF for this edited visual paragraph.
    $encoded=[Text.Encoding]::UTF8.GetBytes(('SAVE\_ORIGINAL\_NATIVE'+"`n"))
    $null=Await-Ui 'disk saved' {
        $actual=[IO.File]::ReadAllBytes($file)
        $report.saveBytes=[Convert]::ToHexString($actual)
        $report.saveBytes -ceq [Convert]::ToHexString($encoded)
    }
    Emit 'action' 'save' $t
    $report.saveHash=(Get-FileHash $file).Hash
    Close-All
}
