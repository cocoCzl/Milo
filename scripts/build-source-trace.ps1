# Ephemeral diagnostic package only. The ordinary NSIS jobs build from clean
# checkouts on different runners and do not call this script.
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and $env:GITHUB_ACTIONS -eq 'true' -and $env:GITHUB_JOB -eq 'source-comparison') 'Diagnostic job only'
$out=Join-Path $env:RUNNER_TEMP 'milo-nsis-package'
New-Item -ItemType Directory $out | Out-Null
npm run build
Assert-Check ($LASTEXITCODE -eq 0) 'Diagnostic frontend build failed'
Copy-Item scripts/observe-source-focus.mjs dist/source-observer.js
$html=Get-Content -Raw dist/index.html
Assert-Check ($html.Contains('</head>')) 'Unexpected entry page'
$html.Replace('</head>','<script src="/source-observer.js"></script></head>') | Set-Content dist/index.html -Encoding utf8NoBOM
$config=Get-Content -Raw src-tauri/tauri.windows.conf.json | ConvertFrom-Json -AsHashtable
$config['build']=@{beforeBuildCommand='node --version'}
$config | ConvertTo-Json -Depth 10 | Set-Content "$out/diagnostic.json" -Encoding utf8NoBOM
npm run tauri -- build --config "$out/diagnostic.json" --target x86_64-pc-windows-msvc --bundles nsis --ci --features diagnostics -- --locked
Assert-Check ($LASTEXITCODE -eq 0) 'Diagnostic native build failed'
$release='src-tauri/target/x86_64-pc-windows-msvc/release'
$bundles=@(Get-ChildItem "$release/bundle/nsis/*.exe")
Assert-Check ($bundles.Count -eq 1) 'Expected a single diagnostic installer'
Copy-Item $bundles[0].FullName $out
$extract=Join-Path $env:RUNNER_TEMP 'focus-payload'
& 7z.exe x -y "-o$extract" $bundles[0].FullName
Assert-Check ($LASTEXITCODE -eq 0) 'NSIS extraction failed'
$apps=@(Get-ChildItem $extract -Filter milo.exe -Recurse -Force)
Assert-Check ($apps.Count -eq 1) 'Missing unique application payload'
$fp=@(Get-ChildItem 'src-tauri/target' -Filter lib-milo_lib.json -Recurse -Force)
Assert-Check ($fp.Count -eq 1) 'Unexpected Cargo fingerprints'
$features=(Get-Content -Raw $fp[0].FullName | ConvertFrom-Json).features
Assert-Check ($features -match 'diagnostics') 'Missing diagnostics'
@{sourceSha=(git rev-parse HEAD).Trim();version=(Get-Content package.json -Raw | ConvertFrom-Json).version
 profile='diagnostic-release';productFeatures=$features
 application=@{sha256=(Get-FileHash $apps[0].FullName).Hash}
 installer=@{name=$bundles[0].Name;sha256=(Get-FileHash $bundles[0].FullName).Hash}
} | ConvertTo-Json -Depth 5 | Set-Content "$out/build-report.json"
