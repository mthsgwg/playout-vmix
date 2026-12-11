@echo off
REM Atualiza o NTV Playout com um clique (o atalho "Atualizar Playout" da area de trabalho), como o update.bat do
REM NTV-GC: se eleva sozinho (pede administrador) e chama o atualizar.ps1 desta pasta.
REM Com uma grade em andamento, o atualizar.ps1 nao segue; para forcar, veja deploy\README.md (-Forcar).
REM O argumento "elevado" so vem da copia ja elevada: se o "net session" falhar mesmo nela, nao pede de novo.
REM
REM O que roda do atualizar.ps1 em diante fica num bloco so, entre parenteses, que termina em "exit /b": o cmd le o
REM bloco inteiro antes de rodar e nao volta a ler este arquivo, que o git checkout do atualizar.ps1 pode ter
REM reescrito (o cmd seguiria lendo o arquivo novo do ponto em que parou no velho). O "if errorlevel 1" dentro do
REM bloco vale na hora em que roda. A copia sem elevar sai de dentro do bloco dela, logo depois de pedir a elevada.
if not "%~1"=="elevado" (
  net session >nul 2>&1
  if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevado' -Verb RunAs"
    exit /b
  )
)
(
  echo Atualizando o NTV Playout. Isso pode levar alguns minutos...
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0atualizar.ps1"
  if errorlevel 1 (
    echo.
    echo A atualizacao nao terminou: veja a mensagem acima. Os logs do servico ficam em C:\ProgramData\NTV-Playout\logs
  )
  echo.
  pause
  exit /b
)
