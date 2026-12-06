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

if not defined HOST set HOST=127.0.0.1
if not defined PORT set PORT=3000

echo.
echo   starting Financial Coach at http://%HOST%:%PORT%
echo.

rem Open the browser once the server accepts connections, not before: a
rem failed start leaves no empty page behind. Gives up after 3 minutes.
start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 180;$i++){try{(New-Object Net.Sockets.TcpClient('%HOST%',%PORT%)).Close();Start-Process 'http://%HOST%:%PORT%';exit}catch{Start-Sleep 1}}"

if exist ".next\BUILD_ID" (
  call pnpm start
) else (
  call pnpm dev
)
