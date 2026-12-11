@echo off
REM Reinicia o servico do NTV Playout com um clique (o atalho "Reiniciar Playout" da area de trabalho): se eleva
REM sozinho (pede administrador) e chama o reiniciar.ps1 desta pasta. Com uma grade em andamento, o reiniciar.ps1
REM pergunta antes de reiniciar.
REM O argumento "elevado" so vem da copia ja elevada: se o "net session" falhar mesmo nela, nao pede de novo.
if not "%~1"=="elevado" (
  net session >nul 2>&1
  if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevado' -Verb RunAs"
    exit /b
  )
)
echo Reiniciando o servico do NTV Playout...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0reiniciar.ps1"
if errorlevel 1 (
  echo.
  echo O reinicio nao terminou bem: veja a mensagem acima. Os logs do servico ficam em C:\ProgramData\NTV-Playout\logs
)
echo.
pause
