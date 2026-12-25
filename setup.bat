@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

set "START_SERVER=1"
if /I "%~1"=="--no-start" set "START_SERVER=0"
if /I "%~1"=="--help" goto :usage
if /I "%~1"=="-h" goto :usage

echo ==^> Checking uv...
set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
where uv >nul 2>&1
if errorlevel 1 (
    echo uv not found - installing via official Astral installer...
    powershell -ExecutionPolicy Bypass -NoProfile -Command "irm https://astral.sh/uv/install.ps1 | iex"
    if errorlevel 1 (
        echo Error: Failed to install uv. Please install manually from https://docs.astral.sh/uv/
        pause
        exit /b 1
    )
    set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
)
uv --version

echo ==^> Checking Node.js / npm...
set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%PATH%"
where npm >nul 2>&1
if errorlevel 1 (
    where winget >nul 2>&1
    if not errorlevel 1 (
        echo Node.js not found - installing Node.js LTS automatically via winget...
        winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
        set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%PATH%"
    )
)
where npm >nul 2>&1
if errorlevel 1 (
    echo.
    echo Error: Could not install Node.js automatically.
    echo Please install the LTS version from https://nodejs.org/ and then double-click setup.bat again.
    echo.
    pause
    exit /b 1
)
node --version

echo ==^> Installing Python dependencies ^(uv sync^)...
uv sync
if errorlevel 1 (
    echo Error: uv sync failed.
    pause
    exit /b 1
)

echo ==^> Installing frontend dependencies...
if exist "frontend\package-lock.json" (
    call npm --prefix frontend ci
) else (
    call npm --prefix frontend install
)
if errorlevel 1 (
    echo Error: npm install failed.
    pause
    exit /b 1
)

echo ==^> Building frontend bundle ^(frontend\dist^)...
call npm --prefix frontend run build
if errorlevel 1 (
    echo Error: frontend build failed.
    pause
    exit /b 1
)

echo.
echo Setup complete!
if "%START_SERVER%"=="1" (
    echo ==^> Starting Christmas Jeopardy server...
    echo ^(If Windows Defender Firewall prompts you, check "Private networks" and click "Allow access".^)
    echo.
    uv run server.py
    if errorlevel 1 pause
) else (
    echo Run the game anytime with:
    echo   uv run server.py
)
exit /b 0

:usage
echo Usage: setup.bat [--no-start]
echo   Installs Python ^(via uv^) and frontend dependencies, builds frontend\dist,
echo   and starts the Christmas Jeopardy server ^(unless --no-start is passed^).
exit /b 0
