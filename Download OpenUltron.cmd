@echo off
setlocal

set "URL=https://github.com/codeWithNitish01/OpenUltron/archive/refs/heads/main.zip"
set "DEST=%USERPROFILE%\Downloads"
set "ZIP=%DEST%\OpenUltron-main.zip"

where curl.exe >nul 2>&1
if errorlevel 1 (
    echo Hata: curl.exe bulunamadi.
    pause
    exit /b 1
)

where tar.exe >nul 2>&1
if errorlevel 1 (
    echo Hata: tar.exe bulunamadi.
    pause
    exit /b 1
)

if not exist "%DEST%" mkdir "%DEST%"

echo OpenUltron indiriliyor...
curl.exe --fail --location --output "%ZIP%" "%URL%"
if errorlevel 1 (
    echo Indirme basarisiz.
    pause
    exit /b 1
)

echo ZIP dosyasi cikariliyor...
tar.exe -xf "%ZIP%" -C "%DEST%"
if errorlevel 1 (
    echo ZIP dosyasi cikarilamadi.
    pause
    exit /b 1
)

echo Tamamlandi: "%DEST%\OpenUltron-main"
pause
