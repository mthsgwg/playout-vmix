#Requires -RunAsAdministrator
<#
  Põe na área de trabalho pública (a de todos os usuários desta máquina) os três atalhos do operador:

    Playout             (Playout.url)            abre as telas, http://localhost:3200, no navegador padrão
    Atualizar Playout   (Atualizar Playout.lnk)  roda deploy\atualizar.bat (traz a versão nova; pede administrador)
    Reiniciar Playout   (Reiniciar Playout.lnk)  roda deploy\reiniciar.bat (reinicia o serviço; pede administrador)

  Quem chama é o setup.ps1. Rodar de novo troca os três pelos mesmos. O desinstalar.ps1 apaga os três.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM.
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"

$AreaDeTrabalho = [Environment]::GetFolderPath('CommonDesktopDirectory')
$Shell = New-Object -ComObject WScript.Shell

# Um .url (atalho de internet) abre o endereço no navegador padrão.
$caminho = Join-Path $AreaDeTrabalho 'Playout.url'
$telas = $Shell.CreateShortcut($caminho)
$telas.TargetPath = 'http://localhost:{0}' -f $Porta
$telas.Save()
Write-Host ('    atalho Playout: {0} -> {1}' -f $caminho, $telas.TargetPath)

$caminho = Join-Path $AreaDeTrabalho 'Atualizar Playout.lnk'
$atualizar = $Shell.CreateShortcut($caminho)
$atualizar.TargetPath = Join-Path $PSScriptRoot 'atualizar.bat'
$atualizar.WorkingDirectory = $PSScriptRoot
$atualizar.Description = 'Atualiza o NTV Playout com a versão nova do GitHub (pede administrador)'
$atualizar.Save()
Write-Host ('    atalho Atualizar Playout: {0} -> {1}' -f $caminho, $atualizar.TargetPath)

$caminho = Join-Path $AreaDeTrabalho 'Reiniciar Playout.lnk'
$reiniciar = $Shell.CreateShortcut($caminho)
$reiniciar.TargetPath = Join-Path $PSScriptRoot 'reiniciar.bat'
$reiniciar.WorkingDirectory = $PSScriptRoot
$reiniciar.Description = 'Reinicia o serviço do NTV Playout (pede administrador)'
$reiniciar.Save()
Write-Host ('    atalho Reiniciar Playout: {0} -> {1}' -f $caminho, $reiniciar.TargetPath)
