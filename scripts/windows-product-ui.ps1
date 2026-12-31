# UI test driver for an INSTALLED ordinary application on disposable runners.
# Standard OS input/native control/menu commands only. No product IPC or probes.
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
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int size);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int size);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect rect);
 [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
 delegate bool EnumProc(IntPtr h,IntPtr parameter);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback,IntPtr parameter);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,EnumProc callback,IntPtr parameter);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
 [StructLayout(LayoutKind.Sequential)] struct GuiThreadInfo { public uint size,flags;public IntPtr active,focus,capture,menuOwner,moveSize,caret;public Rect rect; }
 [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint id,ref GuiThreadInfo info);
 [DllImport("user32.dll",EntryPoint="SendMessageW",CharSet=CharSet.Unicode)] static extern IntPtr ReadControlText(IntPtr h,uint message,IntPtr w,StringBuilder text);
 [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")] static extern IntPtr ReadListMessage(IntPtr h,uint message,UIntPtr w,IntPtr l,uint flags,uint timeout,out UIntPtr result);
 [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
 [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 public class InputFocus { public long Active,Focus,MenuOwner;public bool Ctrl,Alt,Shift,Win; }
 public static InputFocus ReadInputFocus(IntPtr dialog){uint pid;uint thread=GetWindowThreadProcessId(dialog,out pid);var info=new GuiThreadInfo();info.size=(uint)Marshal.SizeOf(typeof(GuiThreadInfo));if(!GetGUIThreadInfo(thread,ref info))throw new InvalidOperationException("Cannot observe dialog input focus");return new InputFocus{Active=info.active.ToInt64(),Focus=info.focus.ToInt64(),MenuOwner=info.menuOwner.ToInt64(),Ctrl=(GetAsyncKeyState(0x11)&0x8000)!=0,Alt=(GetAsyncKeyState(0x12)&0x8000)!=0,Shift=(GetAsyncKeyState(0x10)&0x8000)!=0,Win=((GetAsyncKeyState(0x5b)|GetAsyncKeyState(0x5c))&0x8000)!=0};}
 public class EditSelection { public int Start,End; }
 static UIntPtr EditCommand(IntPtr edit,uint command,IntPtr parameter){if(!IsWindow(edit)||ClassName(edit)!="Edit"||!IsWindowEnabled(edit))throw new InvalidOperationException("Native filename Edit is no longer valid");UIntPtr result;if(ReadListMessage(edit,command,UIntPtr.Zero,parameter,2,1000,out result)==IntPtr.Zero)throw new TimeoutException("Native filename Edit did not process command");return result;}
 public static EditSelection ReadEditSelection(IntPtr edit){ulong selection=EditCommand(edit,0x00b0,IntPtr.Zero).ToUInt64();return new EditSelection{Start=(int)(selection&0xffff),End=(int)((selection>>16)&0xffff)};}
 public static void SelectEditText(IntPtr edit){EditCommand(edit,0x00b1,new IntPtr(-1));}
 public static void PasteEditClipboard(IntPtr edit){EditCommand(edit,0x0302,IntPtr.Zero);}
 public class ListSelection { public int Count,Selected; }
 public static ListSelection ReadListSelection(IntPtr h){UIntPtr count,selected;if(ReadListMessage(h,0x1004,UIntPtr.Zero,IntPtr.Zero,2,1000,out count)==IntPtr.Zero||ReadListMessage(h,0x100c,new UIntPtr(ulong.MaxValue),new IntPtr(2),2,1000,out selected)==IntPtr.Zero)throw new TimeoutException("Native printer list did not respond");return new ListSelection{Count=unchecked((int)count.ToUInt64()),Selected=unchecked((int)selected.ToUInt64())};}
 static string ClassName(IntPtr h){var text=new StringBuilder(256);GetClassName(h,text,text.Capacity);return text.ToString();}
 public static bool IsProductPicker(IntPtr dialog,IntPtr main){uint a,b;GetWindowThreadProcessId(dialog,out a);GetWindowThreadProcessId(main,out b);return dialog!=main && a==b && IsWindowVisible(dialog) && ClassName(dialog)=="#32770";}
 public static IntPtr FocusedPickerEdit(IntPtr dialog){uint pid;uint thread=GetWindowThreadProcessId(dialog,out pid);var info=new GuiThreadInfo();info.size=(uint)Marshal.SizeOf(typeof(GuiThreadInfo));if(!GetGUIThreadInfo(thread,ref info))return IntPtr.Zero;var edit=info.focus;return GetAncestor(edit,2)==dialog && ClassName(edit)=="Edit" && IsWindowEnabled(edit)?edit:IntPtr.Zero;}
 public static string ControlText(IntPtr edit){var text=new StringBuilder(32768);ReadControlText(edit,0x0d,new IntPtr(text.Capacity),text);return text.ToString();}
 public class WindowState { public long Handle,Owner;public uint Pid;public string Class,Text;public int Id,Left,Top,Width,Height;public bool Visible,Enabled,Hung; }
 public static WindowState Describe(IntPtr h){uint pid;GetWindowThreadProcessId(h,out pid);Rect rect;GetWindowRect(h,out rect);var text=new StringBuilder(1024);GetWindowText(h,text,text.Capacity);return new WindowState{Handle=h.ToInt64(),Owner=GetWindow(h,4).ToInt64(),Pid=pid,Class=ClassName(h),Text=text.ToString(),Id=GetDlgCtrlID(h),Left=rect.left,Top=rect.top,Width=rect.right-rect.left,Height=rect.bottom-rect.top,Visible=IsWindowVisible(h),Enabled=IsWindowEnabled(h),Hung=IsHungAppWindow(h)};}
 public static WindowState[] Windows(uint pid){var list=new System.Collections.Generic.List<WindowState>();EnumWindows((h,p)=>{var state=Describe(h);if(pid==0||state.Pid==pid)list.Add(state);return true;},IntPtr.Zero);return list.ToArray();}
 public static WindowState[] Controls(IntPtr parent){var list=new System.Collections.Generic.List<WindowState>();EnumChildWindows(parent,(h,p)=>{list.Add(Describe(h));return list.Count<512;},IntPtr.Zero);return list.ToArray();}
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
function Product-NativeButton([IntPtr] $Handle,[string] $Name) {
 # Modern native TaskDialogs can expose a real Win32 Button as UIA Pane.
 # Use observed standard controls, not a guessed accessibility role or point.
 return @([MiloProductUi]::Controls($Handle) | Where-Object {
  $_.Class -eq 'Button' -and $_.Visible -and $_.Enabled -and [MiloProductUi]::ControlText([IntPtr]::new($_.Handle)).Replace('&','') -eq $Name
 }) | Select-Object -First 1
}
function Product-NativeClick([IntPtr] $Handle,[string] $Name,[string] $EvidencePath='') {
 $state=@{key='';stable=0;point=$null}
 Wait-Observed {
  if([MiloProductUi]::GetForegroundWindow() -ne $Handle){return $false}
  $button=Product-NativeButton $Handle $Name
  if($null -eq $button){return $false}
  $point=[MiloProductUi+Point]::new([int]($button.Left+$button.Width/2),[int]($button.Top+$button.Height/2))
  if([MiloProductUi]::GetAncestor([MiloProductUi]::WindowFromPoint($point),2) -ne $Handle){return $false}
  $key="$($button.Handle)|$($button.Left),$($button.Top),$($button.Width),$($button.Height)"
  if($key -eq $state.key){$state.stable++}else{$state.key=$key;$state.stable=1}
  $state.point=$point
  if($EvidencePath){[ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');target=$Name;dialog=$Handle.ToInt64();button=$button;point=@($point.x,$point.y);stableObservations=$state.stable} | ConvertTo-Json -Depth 5 -Compress | Add-Content $EvidencePath -Encoding utf8}
  return $state.stable -ge 2
 } "observed native control $Name"
 [MiloProductUi]::Click($state.point.x,$state.point.y)
}
function Product-Click([IntPtr] $Handle,[string] $Name,[string] $EvidencePath='') {
 Product-Foreground $Handle
 $choice=@{point=$null;key='';stable=0;revealed=$false}
 Wait-Observed {
  try {
   $button=Product-Button $Handle $Name
   if($null -eq $button){$choice.stable=0;return $false}
   $current=$button.Current;$r=$current.BoundingRectangle
   if($current.IsOffscreen -and -not $choice.revealed) {
    # A real readonly-error banner can push conflict actions below the small
    # runner viewport. Ask accessibility to reveal the actual control, then
    # retain the ordinary visible, stable hit-test and OS click requirements.
    $choice.revealed=$true;$scroll=$null
    if($button.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}else{$button.SetFocus()}
    return $false
   }
   if($current.IsOffscreen -or -not $current.IsEnabled -or $r.Width -le 0 -or $r.Height -le 0){$choice.stable=0;return $false}
   $point=[MiloProductUi+Point]::new([int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2))
   $expected=$button.GetRuntimeId() -join ':'
   $hit=[Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($point.x,$point.y))
   $hitName=$hit.Current.Name;$matched=$false
   for($depth=0;$hit -and $depth -lt 12;$depth++) {
    if(($hit.GetRuntimeId() -join ':') -eq $expected){$matched=$true;break}
    $hit=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($hit)
   }
   $ownWindow=[MiloProductUi]::GetAncestor([MiloProductUi]::WindowFromPoint($point),2) -eq $Handle
   if((-not $matched -or -not $ownWindow) -and -not $choice.revealed){$choice.revealed=$true;$button.SetFocus();return $false}
   $key="$expected|$($r.X),$($r.Y),$($r.Width),$($r.Height)|$matched|$ownWindow"
   if($matched -and $ownWindow -and $key -eq $choice.key){$choice.stable++}else{$choice.stable=if($matched -and $ownWindow){1}else{0}}
   $choice.key=$key;$choice.point=$point
   if($EvidencePath){[ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');target=$Name;point=@($point.x,$point.y);rect=@($r.X,$r.Y,$r.Width,$r.Height);hit=$hitName;matchedTarget=$matched;ownWindow=$ownWindow;stableObservations=$choice.stable} | ConvertTo-Json -Compress | Add-Content $EvidencePath -Encoding utf8}
   return $choice.stable -ge 2
  } catch {
   $choice.stable=0
   if($EvidencePath){[ordered]@{target=$Name;observationError=$_.Exception.Message} | ConvertTo-Json -Compress | Add-Content $EvidencePath -Encoding utf8}
   return $false
  }
 } "stable visible hit-test target $Name"
 # Send exactly one ordinary OS click after its actual target was observed.
 [MiloProductUi]::Click($choice.point.x,$choice.point.y)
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
# MainWindowHandle can refer to the 16x16 single-instance or event window.
# Re-enumerate on each observation. The WebView's UIA provider runs in a
# different process, so bind PID at the native root, not at the toolbar.
function Wait-ProductMainWindow([Diagnostics.Process] $Product,[string] $Control='New document') {
 $result=@{handle=[IntPtr]::Zero}
 Wait-Observed {
  $Product.Refresh()
  Assert-Check (-not $Product.HasExited) 'Product exited before the main window was usable'
  $windows=@([MiloProductUi]::Windows($Product.Id) | Where-Object {$_.Visible})
  $matchesFound=@()
  foreach($w in $windows){
   if($w.Pid -ne $Product.Id -or $w.Owner -ne 0 -or $w.Class -cne 'Tauri Window' -or
      $w.Width -le 16 -or $w.Height -le 16 -or -not $w.Enabled -or $w.Hung){continue}
   $candidate=[IntPtr]::new($w.Handle)
   if([MiloProductUi]::GetMenu($candidate) -eq [IntPtr]::Zero){continue}
   try {
    $button=Product-Button $candidate $Control
    if($button -and -not $button.Current.IsOffscreen){$matchesFound+=$candidate}
   } catch {if(-not (Product-IsUnavailableUiaElement $_.Exception)){throw}}
  }
  [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');pid=$Product.Id;reported=$Product.MainWindowHandle.ToInt64()
   visible=$windows;control=$Control;matches=@($matchesFound | ForEach-Object {$_.ToInt64()})} |
   ConvertTo-Json -Depth 5 -Compress | Add-Content "$Output/main-windows.jsonl" -Encoding utf8
  if($matchesFound.Count -ne 1){return $false}
  $result.handle=$matchesFound[0]
  return $true
 } "unique live Milo main window with $Control" 45
 return $result.handle
}

function Product-Source([IntPtr] $Handle) {
 return @(Product-Elements $Handle | Where-Object { $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -match 'Markdown (source|源码)' }) | Select-Object -First 1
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
 $inputReady=@{key='';stable=0}
 Wait-Observed {
  $current=Product-Source $Handle
  if($null -eq $current -or -not $current.Current.HasKeyboardFocus -or -not $current.Current.IsEnabled){$inputReady.stable=0;return $false}
  $value=$current.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current
  if($value.IsReadOnly){$inputReady.stable=0;return $false}
  $key=($current.GetRuntimeId() -join ':')+'|'+$current.Current.Name+'|'+$value.Value
  if($key -eq $inputReady.key){$inputReady.stable++}else{$inputReady.key=$key;$inputReady.stable=1}
  return $inputReady.stable -ge 2
 } 'stable mounted Source owns actual keyboard focus'
 Assert-Check ([MiloProductUi]::Chord(@(0x11,0x41)) -eq 4) 'Ctrl+A input failed'
 Assert-Check ([MiloProductUi]::Text($Text) -eq $Text.Length*2) 'Unicode OS input failed'
 Wait-Observed { $actual=Product-Value (Product-Source $Handle); $null -ne $actual -and $actual.Replace("`r`n","`n") -ceq $Text.Replace("`r`n","`n") } 'full source publication'
}
function Product-Menu([IntPtr] $Handle,[int] $Submenu,[string] $Label) {
 $tabsBefore=0
 if($Label -eq 'New Document') { $tabsBefore=@(Product-Elements $Handle | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem}).Count }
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
 if($Label -eq 'New Document') {
  # WM_COMMAND only enqueues the frontend action. An old Source field may
  # remain accessible until the new tab is committed; never type into it.
  Wait-Observed {@(Product-Elements $Handle | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem}).Count -eq $tabsBefore+1} 'new document tab committed'
 }
}
function Product-Snapshot([IntPtr] $Handle,[string] $Prefix) {
 $elements=Product-Elements $Handle
 $entries=@($elements | ForEach-Object {
  # A changing WebView tree can retire an element between enumeration and read.
  # Preserve that observation instead of losing the whole evidence snapshot.
  try {
   $current=$_.Current
   $entry=[ordered]@{name=$current.Name;type=if($current.ControlType){$current.ControlType.ProgrammaticName}else{'Unavailable'};focused=$current.HasKeyboardFocus;automationId=$current.AutomationId}
   $pattern=$null
   if($current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) { $entry.value=$pattern.Current.Value }
   $entry
  } catch { [ordered]@{unavailable=$true;error=$_.Exception.Message} }
 })
 # Preserve an explicit [] when a UIA client sees no descendants.
 ConvertTo-Json -InputObject $entries -Depth 4 | Set-Content "$Prefix-ui.json" -Encoding utf8
 $w=[Windows.Automation.AutomationElement]::FromHandle($Handle);$r=$w.Current.BoundingRectangle
 $image=[Drawing.Bitmap]::new([int]$r.Width,[int]$r.Height);$g=[Drawing.Graphics]::FromImage($image)
 try {$g.CopyFromScreen([int]$r.X,[int]$r.Y,0,0,$image.Size);$image.Save("$Prefix.png")} finally {$g.Dispose();$image.Dispose()}
}

function Product-DesktopSnapshot([string] $Prefix) {
 $image=[Drawing.Bitmap]::new([MiloProductUi]::GetSystemMetrics(0),[MiloProductUi]::GetSystemMetrics(1));$graphics=[Drawing.Graphics]::FromImage($image)
 try {$graphics.CopyFromScreen(0,0,0,0,$image.Size);$image.Save("$Prefix-desktop.png")} finally {$graphics.Dispose();$image.Dispose()}
}

function Product-NativeState([IntPtr] $Main) {
 $foreground=[MiloProductUi]::GetForegroundWindow()
 $mainState=[MiloProductUi]::Describe($Main)
 $edit=if([MiloProductUi]::IsProductPicker($foreground,$Main)){[MiloProductUi]::FocusedPickerEdit($foreground)}else{[IntPtr]::Zero}
 return [ordered]@{main=$mainState;foreground=[MiloProductUi]::Describe($foreground);windows=@([MiloProductUi]::Windows($mainState.Pid));foregroundControls=@([MiloProductUi]::Controls($foreground));filenameEdit=$edit.ToInt64();filename=if($edit -ne [IntPtr]::Zero){[MiloProductUi]::ControlText($edit)}else{$null}}
}

function Product-IsUnavailableUiaElement([Exception] $Exception) {
 # PowerShell wraps UIA calls in MethodInvocationException. Handle only the
 # actual element-retirement condition; unrelated errors remain failures.
 for($cause=$Exception;$null -ne $cause;$cause=$cause.InnerException) {
  if($cause.GetType().FullName -eq 'System.Windows.Automation.ElementNotAvailableException' -or $cause.HResult -eq -2147220991){return $true}
 }
 return $false
}

function Product-FilenameHostSnapshot([IntPtr] $Dialog) {
 # Reacquire from the live HWND on every sample. FindFirst avoids enumerating
 # unrelated shell/provider descendants which may retire during FindAll.
 try {
  $root=[Windows.Automation.AutomationElement]::FromHandle($Dialog)
  $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'FileNameControlHost')
  $filenameHostElement=$root.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
  if($null -eq $filenameHostElement){return @{available=$false;reason='filename-host-not-mounted';error=$null}}
  # Explicit getters preserve the original provider exception inside the
  # PowerShell method wrapper instead of a later missing-property error.
  $current=$filenameHostElement.get_Current()
  return @{available=$true;reason=$null;error=$null;bounds=$current.get_BoundingRectangle();nativeHandle=$current.get_NativeWindowHandle();automationId=$current.get_AutomationId()}
 } catch {
  if(-not (Product-IsUnavailableUiaElement $_.Exception)){throw}
  return @{available=$false;reason='retired-uia-element';error=$_.Exception.ToString()}
 }
}

function Product-FilenameObservation([IntPtr] $Dialog,[string] $EvidencePath,[string] $Stage) {
 $filenameEdit=[MiloProductUi]::FocusedPickerEdit($Dialog)
 $hostSnapshot=Product-FilenameHostSnapshot $Dialog
 $hostRect=if($hostSnapshot.available){$hostSnapshot.bounds}else{$null}
 $editState=if($filenameEdit -ne [IntPtr]::Zero){[MiloProductUi]::Describe($filenameEdit)}else{$null}
 $dialogState=[MiloProductUi]::Describe($Dialog)
 $isFilename=$false
 if($editState -and $hostRect -and -not $hostRect.IsEmpty) {
  # Cross-check the focused Win32 Edit against the observed IFileDialog filename
  # host. A focused Search/address Edit must never qualify as the filename.
  $isFilename=$editState.Pid -eq $dialogState.Pid -and $editState.Class -eq 'Edit' -and $editState.Visible -and $editState.Enabled -and
   $hostRect.Contains([Windows.Point]::new($editState.Left+$editState.Width/2,$editState.Top+$editState.Height/2))
 }
 $observation=[ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');stage=$Stage;available=$hostSnapshot.available;uiaReason=$hostSnapshot.reason;uiaError=$hostSnapshot.error;dialog=$dialogState;foreground=[MiloProductUi]::Describe([MiloProductUi]::GetForegroundWindow());inputFocus=[MiloProductUi]::ReadInputFocus($Dialog);edit=$editState;filenameHost=if($hostSnapshot.available){@{automationId=$hostSnapshot.automationId;nativeHandle=$hostSnapshot.nativeHandle;bounds=@($hostRect.X,$hostRect.Y,$hostRect.Width,$hostRect.Height)}}else{$null};isFilename=$isFilename;text=if($filenameEdit -ne [IntPtr]::Zero){[MiloProductUi]::ControlText($filenameEdit)}else{$null};selection=if($isFilename){[MiloProductUi]::ReadEditSelection($filenameEdit)}else{$null};clipboardSequence=[MiloProductUi]::GetClipboardSequenceNumber();clipboardOwner=[MiloProductUi]::GetClipboardOwner().ToInt64();clipboardText=Get-Clipboard -Raw}
 $observation | ConvertTo-Json -Depth 7 -Compress | Add-Content $EvidencePath -Encoding utf8
 return $observation
}

function Product-CurrentFilenameObservation([IntPtr] $Dialog,[string] $EvidencePath,[string] $Stage) {
 $filenameSample=@{value=$null}
 Wait-Observed {
  $candidate=Product-FilenameObservation $Dialog $EvidencePath $Stage
  if(-not $candidate.available){return $false}
  $filenameSample.value=$candidate
  return $true
 } "current filename observation: $Stage"
 return $filenameSample.value
}

function Product-PasteFilename([IntPtr] $Dialog,[string] $Path) {
 Assert-Check ($env:GITHUB_ACTIONS -eq 'true') 'Native filename input only on disposable runner'
 $inputLog="$Path.filename-input.jsonl";$filenameInput=@{edit=0L;key='';stable=0;clipboardSequence=0U}
 Product-CurrentFilenameObservation $Dialog $inputLog 'before-filename-focus' | Out-Null
 $focusQueued=[MiloProductUi]::Chord(@(0x12,0x4e))
 Assert-Check ($focusQueued -eq 4) 'Native file name focus input not queued'
 Wait-Observed {
  $seen=Product-FilenameObservation $Dialog $inputLog 'wait-real-filename-focus'
  if(-not $seen.available -or -not $seen.isFilename -or $seen.foreground.Handle -ne $Dialog.ToInt64() -or $seen.inputFocus.Ctrl -or $seen.inputFocus.Alt -or $seen.inputFocus.Shift){$filenameInput.stable=0;return $false}
  $key="$($seen.edit.Handle)|$($seen.text)|$($seen.selection.Start):$($seen.selection.End)"
  if($key -eq $filenameInput.key){$filenameInput.stable++}else{$filenameInput.key=$key;$filenameInput.stable=1}
  $filenameInput.edit=$seen.edit.Handle
  return $filenameInput.stable -ge 2
 } 'identified stable native filename Edit and released modifiers'
 $edit=[IntPtr]::new($filenameInput.edit)
 Set-Clipboard -Value $Path
 $filenameInput.clipboardSequence=[MiloProductUi]::GetClipboardSequenceNumber()
 $before=Product-CurrentFilenameObservation $Dialog $inputLog 'before-select-and-paste'
 Assert-Check ($before.isFilename -and $before.edit.Handle -eq $filenameInput.edit -and $before.foreground.Handle -eq $Dialog.ToInt64()) 'Filename control/focus changed before input'
 Assert-Check ($before.clipboardText -ceq $Path -and $before.clipboardSequence -eq $filenameInput.clipboardSequence) 'Filename clipboard changed before paste'
 Assert-Check ($before.text.Length -lt 65535) 'Filename selection exceeds observable native range'
 # SendInput's count proves enqueue only. Use synchronous standard Edit
 # select-all/paste commands to this identified native filename control.
 # WM_PASTE emits normal edit notifications; do not use WM_SETTEXT, product IPC,
 # guessed handles or repeated Ctrl+V. The real Save/overwrite dialogs remain.
 [MiloProductUi]::SelectEditText($edit)
 Wait-Observed {
  $seen=Product-FilenameObservation $Dialog $inputLog 'selection-processed'
  if(-not $seen.available){return $false}
  Assert-Check ($seen.isFilename -and $seen.edit.Handle -eq $filenameInput.edit) 'Filename Edit changed while selecting'
  return $seen.selection.Start -eq 0 -and $seen.selection.End -eq $seen.text.Length
 } 'native filename select-all actually processed'
 Assert-Check ((Get-Clipboard -Raw) -ceq $Path -and [MiloProductUi]::GetClipboardSequenceNumber() -eq $filenameInput.clipboardSequence) 'Filename clipboard changed while selecting'
 [MiloProductUi]::PasteEditClipboard($edit)
 Wait-Observed {
  $seen=Product-FilenameObservation $Dialog $inputLog 'paste-processed'
  if(-not $seen.available){return $false}
  Assert-Check ($seen.isFilename -and $seen.edit.Handle -eq $filenameInput.edit) 'Filename Edit changed while pasting'
  Assert-Check ($seen.clipboardText -ceq $Path -and $seen.clipboardSequence -eq $filenameInput.clipboardSequence) 'Filename clipboard changed during paste'
  return $seen.text -ceq $Path -and $seen.foreground.Handle -eq $Dialog.ToInt64()
 } 'exact native filename text after one targeted paste'
}

function Product-SavePicker([IntPtr] $Main,[string] $Path,[uint32] $PrintHostPid=0,[switch] $ConfirmOverwrite,[switch] $KeepDefault) {
 $pickerState=@{dialog=[IntPtr]::Zero;last=''}
 Wait-Observed {
  $foreground=[MiloProductUi]::GetForegroundWindow()
  $owned=[MiloProductUi]::IsProductPicker($foreground,$Main)
  # Windows' system Print dialog is hosted by WebView2 in another process.
  # Accept only the observed print-host PID with the actual preview as root
  # owner, never an unrelated foreground Save dialog.
  $state=[MiloProductUi]::Describe($foreground)
  if(-not $owned -and $PrintHostPid -ne 0){$owned=$state.Pid -eq $PrintHostPid -and $state.Class -eq '#32770' -and $state.Visible -and [MiloProductUi]::GetAncestor($foreground,3) -eq $Main}
  if(-not $owned){return $false}
  $confirm=@([MiloProductUi]::Controls($foreground) | Where-Object {$_.Id -eq 1 -and $_.Class -eq 'Button'}) | Select-Object -First 1
  $label=if($null -ne $confirm){$confirm.Text.Replace('&','')}else{'<missing>'}
  $key="$($state.Handle)|$($state.Text)|$label"
  if($key -ne $pickerState.last){[ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');dialog=$state;confirm=$confirm} | ConvertTo-Json -Depth 5 -Compress | Add-Content "$Path.dialog-transitions.jsonl" -Encoding utf8;$pickerState.last=$key}
  if($label -ne 'Save'){return $false}
  $pickerState.dialog=$foreground
  return $true
 } 'actual native owned Save dialog purpose'
 $dialog=$pickerState.dialog
 $state=[MiloProductUi]::Describe($dialog)
 $confirm=@([MiloProductUi]::Controls($dialog) | Where-Object {$_.Id -eq 1 -and $_.Class -eq 'Button'}) | Select-Object -First 1
 [ordered]@{dialog=$state;confirm=$confirm} | ConvertTo-Json -Depth 5 | Set-Content "$Path.dialog-purpose.json" -Encoding utf8
 $confirmText=if($null -ne $confirm){$confirm.Text}else{'<missing>'}
 Assert-Check ($confirmText.Replace('&','') -eq 'Save') "Expected Save dialog; got '$($state.Text)' / '$confirmText'"
 if($KeepDefault) {
  Assert-Check ($env:GITHUB_ACTIONS -eq 'true') 'Synthetic default-path navigation only on runner'
  Assert-Check ([MiloProductUi]::Chord(@(0x12,0x44)) -eq 4) 'Native address bar focus failed'
  Set-Clipboard -Value ([IO.Path]::GetDirectoryName($Path))
  Assert-Check ([MiloProductUi]::Chord(@(0x11,0x56)) -eq 4) 'Native directory paste failed'
  Assert-Check ([MiloProductUi]::Chord(@(0x0d)) -eq 2) 'Native directory navigation failed'
 }
 if(-not $KeepDefault -and $PrintHostPid -eq 0) {
  Product-PasteFilename $dialog $Path
 } else {
 Assert-Check ([MiloProductUi]::Chord(@(0x12,0x4e)) -eq 4) 'Native file name focus failed'
 $filenameReady=@{edit=[IntPtr]::Zero;key='';stable=0}
 Wait-Observed {
  $focused=[MiloProductUi]::FocusedPickerEdit($dialog)
  if($focused -eq [IntPtr]::Zero -or [MiloProductUi]::GetForegroundWindow() -ne $dialog){$filenameReady.stable=0;return $false}
  $key="$focused|$([MiloProductUi]::ControlText($focused))"
  if($key -eq $filenameReady.key){$filenameReady.stable++}else{$filenameReady.key=$key;$filenameReady.stable=1}
  $filenameReady.edit=$focused
  return $filenameReady.stable -ge 2
 } 'stable focused enabled native filename Edit'
 $edit=$filenameReady.edit
 # Use normal paste so IFileDialog receives the same edit notifications as a
 # user action. WM_SETTEXT can change the displayed Edit without its model.
 # This helper is restricted to disposable runners with synthetic paths.
 Assert-Check ($env:GITHUB_ACTIONS -eq 'true') 'Clipboard input only on disposable runner'
 if(-not $KeepDefault) {
  Set-Clipboard -Value $Path
  Assert-Check ((Get-Clipboard -Raw) -ceq $Path) 'Synthetic filename clipboard mismatch'
  Assert-Check ([MiloProductUi]::Chord(@(0x11,0x41)) -eq 4) 'Native filename selection failed'
  Assert-Check ([MiloProductUi]::Chord(@(0x11,0x56)) -eq 4) 'Native filename paste failed'
  Wait-Observed {
   $actualName=[MiloProductUi]::ControlText($edit)
   [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');expected=$Path;actual=$actualName;dialog=$dialog.ToInt64();edit=$edit.ToInt64();foreground=[MiloProductUi]::GetForegroundWindow().ToInt64();focusedEdit=[MiloProductUi]::FocusedPickerEdit($dialog).ToInt64()} | ConvertTo-Json -Compress | Add-Content "$Path.filename-input.jsonl" -Encoding utf8
   return $actualName -ceq $Path
  } 'exact native filename text'
 }
 }
 $edit=[MiloProductUi]::FocusedPickerEdit($dialog)
 Assert-Check ($edit -ne [IntPtr]::Zero) 'Native filename focus missing before Save'
 [ordered]@{scope=if(-not $KeepDefault -and $PrintHostPid -eq 0){'identified native IFileDialog Edit; synchronous EM_SETSEL/WM_PASTE; exact readback; OS Enter'}else{'existing OS filename/default/print input; exact readback; OS Enter'};dialog=$dialog.ToInt64();edit=$edit.ToInt64();path=[MiloProductUi]::ControlText($edit)} | ConvertTo-Json | Set-Content "$Path.picker.json" -Encoding utf8
 Assert-Check ([MiloProductUi]::GetForegroundWindow() -eq $dialog) 'Native save picker lost foreground'
 Assert-Check ([MiloProductUi]::Chord(@(0x0d)) -eq 2) 'Native file save Enter failed'
 if($ConfirmOverwrite) {
  $overwrite=@{dialog=[IntPtr]::Zero}
  Wait-Observed {
   if(-not [MiloProductUi]::IsWindowVisible($dialog)){return $true}
   $top=[MiloProductUi]::GetForegroundWindow()
   if($top -ne $dialog -and [MiloProductUi]::IsProductPicker($top,$Main) -and $null -ne (Product-NativeButton $top 'Yes')) {$overwrite.dialog=$top;return $true}
   return $false
  } 'native Save result or explicit overwrite confirmation'
  if($overwrite.dialog -ne [IntPtr]::Zero) {
   Product-Snapshot $overwrite.dialog "$Path.native-overwrite"
   Assert-Check ([MiloProductUi]::ControlText([IntPtr]::new((Product-NativeButton $overwrite.dialog 'Yes').Handle)) -eq '&Yes') 'Native overwrite mnemonic changed'
   Assert-Check ([MiloProductUi]::Chord(@(0x12,0x59)) -eq 4) 'Native overwrite Yes mnemonic failed'
   [ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');button='Yes';dialog=$overwrite.dialog.ToInt64();path=$Path} | ConvertTo-Json -Compress | Add-Content "$Path.dialog-transitions.jsonl"
  }
 }
 Wait-Observed {-not [MiloProductUi]::IsWindowVisible($dialog)} 'native Save dialog dismissed'
}
