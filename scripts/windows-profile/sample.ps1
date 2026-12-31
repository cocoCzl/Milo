# External x64 Windows PowerShell 5.1 collector. English Process counters on
# hosted Windows. No handles to WebView memory, debugger or product instrumentation.
param([string]$Directory,[int]$Driver,[string]$Executable)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function ClockMs { [math]::Round([Diagnostics.Stopwatch]::GetTimestamp()*1000.0/[Diagnostics.Stopwatch]::Frequency,2) }
function Counter([string]$Metric,[string]$Instance) {
    return [long]$snapshot[$Metric][$Instance].RawValue
}
$category=[Diagnostics.PerformanceCounterCategory]::new('Process')
$known=@{}
$seen=@{}
$previous=@{}
$profileRoot=Join-Path $env:LOCALAPPDATA 'io.github.milo.editor'
$utf8=[Text.UTF8Encoding]::new($false)
$stream=[IO.StreamWriter]::new("$Directory/samples.jsonl",$false,$utf8)
$stream.AutoFlush=$true
try {
    $due=ClockMs
    $end=$due+3600000
    while(-not [IO.File]::Exists("$Directory/stop")) {
        if((ClockMs) -gt $end){throw 'Sampler time budget exceeded'}
        if(-not (Get-Process -Id $Driver -ErrorAction SilentlyContinue)){throw 'Controller lost'}
        $at=ClockMs
        $snapshot=$category.ReadCategory()
        $stamp=ClockMs
        $owner=if([IO.File]::Exists("$Directory/owner")){[int][IO.File]::ReadAllText("$Directory/owner")}else{0}
        $current=@{}
        foreach($inst in ($snapshot['ID Process'].Keys -match '^(milo|msedgewebview2|powershell|pwsh)(#\d+)?$')){
            $id=Counter 'ID Process' $inst
            $birth=Counter 'Elapsed Time' $inst
            $key="$id/$birth"
            $current["$id"]=@{instance=$inst;id=$id;birth=$birth;key=$key;parent=(Counter 'Creating Process ID' $inst)}
        }
        if(-not $current.ContainsKey("$PID") -or -not $current.ContainsKey("$Driver")){throw 'Missing controller or sampler counters'}
        if($current.ContainsKey("$owner") -and $current["$owner"].instance -match '^milo(#|$)'){
            $main=$current["$owner"]
            if(-not $known.ContainsKey($main.key)){
                $proc=Get-Process -Id $owner -ErrorAction SilentlyContinue
                if($proc){
                    if($proc.Path -ne $Executable){throw 'Unexpected owner image'}
                    $known[$main.key]='main'
                }
            }
        }
        # Discover roles once per PID + raw creation time. Never publish command lines.
        foreach($row in $current.Values){
            if($row.instance -notmatch '^msedgewebview2' -or $seen.ContainsKey($row.key)){continue}
            $info=Get-CimInstance Win32_Process -Filter "ProcessId=$($row.id) AND Name='msedgewebview2.exe'"
            if(-not $info){continue}
            $cmd=[string]$info.CommandLine
            $role='browser'
            if(-not $cmd){$role='unknown'}
            elseif($cmd -match '--type=([^\s"]+)'){$role=$Matches[1]}
            if($cmd -match '--utility-sub-type=network\.mojom\.NetworkService'){$role='network'}
            $ownProfile=$false
            if($cmd -match '--user-data-dir=(?:"([^"]+)"|([^\s"]+))'){
                $folder=$Matches[1]
                if(-not $folder){$folder=$Matches[2]}
                $ownProfile=$folder -eq $profileRoot -or $folder.StartsWith($profileRoot+'\',[StringComparison]::OrdinalIgnoreCase)
            }
            $seen[$row.key]=@{role=$role;ownProfile=$ownProfile;exe=$info.ExecutablePath}
        }
        # Recursively follow the actual parent graph. Retain prior identities on
        # exit, but never attach a child to a recycled or younger parent PID.
        do {
            $added=$false
            foreach($row in $current.Values){
                if($row.instance -notmatch '^msedgewebview2' -or $known.ContainsKey($row.key)){continue}
                $parent=$current["$($row.parent)"]
                if(-not $parent){$parent=$previous["$($row.parent)"]}
                $viaParent=$parent -and $parent.birth -le $row.birth -and $known.ContainsKey($parent.key)
                $meta=$seen[$row.key]
                $viaProfile=$meta -and $meta.ownProfile -and $owner -ne 0
                if(-not $viaParent -and -not $viaProfile){continue}
                $role=if($meta){$meta.role}else{'unknown'}
                $known[$row.key]=$role
                $added=$true
                $version=if($meta -and $meta.exe){[Diagnostics.FileVersionInfo]::GetVersionInfo($meta.exe).ProductVersion}else{''}
                [ordered]@{ms=$stamp;key=$row.key;ppid=$row.parent;role=$role;parentChain=[bool]$viaParent;profile=[bool]$viaProfile;version=$version} |
                    ConvertTo-Json -Compress | Add-Content "$Directory/roles.jsonl" -Encoding utf8
            }
        } while($added)
        $previous=$current
        $rows=@()
        $other=0
        foreach($row in $current.Values){
            $inst=$row.instance
            if($row.id -eq $PID){$role='sampler'}
            elseif($row.id -eq $Driver){$role='driver'}
            elseif($known.ContainsKey($row.key)){$role=$known[$row.key]}
            else{if($inst -match '^msedgewebview2'){$other++};continue}
            $rows+=,[object[]]@($row.key,$role,(Counter 'Private Bytes' $inst),(Counter 'Working Set - Private' $inst),
                (Counter 'Working Set' $inst),(Counter '% Processor Time' $inst),(Counter 'Thread Count' $inst),(Counter 'Handle Count' $inst))
        }
        $record=[ordered]@{ms=$stamp;total=(Counter '% Processor Time' '_Total');idle=(Counter '% Processor Time' 'Idle')
            foreignWV=$other;rows=$rows;readMs=[math]::Round((ClockMs)-$at,2)}
        $stream.WriteLine(($record | ConvertTo-Json -Depth 5 -Compress))
        if(-not [IO.File]::Exists("$Directory/ready")){[IO.File]::WriteAllText("$Directory/ready","$PID")}
        $due+=1000
        $delay=$due-(ClockMs)
        if($delay -gt 0){Start-Sleep -Milliseconds ([int]$delay)}else{$due=ClockMs}
    }
} finally { $stream.Dispose() }
