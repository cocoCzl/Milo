# Called ONLY by the isolated installer test, against installed ordinary Milo.
# Win32 SendInput injects into the actual OS input queue, not DOM key dispatch.
function Test-InstalledShortcuts([IntPtr] $Handle, [string] $Output, $Report) {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MiloShortcutInput {
    [StructLayout(LayoutKind.Sequential)] public struct Keyboard { public ushort vk, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int x, y; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] public struct Data { [FieldOffset(0)] public Keyboard keyboard; [FieldOffset(0)] public Mouse mouse; }
    [StructLayout(LayoutKind.Sequential)] public struct Input { public uint type; public Data data; }
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
    public static uint Chord(ushort[] keys) {
        var inputs = new Input[keys.Length * 2];
        for (int i=0; i<keys.Length; i++) { inputs[i].type=1; inputs[i].data.keyboard.vk=keys[i]; }
        for (int i=0; i<keys.Length; i++) { inputs[keys.Length+i].type=1; inputs[keys.Length+i].data.keyboard.vk=keys[keys.Length-1-i]; inputs[keys.Length+i].data.keyboard.flags=2; }
        return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input)));
    }
}
'@
    $checks = [Collections.Generic.List[object]]::new()
    $result = [ordered]@{ source = 'Win32 SendInput to installed ordinary Release WebView/native menu'; status = 'running'; checks = $checks; limitations = 'OS-injected keys; not physical keyboard, real IME, all layouts or full GUI acceptance' }
    $Report.nativeShortcuts = $result
    function Names([IntPtr] $WindowHandle) {
        $window = [Windows.Automation.AutomationElement]::FromHandle($WindowHandle)
        $elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
        return @($elements | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
    }
    function Send-Chord([ushort[]] $Keys) {
        $sent = [MiloShortcutInput]::Chord($Keys)
        Assert-Check ($sent -eq $Keys.Length * 2) "OS input injection rejected: $sent events"
    }
    try {
        [void][MiloShortcutInput]::SetForegroundWindow($Handle)
        # Failure to obtain desktop focus is an environment limitation, before keys.
        try { Wait-Observed { [MiloShortcutInput]::GetForegroundWindow() -eq $Handle } 'native shortcut foreground' 10 }
        catch { $result.status = 'unavailable'; $result.reason = $_.Exception.Message; return }
        $before = Names $Handle
        Assert-Check (@($before | Where-Object { $_ -eq 'Quick open' }).Count -gt 0) 'Installed sidebar not ready'
        $before | ConvertTo-Json | Set-Content "$Output/shortcuts-before.json" -Encoding utf8

        # Toggle once: a duplicate native/WebView delivery would immediately undo it.
        Send-Chord @(0x11, 0x10, 0x46)
        Wait-Observed { @(Names $Handle | Where-Object { $_ -like 'Exit focus mode*' }).Count -eq 1 } 'one Ctrl+Shift+F enters focus mode'
        $checks.Add(@{ chord = 'Ctrl+Shift+F'; result = 'entered once' })
        Send-Chord @(0x11, 0x10, 0x46)
        Wait-Observed { @(Names $Handle | Where-Object { $_ -eq 'Enter focus mode' }).Count -eq 1 } 'one Ctrl+Shift+F leaves focus mode'
        $checks.Add(@{ chord = 'Ctrl+Shift+F'; result = 'left once' })

        # Native file/save/folder pickers, with cancel: no synthetic document edits.
        # Quick Open has no chosen root yet, so Ctrl+P must open its folder picker.
        foreach ($case in @(
            @{ label = 'Ctrl+O'; keys = @(0x11, 0x4f) },
            @{ label = 'Ctrl+Shift+O'; keys = @(0x11, 0x10, 0x4f) },
            @{ label = 'Ctrl+Shift+S'; keys = @(0x11, 0x10, 0x53) },
            @{ label = 'Ctrl+P (first folder selection)'; keys = @(0x11, 0x50) }
        )) {
            Assert-Check ([MiloShortcutInput]::GetForegroundWindow() -eq $Handle) 'Lost installed app focus before shortcut'
            Send-Chord $case.keys
            Wait-Observed {
                $foreground = [MiloShortcutInput]::GetForegroundWindow()
                $foreground -ne $Handle -and [MiloShortcutInput]::GetWindow($foreground, 4) -eq $Handle
            } "$($case.label) native owned picker"
            $dialog = [MiloShortcutInput]::GetForegroundWindow()
            $names = Names $dialog
            $checks.Add(@{ chord = $case.label; ownedDialogHandle = $dialog.ToInt64(); dialogNames = $names; result = 'opened native picker' })
            Send-Chord @(0x1b)
            Wait-Observed { [MiloShortcutInput]::GetForegroundWindow() -eq $Handle } 'single Escape returns to original app without a second picker'
        }
        $result.status = 'passed'
    } catch {
        $result.status = 'failed'; $result.error = $_.Exception.ToString()
        throw
    } finally {
        try { Names $Handle | ConvertTo-Json | Set-Content "$Output/shortcuts-after.json" -Encoding utf8 } catch { $result.snapshotError = $_.Exception.Message }
        $result | ConvertTo-Json -Depth 12 | Set-Content "$Output/shortcuts-report.json" -Encoding utf8
    }
}
