$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host "[1/3] Building Rust WASM core (wasm32-unknown-unknown)..." -ForegroundColor Cyan
cargo build --release -p rust_vpn_wasm --target wasm32-unknown-unknown
if ($LASTEXITCODE -ne 0) { throw "WASM build failed" }

$WasmDir = Join-Path $Root "extension\wasm"
New-Item -ItemType Directory -Force -Path $WasmDir | Out-Null
Copy-Item -Force `
    (Join-Path $Root "target\wasm32-unknown-unknown\release\rust_vpn_wasm.wasm") `
    (Join-Path $WasmDir "rust_vpn_wasm.wasm")

$WasmSizeKB = [math]::Round((Get-Item (Join-Path $WasmDir "rust_vpn_wasm.wasm")).Length / 1KB, 1)
Write-Host "    -> extension\wasm\rust_vpn_wasm.wasm ($WasmSizeKB KB)" -ForegroundColor Green

Write-Host "[2/3] Building Rust Native Daemon (release, size & RAM optimized)..." -ForegroundColor Cyan
cargo build --release -p rust_vpn_daemon
if ($LASTEXITCODE -ne 0) { throw "Daemon build failed" }

$DaemonExe = Join-Path $Root "target\release\rust_vpn_daemon.exe"
$DaemonSizeMB = [math]::Round((Get-Item $DaemonExe).Length / 1MB, 2)
Write-Host "    -> target\release\rust_vpn_daemon.exe ($DaemonSizeMB MB)" -ForegroundColor Green

Write-Host "[3/3] Done! Load 'extension' folder in chrome://extensions (Developer Mode)." -ForegroundColor Yellow
