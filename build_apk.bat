@echo off
set JAVA_HOME=D:\Android\zulu17.52.17-ca-jdk17.0.12-win_x64
set ANDROID_HOME=D:\Android\sdk
set ANDROID_SDK_ROOT=D:\Android\sdk
set PATH=%JAVA_HOME%\bin;%PATH%
cd /d "%~dp0"
call gradlew.bat assembleDebug --no-daemon
if errorlevel 1 (
  echo BUILD FAILED
  pause
  exit /b 1
)
copy /y "app\build\outputs\apk\debug\app-debug.apk" "KnowledgeMemory.apk" >nul
echo.
echo APK READY: %cd%\KnowledgeMemory.apk
pause