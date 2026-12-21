$ErrorActionPreference = "SilentlyContinue"
Unregister-ScheduledTask -TaskName "RustVPNDaemon" -Confirm:$false
Stop-Process -Name "rust_vpn_daemon" -Force
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "RustVPNDaemon"
Write-Host "Da tat RustVPN Engine va go khoi dong cung Windows." -ForegroundColor Yellow
