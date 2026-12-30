# One-off experiment on a synthetic, hash-pinned HTML snapshot. No Milo build or IPC.
. "$PSScriptRoot/windows-product-ui.ps1"
Assert-Check ($env:GITHUB_ACTIONS -eq 'true' -and $IsWindows) 'Disposable runner only'
$output=Join-Path $env:RUNNER_TEMP 'comparison'
New-Item -ItemType Directory $output | Out-Null
$html=Join-Path $env:RUNNER_TEMP 'baseline/milo-nsis-verification/task-export/actual-product-export.html'
Assert-Check ((Get-FileHash $html).Hash -eq '0b37cb2330bffd27896858acaebc3fe082d65ba91d16cb1a542e458fc5495b4e') 'Snapshot identity'
Set-Location $env:RUNNER_TEMP
dotnet new winforms -n PDFProbe --no-restore
Set-Location PDFProbe
dotnet add package Microsoft.Web.WebView2 --version 1.0.3537.50
if($LASTEXITCODE){throw 'Could not restore SDK'}
@'
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;
class Program {
 [STAThread] static void Main(string[] args) {
  var output=args[1];
  var form=new Form{Text="PDF comparison",Width=940,Height=700};
  var view=new WebView2{Dock=DockStyle.Fill};
  form.Controls.Add(view);
  form.Shown+=async (_,_)=>{
   try {
    await view.EnsureCoreWebView2Async();
    var w=view.CoreWebView2;
    File.WriteAllText(Path.Combine(output,"version.txt"),w.Environment.BrowserVersionString);
    var loaded=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    w.NavigationCompleted+=(_,e)=>loaded.TrySetResult(e.IsSuccess);
    w.Navigate(new Uri(args[0]).AbsoluteUri);
    if(!await loaded.Task)throw new Exception("Load failed");
    var settings=w.Environment.CreatePrintSettings();
    settings.ShouldPrintBackgrounds=true;
    settings.ShouldPrintHeaderAndFooter=false;
    using(var stream=await w.PrintToPdfStreamAsync(settings))
    using(var file=File.Create(Path.Combine(output,"stream.pdf")))await stream.CopyToAsync(file);
    if(!await w.PrintToPdfAsync(Path.Combine(output,"file.pdf"),settings))throw new Exception("File method failed");
    w.ShowPrintUI(CoreWebView2PrintDialogKind.Browser);
   } catch(Exception e) {File.WriteAllText(Path.Combine(output,"error.txt"),e.ToString());form.Close();}
  };
  Application.Run(form);
 }
}
'@ | Set-Content Program.cs
dotnet build --no-restore
if($LASTEXITCODE){throw 'Build failed'}
$exe=(Get-ChildItem bin -Filter PDFProbe.exe -Recurse | Select-Object -First 1).FullName
$p=Start-Process $exe -ArgumentList @("`"$html`"","`"$output`"") -PassThru
try {
 Wait-Observed {
  if(Test-Path "$output/error.txt"){throw (Get-Content "$output/error.txt" -Raw)}
  $p.Refresh();$p.MainWindowHandle -ne [IntPtr]::Zero -and (Test-Path "$output/file.pdf")
 } 'both native output files'
 $h=$p.MainWindowHandle
 Product-Foreground $h
 function PrinterCombo {
  $group=Product-Elements $h | Where-Object {$_.Current.Name -eq 'Printer' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Group} | Select-Object -First 1
  if($group){return $group.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ComboBox))}
 }
 Wait-Observed {$null -ne (PrinterCombo)} 'preview printer list'
 Product-Snapshot $h "$output/preview"
 $box=(PrinterCombo).Current.BoundingRectangle
 [MiloProductUi]::Click([int]($box.X+$box.Width/2),[int]($box.Y+$box.Height/2))
 Wait-Observed {@(Product-Elements $h | Where-Object {$_.Current.Name -match 'Save as PDF|See more|Add printer|Print to PDF' -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Text}).Count -gt 0} 'expanded printer choices' 10
 Product-Snapshot $h "$output/expanded"
 $item=Product-Elements $h | Where-Object {$_.Current.Name -eq 'Save as PDF' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::ListItem} | Select-Object -First 1
 $rect=$item.Current.BoundingRectangle
 Assert-Check ($rect.Width -gt 0 -and $rect.Height -gt 0) 'No visible Save as PDF destination'
 [MiloProductUi]::Click([int]($rect.X+$rect.Width/2),[int]($rect.Y+$rect.Height/2))
 Product-Click $h 'Save' "$output/save-click.jsonl"
 Wait-Observed {
  $d=[MiloProductUi]::GetForegroundWindow()
  [MiloProductUi]::GetAncestor($d,3) -eq $h -and ([MiloProductUi]::Describe($d)).Class -eq '#32770'
 } 'WebView2 Save destination'
 $owner=([MiloProductUi]::Describe([MiloProductUi]::GetForegroundWindow())).Pid
 $file=Join-Path $output 'preview-save.pdf'
 Product-SavePicker $h $file $owner
 Wait-Observed {
  if(-not (Test-Path $file)){return $false}
  try {
   $bytes=[IO.File]::ReadAllBytes($file)
   $ascii=[Text.Encoding]::ASCII.GetString($bytes)
   if(-not $ascii.StartsWith('%PDF-') -or -not $ascii.TrimEnd().EndsWith('%%EOF')){return $false}
   [IO.File]::WriteAllBytes((Join-Path $output 'captured-preview.pdf'),$bytes)
   return $true
  }catch{return $false}
 } 'browser Save as PDF file'
 Get-ChildItem -Force $output -Filter '*.pdf' | Select-Object FullName,Length,Attributes,@{n='hash';e={(Get-FileHash -LiteralPath $_.FullName).Hash}} | ConvertTo-Json | Set-Content "$output/before-close.json"
} finally {
 if(-not $p.HasExited){
  Product-Snapshot $p.MainWindowHandle "$output/choices"
  Product-DesktopSnapshot "$output/choices"
  [void]$p.CloseMainWindow()
  [void]$p.WaitForExit(10000)
  Get-ChildItem -Force $output -Filter '*.pdf' | Select-Object FullName,Length,Attributes,@{n='hash';e={(Get-FileHash -LiteralPath $_.FullName).Hash}} | ConvertTo-Json | Set-Content "$output/after-close.json"
 }
}
