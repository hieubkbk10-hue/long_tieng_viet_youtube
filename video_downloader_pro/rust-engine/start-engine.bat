@echo off
title StreamVault Rust Turbo Engine
cd /d "%~dp0"
if exist "target\release\streamvault-engine.exe" (
  "target\release\streamvault-engine.exe"
) else (
  echo Chua build ban release, dang bien dich bang Cargo...
  cargo build --release
  if errorlevel 1 (
    echo Loi bien dich Rust Engine!
    pause
    exit /b 1
  )
  "target\release\streamvault-engine.exe"
)
pause
