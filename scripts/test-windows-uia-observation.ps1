# Portable host regression with a FAKE UIA provider/native input sink. Run in
# a separate pwsh host; this never launches Milo or verifies a Windows GUI.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$env:GITHUB_ACTIONS='true'
# Reproduce a host that has already resolved the real UIA types. A fake
# System.Windows.Automation.AutomationElement can otherwise lose type lookup
# to the desktop provider and send synthetic HWND 10 to the actual desktop.
if($IsWindows){
 Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
 Write-Output "Desktop provider loaded: $([Windows.Automation.AutomationElement].Assembly.FullName)"
}
Add-Type @'
using System;
public static class FilenameFixture {
 public static string Stage,FaultStage,Fault;
 public static int Remaining,Roots,Selects,Pastes;
 public static bool Retire(string fault){if(Stage!=FaultStage||Fault!=fault||Remaining==0)return false;if(Remaining>0)Remaining--;return true;}
}
public static class MiloProductUi {
 public static uint Chord(ushort[] keys){return (uint)keys.Length*2;}
 public static uint GetClipboardSequenceNumber(){return 42;}
 public static void SelectEditText(IntPtr h){FilenameFixture.Selects++;}
 public static void PasteEditClipboard(IntPtr h){FilenameFixture.Pastes++;}
}
namespace MiloFilenameFixture {
 public class ElementNotAvailableException:Exception {
  public ElementNotAvailableException():base("retired fixture element"){HResult=unchecked((int)0x80040201);} // UIA_E_ELEMENTNOTAVAILABLE
 }
 public enum TreeScope {Descendants}
 public class PropertyCondition {
  public PropertyCondition(object property,string value){if(value!="FileNameControlHost")throw new InvalidOperationException("Wrong filename selector");}
 }
 public class HostData {
  public string AutomationId {get{return "FileNameControlHost";}}
  public int NativeWindowHandle {get{return 20;}}
  public object BoundingRectangle {get{if(FilenameFixture.Retire("bounds"))throw new ElementNotAvailableException();return "fixture bounds";}}
 }
 public class AutomationElement {
  public static object AutomationIdProperty=new object();
  public static AutomationElement FromHandle(IntPtr h){FilenameFixture.Roots++;return new AutomationElement();}
  public AutomationElement FindFirst(TreeScope scope,PropertyCondition condition){
   if(FilenameFixture.Retire("query"))throw new ElementNotAvailableException();
   if(FilenameFixture.Retire("missing"))return null;
   if(FilenameFixture.Retire("unexpected"))throw new InvalidOperationException("unexpected fixture failure");
   return new AutomationElement();
  }
  public HostData Current {get{if(FilenameFixture.Retire("current"))throw new ElementNotAvailableException();return new HostData();}}
 }
}
'@

# Bind only the provider types in the extracted snapshot to this fixture.
# Keep the production exception filter, wait predicates and input counts.
$tokens=$null;$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'windows-product-ui.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors}
foreach($name in @('Product-IsUnavailableUiaElement','Product-FilenameHostSnapshot','Product-CurrentFilenameObservation','Product-PasteFilename')) {
 $definition=@($tree.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$true) | Where-Object {$_.Name -eq $name})
 if($definition.Count -ne 1){throw "Missing actual tool function: $name"}
 $body=$definition[0].Extent.Text
 if($name -eq 'Product-FilenameHostSnapshot'){
  $body=$body.Replace('[Windows.Automation.', '[MiloFilenameFixture.')
 }
 . ([scriptblock]::Create($body))
}
function Assert-Check([bool] $Condition,[string] $Message){if(-not $Condition){throw $Message}}
function Wait-Observed([scriptblock] $Check,[string] $Label) {
 # A bounded observation fixture, not a real clock/GUI acceptance test.
 for($sample=0;$sample -lt 4;$sample++){if(& $Check){return}}
 throw "Fixture observation deadline: $Label"
}
function Set-Clipboard([string] $Value){$script:clipboard=$Value}
function Get-Clipboard([switch] $Raw){return $script:clipboard}
function Product-FilenameObservation([IntPtr] $Dialog,[string] $EvidencePath,[string] $Stage) {
 [FilenameFixture]::Stage=$Stage
 $snapshot=Product-FilenameHostSnapshot $Dialog
 $script:samples.Add(@{stage=$Stage;available=$snapshot.available;reason=$snapshot.reason})
 $text=if([FilenameFixture]::Pastes){$script:clipboard}else{'source A'}
 return @{available=$snapshot.available;isFilename=$snapshot.available;foreground=@{Handle=10L};inputFocus=@{Ctrl=$false;Alt=$false;Shift=$false};edit=@{Handle=20L};text=$text;selection=@{Start=0;End=$text.Length};clipboardSequence=42U;clipboardText=$script:clipboard}
}

$cases=@(
 @{stage='before-select-and-paste';fault='query';remaining=1;passes=$true},
 @{stage='before-select-and-paste';fault='current';remaining=1;passes=$true},
 @{stage='before-select-and-paste';fault='bounds';remaining=1;passes=$true},
 @{stage='before-filename-focus';fault='missing';remaining=1;passes=$true},
 @{stage='selection-processed';fault='query';remaining=1;passes=$true},
 @{stage='paste-processed';fault='current';remaining=1;passes=$true},
 @{stage='before-select-and-paste';fault='query';remaining=-1;passes=$false},
 @{stage='before-select-and-paste';fault='unexpected';remaining=1;passes=$false}
)
foreach($case in $cases) {
 [FilenameFixture]::Stage='';[FilenameFixture]::FaultStage=$case.stage;[FilenameFixture]::Fault=$case.fault;[FilenameFixture]::Remaining=$case.remaining
 [FilenameFixture]::Roots=0;[FilenameFixture]::Selects=0;[FilenameFixture]::Pastes=0
 $script:clipboard='';$script:samples=[Collections.Generic.List[object]]::new();$failure=$null
 try {Product-PasteFilename ([IntPtr]::new(10)) 'C:\synthetic\target B.md'}catch{$failure=$_}
 if($case.passes) {
  Assert-Check ($null -eq $failure -and [FilenameFixture]::Selects -eq 1 -and [FilenameFixture]::Pastes -eq 1) "Transient observation repeated/lost input: $failure"
  Assert-Check (@($script:samples | Where-Object {-not $_.available}).Count -eq 1) 'Retired/missing sample was not preserved'
  Assert-Check ([FilenameFixture]::Roots -eq $script:samples.Count) 'Snapshot did not reacquire the root for every observation'
 } else {
  Assert-Check ($null -ne $failure -and [FilenameFixture]::Selects -eq 0 -and [FilenameFixture]::Pastes -eq 0) 'Failed observation reached native input'
  if($case.fault -eq 'unexpected'){Assert-Check ($failure.Exception.ToString().Contains('unexpected fixture failure')) 'Unrelated error was swallowed'}
  else{Assert-Check ($failure.Exception.Message.Contains('Fixture observation deadline')) 'Persistent retirement was falsely accepted'}
 }
 Write-Output "PASS fake UIA $($case.stage)/$($case.fault): select=$([FilenameFixture]::Selects), paste=$([FilenameFixture]::Pastes), failed=$($null -ne $failure)"
}
Write-Output 'PASS: portable host regressions only; fake provider/input sink, not Windows product/native validation'
