@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "EXT=%~dp0extension"
if not exist "%EXT%\manifest.json" (
  echo [받냥이] 확장 폴더를 못 찾았어요: %EXT%
  pause
  exit /b 1
)

rem ── 직접 로드(개발자 모드) 도우미: 확장 폴더 주소 복사 + 확장 관리 화면 열기 ──
powershell -NoProfile -Command "Set-Clipboard -Value $env:EXT" >nul 2>&1

set "BROWSER="
for %%K in ("HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe") do (
  if not defined BROWSER reg query %%K >nul 2>&1 && set "BROWSER=chrome"
)
if not defined BROWSER (
  for %%K in ("HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe") do (
    if not defined BROWSER reg query %%K >nul 2>&1 && set "BROWSER=msedge"
  )
)
if "%BROWSER%"=="chrome" start "" chrome "chrome://extensions/"
if "%BROWSER%"=="msedge" start "" msedge "edge://extensions/"

echo.
echo ================== 받냥이 확장 설치 (약 1분) ==================
if defined BROWSER (
  echo  브라우저의 확장 관리 화면을 열었어요. 아래 3단계면 끝나요.
) else (
  echo  크롬 주소창에 chrome://extensions 를 입력해 확장 관리 화면을 여세요.
)
echo.
echo   1. 오른쪽 위 [개발자 모드] 스위치를 켜요.
echo   2. 왼쪽 위 [압축해제된 확장 프로그램 로드]를 눌러요.
echo   3. 폴더 고르는 창 맨 위 주소칸을 클릭 → Ctrl+V → Enter → [폴더 선택]
echo      (확장 폴더 주소는 이미 복사해 뒀어요)
echo      %EXT%
echo.
echo   설치되면 "연결 설정" 화면이 저절로 떠요.
echo   받냥이를 켜 둔 채 [연결하기] → 받냥이 창에서 [예]를 누르면 끝이에요.
echo.
echo   ※ 이 받냥이 폴더를 옮기거나 지우면 확장도 같이 사라져요.
echo ===============================================================
echo.
pause
exit /b 0
