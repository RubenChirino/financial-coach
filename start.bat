@echo off
setlocal enableextensions
cd /d "%~dp0"

if not exist ".env.local" (
  echo.
  echo   .env.local is missing. Copy .env.example to .env.local and fill it in.
  echo     copy .env.example .env.local
  echo.
  exit /b 1
)

where pnpm >nul 2>&1
if errorlevel 1 (
  echo.
  echo   pnpm is not installed. Install Node 24+ from nodejs.org then run:
  echo     corepack enable ^&^& corepack prepare pnpm@12.26.0 --activate
  echo.
  exit /b 1
)

if not defined HOST set HOST=127.0.0.1
if not defined PORT set PORT=3000

rem Refuse before touching anything if something already listens there: most
rem likely another launch from this checkout, and the install below would
rem swap node_modules underneath it.
powershell -NoProfile -Command "try{(New-Object Net.Sockets.TcpClient('%HOST%',%PORT%)).Close();exit 1}catch{exit 0}"
if errorlevel 1 (
  echo.
  echo   Something is already running at http://%HOST%:%PORT%.
  echo   If it's Financial Coach, use that window. Otherwise stop it, or start on
  echo   another port, for example:
  echo     set PORT=3018
  echo     start.bat
  echo.
  exit /b 1
)

rem Sync dependencies with the lockfile on every start, not only the first
rem one: after a pull that changes them, pnpm start / pnpm dev would stop with
rem ERR_PNPM_VERIFY_DEPS_BEFORE_RUN. When nothing changed this is a no-op.
echo.
echo   checking dependencies...
call pnpm install --frozen-lockfile --prefer-offline
if errorlevel 1 (
  echo.
  echo   Couldn't install dependencies. Fix the error above, then run:
  echo     pnpm install --frozen-lockfile
  echo.
  exit /b 1
)

if not exist "data\financial-coach.db" (
  echo.
  echo   running database migrations...
  call pnpm db:migrate || exit /b 1
)

echo.
echo   starting Financial Coach at http://%HOST%:%PORT%
echo.

rem Open the browser once this app answers, not before: a failed start
rem leaves no empty page behind. Its /api/health names it, so another
rem program on the port never gets the tab. The waiter only lives while this
rem launch's server does: it stops once the marker file below is gone,
rem checked again after each answer, before the browser opens.
rem Gives up after 10 minutes (a rebuild comes first sometimes).
set "LAUNCH_MARK=%TEMP%\financial-coach-launch-%RANDOM%%RANDOM%.tmp"
type nul > "%LAUNCH_MARK%"
start "" /b powershell -NoProfile -Command "$m=$env:LAUNCH_MARK;for($i=0;$i -lt 600 -and (Test-Path -LiteralPath $m);$i++){try{$r=Invoke-RestMethod -UseBasicParsing -TimeoutSec 120 'http://%HOST%:%PORT%/api/health';if($r.app -eq 'financial-coach' -and (Test-Path -LiteralPath $m)){Start-Process 'http://%HOST%:%PORT%';exit}}catch{};Start-Sleep 1}"

rem Prefer a production start if already built; otherwise dev. A build older
rem than any of its inputs (a pull changed the code or the dependencies)
rem would serve stale code: rebuild first.
set "FC_REBUILD="
if exist ".next\BUILD_ID" (
  powershell -NoProfile -Command "$b=(Get-Item -LiteralPath '.next\BUILD_ID').LastWriteTime;$n=Get-ChildItem -LiteralPath 'src','public','package.json','pnpm-lock.yaml','next.config.ts','postcss.config.mjs','tsconfig.json' -Recurse -File -ErrorAction SilentlyContinue | Where-Object {$_.LastWriteTime -gt $b} | Select-Object -First 1;if($n){exit 1}"
  if errorlevel 1 set "FC_REBUILD=1"
)
if defined FC_REBUILD (
  echo   the code or dependencies changed since the last build; rebuilding...
  echo.
  call pnpm start:prod
) else if exist ".next\BUILD_ID" (
  call pnpm start
) else (
  call pnpm dev
)
set "FC_EXIT=%ERRORLEVEL%"
del "%LAUNCH_MARK%" >nul 2>&1
exit /b %FC_EXIT%
