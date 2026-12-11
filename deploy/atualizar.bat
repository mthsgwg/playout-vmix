@echo off
REM Atualiza o NTV Playout com um clique (o atalho "Atualizar Playout" da area de trabalho), como o update.bat do
REM NTV-GC: se eleva sozinho (pede administrador) e chama o atualizar.ps1 desta pasta.
REM Com uma grade em andamento, o atualizar.ps1 nao segue; para forcar, veja deploy\README.md (-Forcar).
REM O argumento "elevado" so vem da copia ja elevada: se o "net session" falhar mesmo nela, nao pede de novo.
if not "%~1"=="elevado" (
  net session >nul 2>&1
  if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevado' -Verb RunAs"
    exit /b
  )
)
echo Atualizando o NTV Playout. Isso pode levar alguns minutos...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0atualizar.ps1"
if errorlevel 1 (
  echo.
  echo A atualizacao nao terminou: veja a mensagem acima. Os logs do servico ficam em C:\ProgramData\NTV-Playout\logs
)
echo.
pause
