param([Parameter(Mandatory)][string] $Output)
. "$PSScriptRoot/windows-package-common.ps1"
Assert-Check ($IsWindows -and [Environment]::Is64BitProcess) 'Requires Windows x64 PowerShell'
Assert-Check (-not (Test-Path $Output)) 'Output must be a fresh evidence directory'
New-Item -ItemType Directory $Output | Out-Null
$Output = (Resolve-Path $Output).Path
$source = (git rev-parse HEAD).Trim()
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
node scripts/check-release-version.mjs "v$version"
Assert-Check ($LASTEXITCODE -eq 0) 'Version consistency failed'
$base = Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
$windows = Get-Content src-tauri/tauri.windows.conf.json -Raw | ConvertFrom-Json
Assert-Check ($base.identifier -eq 'io.github.milo.editor' -and $base.productName -eq 'Milo') 'Unexpected product identity'
Assert-Check ($windows.bundle.windows.nsis.installMode -eq 'currentUser') 'Test package must install per user'
Assert-Check ($windows.bundle.fileAssociations.Count -eq 0) 'Default association macro must be disabled on Windows'
$command = 'npm run tauri -- build --config src-tauri/tauri.windows.conf.json --target x86_64-pc-windows-msvc --bundles nsis --ci -- --locked --no-default-features'
Write-Host $command
npm run tauri -- build --config src-tauri/tauri.windows.conf.json --target x86_64-pc-windows-msvc --bundles nsis --ci -- --locked --no-default-features
Assert-Check ($LASTEXITCODE -eq 0) 'NSIS Release build failed'
$release = 'src-tauri/target/x86_64-pc-windows-msvc/release'
$installers = @(Get-ChildItem "$release/bundle/nsis/*.exe")
Assert-Check ($installers.Count -eq 1) 'Expected exactly one NSIS installer'
Copy-Item $installers[0].FullName $Output
Copy-Item LICENSE "$Output/LICENSE"
Copy-Item src-tauri/tauri.windows.conf.json, src-tauri/windows/nsis-hooks.nsh $Output
$nsi = "$release/nsis/x64/installer.nsi"
Copy-Item $nsi, "$release/nsis/x64/license_file" $Output
$script = Get-Content $nsi -Raw
Assert-Check ($script -match '!define ARCH "x64"') 'NSIS target is not x64'
Assert-Check ($script -match '!define BUNDLEID "io.github.milo.editor"') 'NSIS application identifier mismatch'
Assert-Check ($script -notmatch '!insertmacro APP_ASSOCIATE "') 'Installer would replace default extension association'
Assert-Check ($script -match 'MUI_PAGE_LICENSE') 'License page missing'
Assert-Check ((Get-Content "$release/nsis/x64/license_file" -Raw) -ceq (Get-Content LICENSE -Raw)) 'Packaged license differs from repository GPLv3 license'
# Cargo internals can be hidden on Windows or live in a separate build-dir.
# Discover the actual fresh product fingerprint; never infer enabled features.
$fingerprints = @(Get-ChildItem 'src-tauri/target' -Recurse -Force -Filter lib-milo_lib.json)
@($fingerprints | Select-Object FullName, Attributes) | ConvertTo-Json | Set-Content "$Output/cargo-fingerprint-paths.json" -Encoding utf8
Assert-Check ($fingerprints.Count -eq 1) 'Expected one ordinary library build fingerprint in fresh build job'
$features = Get-Content $fingerprints[0] -Raw | ConvertFrom-Json
Assert-Check ($features.features -notmatch 'instance-test|diagnostics|native-test') 'Test/diagnostic features entered the product'
Copy-Item $fingerprints[0] "$Output/cargo-product-fingerprint.json"
$app = Read-BinaryInfo "$release/milo.exe" "$Output/application.ico"
$installer = Read-BinaryInfo $installers[0].FullName "$Output/installer.ico"
Assert-Check ($app.pe.machine -eq '0x8664') 'Application is not AMD64'
Assert-Check ($app.productName -eq 'Milo' -and $app.productVersion -eq $version) 'Application metadata mismatch'
Assert-Check ($installer.productName -eq 'Milo' -and $installer.productVersion -eq $version) 'Installer metadata mismatch'
Assert-Check ($app.signature -eq 'NotSigned' -and $installer.signature -eq 'NotSigned') 'Unexpected signing state; investigate rather than mislabel'
$report = [ordered]@{
    sourceSha = $source; version = $version; command = $command
    target = 'x86_64-pc-windows-msvc'; profile = 'release'; productFeatures = $features.features
    tauriCli = (node -p "require('./package-lock.json').packages['node_modules/@tauri-apps/cli'].version")
    rust = (rustc -vV) -join "`n"; application = $app; installer = $installer
    identifier = $base.identifier; webview = $windows.bundle.windows.webviewInstallMode
    licenseSha256 = (Get-FileHash LICENSE -Algorithm SHA256).Hash.ToLowerInvariant()
    distribution = 'Unsigned test artifact in a public repository Actions run; not private, not a Release'
}
$report | ConvertTo-Json -Depth 12 | Set-Content "$Output/build-report.json" -Encoding utf8
"$($installer.sha256)  $($installer.name)" | Set-Content "$Output/$($installer.name).sha256" -Encoding ascii
git diff --exit-code -- package-lock.json src-tauri/Cargo.lock
Assert-Check ($LASTEXITCODE -eq 0) 'Build changed dependency locks'
Write-Host ($report | ConvertTo-Json -Depth 12)
