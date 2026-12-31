# Use NTFS allocation, not file length rounded to an assumed cluster size.
Add-Type @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class MiloProfileDisk {
 [StructLayout(LayoutKind.Sequential)]
 struct StandardInfo { public long Allocated,Length; public uint Links; public byte Deleted,Directory; }
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode,SetLastError=true)]
 static extern SafeFileHandle CreateFile(string file,uint access,uint share,IntPtr attributes,uint creation,uint flags,IntPtr template);
 [DllImport("kernel32.dll",SetLastError=true)]
 static extern bool GetFileInformationByHandleEx(SafeFileHandle file,int kind,out StandardInfo info,uint size);
 public static long[] Measure(string file) {
  using(var h=CreateFile(file,0,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero)) {
   StandardInfo info;
   if(h.IsInvalid || !GetFileInformationByHandleEx(h,1,out info,(uint)Marshal.SizeOf(typeof(StandardInfo))))
    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
   return new long[]{info.Length,info.Allocated,info.Links};
  }
 }
}
'@
function Measure-Tree([string]$Directory) {
    $sum=[ordered]@{files=0;logical=0L;allocated=0L;cacheAllocated=0L;multipleLinks=0;skipped=0;temporary=0}
    if(-not [IO.Directory]::Exists($Directory)){return $sum}
    $pending=[Collections.Generic.Stack[string]]::new()
    $pending.Push($Directory)
    while($pending.Count){
        try{$children=[IO.Directory]::GetFileSystemEntries($pending.Pop())}catch{$sum.skipped++;continue}
        foreach($child in $children){
            try{
                $attrs=[IO.File]::GetAttributes($child)
                if($attrs -band [IO.FileAttributes]::ReparsePoint){$sum.skipped++;continue}
                if($attrs -band [IO.FileAttributes]::Directory){$pending.Push($child);continue}
                $v=[MiloProfileDisk]::Measure($child)
                $sum.files++;$sum.logical+=$v[0];$sum.allocated+=$v[1]
                if($v[2] -gt 1){$sum.multipleLinks++}
                if($child -match '\\[^\\]*cache[^\\]*\\'){$sum.cacheAllocated+=$v[1]}
                if($child -match '\.(tmp|partial|crdownload)$'){$sum.temporary++}
            }catch{$sum.skipped++}
        }
    }
    return $sum
}
function Record-Disk([string]$Stage) {
    $extra=@(Get-ChildItem -LiteralPath $env:TEMP -File -Force -ErrorAction SilentlyContinue |
        Where-Object {$_.Name -match 'milo.*\.tmp$'} | ForEach-Object {$_.Name})
    $report.disk[$Stage]=[ordered]@{
        install=Measure-Tree $install
        roaming=Measure-Tree (Join-Path $env:APPDATA 'io.github.milo.editor')
        local=Measure-Tree (Join-Path $env:LOCALAPPDATA 'io.github.milo.editor')
        documents=Measure-Tree $files
        topLevelTemp=$extra
    }
}
