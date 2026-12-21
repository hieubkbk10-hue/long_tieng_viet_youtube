$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Exe = Join-Path $Root "target\release\rust_vpn_daemon.exe"

if (-not (Test-Path $Exe)) {
    Write-Host "Chua tim thay file release, dang build RustVPN..." -ForegroundColor Yellow
    & (Join-Path $Root "build.ps1")
}

Write-Host "Dang khoi dong RustVPN Native Daemon (127.0.0.1:17890 / Proxy :17891)..." -ForegroundColor Cyan
& $Exe
