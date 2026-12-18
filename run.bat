@echo off
setlocal
cd /d D:\GitRepo\GameAtlas

rem If the server is already running, just open the browser.
curl -s -o nul --max-time 2 http://127.0.0.1:8000/ && goto open

rem cmd /k keeps the server window open even if python fails,
rem so the error message stays visible instead of flashing away.
start "Game Atlas server - close this window to stop" /min cmd /k "python -m http.server 8000 --bind 127.0.0.1"

rem Wait until the server answers (up to ~15 seconds).
set /a tries=0
:wait
curl -s -o nul --max-time 2 http://127.0.0.1:8000/ && goto open
set /a tries+=1
if %tries% geq 15 goto fail
timeout /t 1 /nobreak >nul
goto wait

:fail
echo.
echo Server failed to start. Open the minimized "Game Atlas server" window
echo and read the error message there.
echo.
pause
exit /b 1

:open
start "" "http://127.0.0.1:8000/"
endlocal
