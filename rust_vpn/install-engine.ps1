$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Exe = Join-Path $Root "target\release\rust_vpn_daemon.exe"

if (-not (Test-Path $Exe)) {
    Write-Host "Chua co ban release, dang build RustVPN..." -ForegroundColor Yellow
    & (Join-Path $Root "build.ps1")
}

# 1. Silent VBS launcher (zero black console window)
$AppDir = Join-Path $env:LOCALAPPDATA "RustVPN"
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
$VbsPath = Join-Path $AppDir "launch_silent.vbs"
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run Chr(34) & "$Exe" & Chr(34), 0, False
"@
Set-Content -Path $VbsPath -Value $VbsContent -Encoding ASCII

# 2. Register Current-User Scheduled Task (no Admin needed, completely detached from terminals, auto-runs at logon)
$TaskName = "RustVPNDaemon"
$Action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$VbsPath`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null

# Remove legacy HKCU Run entry if present to avoid duplicate launches
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "RustVPNDaemon" -ErrorAction SilentlyContinue

# 3. Start via Task Scheduler right now (detached from current shell)
if (-not (Get-Process -Name "rust_vpn_daemon" -ErrorAction SilentlyContinue)) {
    Start-ScheduledTask -TaskName $TaskName
    Start-Sleep -Milliseconds 1200
}

$health = Invoke-RestMethod -Uri "http://127.0.0.1:17890/health" -Method Get -TimeoutSec 3
$proc = Get-Process -Name "rust_vpn_daemon" | Select-Object -First 1
$ram = [math]::Round($proc.WorkingSet64 / 1MB, 2)
Write-Host "RustVPN Engine DA CHAY NGAM DOC LAP! PID=$($proc.Id) | RAM=$ram MB | Proxy=127.0.0.1:$($health.data.proxy_port)" -ForegroundColor Green
