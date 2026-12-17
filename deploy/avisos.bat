@echo off
REM Poe a central de avisos (o NTV Avisos) e o proxy da emissora no ambiente do servico do NTV Playout: se eleva
REM sozinho (pede administrador) e chama o avisos.ps1 desta pasta, que pergunta o endereco, a chave, o ambiente e o
REM proxy, grava e reinicia o servico. Com uma grade em andamento, o avisos.ps1 pergunta antes de reiniciar.
REM Para tirar a central do servico: powershell -ExecutionPolicy Bypass -File avisos.ps1 -Desligar
REM O argumento "elevado" so vem da copia ja elevada: se o "net session" falhar mesmo nela, nao pede de novo.
if not "%~1"=="elevado" (
  net session >nul 2>&1
  if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevado' -Verb RunAs"
    exit /b
  )
)
echo Central de avisos do NTV Playout
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0avisos.ps1"
if errorlevel 1 (
  echo.
  echo O avisos.bat nao terminou bem: veja a mensagem acima. Os logs do servico ficam em C:\ProgramData\NTV-Playout\logs
)
echo.
pause
