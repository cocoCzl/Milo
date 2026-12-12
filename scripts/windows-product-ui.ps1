# UI test driver for an INSTALLED ordinary application on disposable runners.
# Standard OS input/menu commands only. No product IPC or diagnostic features.
. "$PSScriptRoot/windows-package-common.ps1"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MiloProductUi {
 [StructLayout(LayoutKind.Sequential)] public struct Keyboard { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int x,y;public uint data,flags,time;public UIntPtr extra; }
 [StructLayout(LayoutKind.Explicit)] public struct Data { [FieldOffset(0)] public Keyboard key;[FieldOffset(0)] public Mouse mouse; }
 [StructLayout(LayoutKind.Sequential)] public struct Input { public uint type;public Data data; }
 [DllImport("user32.dll")] static extern uint SendInput(uint count,Input[] inputs,int size);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int command);
 [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y;public Point(int x,int y){this.x=x;this.y=y;} }
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static void Click(int x,int y){SetCursorPos(x,y);mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr m,int i);
 [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr m);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuString(IntPtr m,uint i,StringBuilder text,int size,uint flags);
 [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr m,int i);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,UIntPtr w,IntPtr l);
 public static uint Chord(ushort[] keys) {
  var list=new Input[keys.Length*2];
  for(int i=0;i<keys.Length;i++){list[i].type=1;list[i].data.key.vk=keys[i];list[keys.Length+i].type=1;list[keys.Length+i].data.key.vk=keys[keys.Length-1-i];list[keys.Length+i].data.key.flags=2;}
  return SendInput((uint)list.Length,list,Marshal.SizeOf(typeof(Input)));
 }
 public static uint Text(string text) {
  var list=new Input[text.Length*2];
  for(int i=0;i<text.Length;i++){list[i*2].type=1;if(text[i]=='\n'){list[i*2].data.key.vk=13;}else{list[i*2].data.key.scan=text[i];list[i*2].data.key.flags=4;}list[i*2+1]=list[i*2];list[i*2+1].data.key.flags|=2;}
  return SendInput((uint)list.Length,list,Marshal.SizeOf(typeof(Input)));
 }
}
'@
function Product-Elements([IntPtr] $Handle) {
 $w=[Windows.Automation.AutomationElement]::FromHandle($Handle)
 return $w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
}
function Product-Button([IntPtr] $Handle,[string] $Name) {
 return @(Product-Elements $Handle | Where-Object { ($_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem) -and $_.Current.Name -eq $Name }) | Select-Object -First 1
}
function Product-Click([IntPtr] $Handle,[string] $Name) {
 Product-Foreground $Handle
 Wait-Observed { $null -ne (Product-Button $Handle $Name) } "button $Name"
 $button=Product-Button $Handle $Name
 # WebView toggle buttons may expose no InvokePattern. Use the observed
 # accessible rectangle with ordinary mouse input, not synthetic DOM clicks.
 $r=$button.Current.BoundingRectangle
 Assert-Check ($r.Width -gt 0 -and $r.Height -gt 0) "Button is not visible: $Name"
 $point=[MiloProductUi+Point]::new([int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2))
 Wait-Observed { [MiloProductUi]::GetAncestor([MiloProductUi]::WindowFromPoint($point),2) -eq $Handle } "unobscured button $Name"
 [MiloProductUi]::Click($point.x,$point.y)
}
function Product-Foreground([IntPtr] $Handle) {
 # Runner desktop is 1024x768, smaller than the default product window.
 # Maximize into its work area so bottom confirmation buttons are reachable.
 [void][MiloProductUi]::ShowWindow($Handle,3)
 if([MiloProductUi]::GetForegroundWindow() -ne $Handle) {
  # An ordinary OS Alt keystroke permits foreground activation under Windows'
  # foreground lock. Do not assume SetForegroundWindow succeeded.
  Assert-Check ([MiloProductUi]::Chord(@(0x12)) -eq 2) 'Foreground Alt input failed'
  [void][MiloProductUi]::SetForegroundWindow($Handle)
 }
 Wait-Observed { [MiloProductUi]::GetForegroundWindow() -eq $Handle } 'ordinary product foreground'
}
function Product-Source([IntPtr] $Handle) {
 return @(Product-Elements $Handle | Where-Object { $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -like '*Markdown source*' }) | Select-Object -First 1
}
function Product-Value($Element) {
 if ($null -eq $Element) { return $null }
 return $Element.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
}
function Product-Type([IntPtr] $Handle,[string] $Text) {
 Product-Foreground $Handle
 # Mode switches and dismissing a modal publish accessibility asynchronously.
 Wait-Observed { $null -ne (Product-Source $Handle) } 'accessible Source editor after transition'
 $source=Product-Source $Handle
 Assert-Check ($null -ne $source) 'Source edit field unavailable'
 $source.SetFocus()
 Assert-Check ([MiloProductUi]::Chord(@(0x11,0x41)) -eq 4) 'Ctrl+A input failed'
 Assert-Check ([MiloProductUi]::Text($Text) -eq $Text.Length*2) 'Unicode OS input failed'
 Wait-Observed { (Product-Value (Product-Source $Handle)).Replace("`r`n","`n") -eq $Text.Replace("`r`n","`n") } 'full source publication'
}
function Product-Menu([IntPtr] $Handle,[int] $Submenu,[string] $Label) {
 $m=[MiloProductUi]::GetSubMenu([MiloProductUi]::GetMenu($Handle),$Submenu)
 $found=$false
 for($index=0;$index -lt [MiloProductUi]::GetMenuItemCount($m);$index++) {
  $s=[Text.StringBuilder]::new(256)
  [void][MiloProductUi]::GetMenuString($m,$index,$s,256,0x400)
  if($s.ToString().Split("`t")[0].Replace('&','') -eq $Label) {
   $id=[MiloProductUi]::GetMenuItemID($m,$index)
   Assert-Check ([MiloProductUi]::PostMessage($Handle,0x111,[UIntPtr]::new($id),[IntPtr]::Zero)) 'Menu delivery failed'
   $found=$true;break
  }
 }
 Assert-Check $found "Actual native menu item missing: $Label"
}
function Product-Snapshot([IntPtr] $Handle,[string] $Prefix) {
 $elements=Product-Elements $Handle
 @($elements | ForEach-Object {
  $entry=[ordered]@{name=$_.Current.Name;type=$_.Current.ControlType.ProgrammaticName}
  $pattern=$null
  if($_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) { $entry.value=$pattern.Current.Value }
  $entry
 }) | ConvertTo-Json -Depth 4 | Set-Content "$Prefix-ui.json" -Encoding utf8
 $w=[Windows.Automation.AutomationElement]::FromHandle($Handle);$r=$w.Current.BoundingRectangle
 $image=[Drawing.Bitmap]::new([int]$r.Width,[int]$r.Height);$g=[Drawing.Graphics]::FromImage($image)
 try {$g.CopyFromScreen([int]$r.X,[int]$r.Y,0,0,$image.Size);$image.Save("$Prefix.png")} finally {$g.Dispose();$image.Dispose()}
}

function Product-SavePicker([IntPtr] $Main,[string] $Path) {
 Wait-Observed {[MiloProductUi]::GetForegroundWindow() -ne $Main} 'actual native save picker'
 Assert-Check ([MiloProductUi]::Chord(@(0x12,0x4e)) -eq 4) 'Native file name focus failed'
 Assert-Check ([MiloProductUi]::Chord(@(0x11,0x41)) -eq 4) 'Native file name selection failed'
 Assert-Check ([MiloProductUi]::Text($Path) -eq $Path.Length*2) 'Native file name input failed'
 Assert-Check ([MiloProductUi]::Chord(@(0x0d)) -eq 2) 'Native file save Enter failed'
}
