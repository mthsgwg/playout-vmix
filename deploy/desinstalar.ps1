#Requires -RunAsAdministrator
<#
  Desinstala o NTV Playout desta máquina, como o uninstall.ps1 do NTV-GC:

    powershell -ExecutionPolicy Bypass -File desinstalar.ps1

  Tira:
    - o serviço NTV-Playout (para e remove, pelo deploy\bin\nssm.exe);
    - as tarefas PlayoutReabrirVmix e PlayoutAbrirVmix;
    - os atalhos Playout, Atualizar Playout e Reiniciar Playout da área de trabalho pública;
    - a regra do firewall 'NTV-Playout 3200';
  e devolve às pastas de origem os atalhos do vMix que o setup.ps1 tinha movido para atalhos-antigos (o vMix volta a
  abrir no logon como antes da instalação).

  Mantém, e escreve no fim como desfazer:
    - C:\ProgramData\NTV-Playout (a configuração, o banco, os logs): nada lá dentro é apagado. O usuário do vMix escreve
      em logs\tarefa e em snapshots e pode ter posto ali um link (junção), que um Remove-Item -Recurse do 5.1 seguiria;
    - os ajustes de energia, do Windows Update e da janela de erro;
    - as permissões trancadas da pasta do código e da pasta de dados.

  Não confere a grade: o serviço para na hora, mesmo no meio de uma (o vMix fica como está). Pode rodar de novo: o que
  já saiu é pulado.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"

$TotalDePassos = 6
$Nssm = Join-Path $PSScriptRoot 'bin\nssm.exe'
$PastaAtalhosAntigos = Join-Path $PastaDeDados 'atalhos-antigos'
$OrigemDosAtalhos = Join-Path $PastaAtalhosAntigos 'origem.txt'
$Utf8SemBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
# Os três atalhos que o criar-atalhos.ps1 põe na área de trabalho pública.
$AtalhosDoPlayout = @('Playout.url', 'Atualizar Playout.lnk', 'Reiniciar Playout.lnk')

$script:Falhas = 0
# As linhas ATENÇÃO (o Escrever-Linha do comum.ps1 conta): um atalho que não voltou não é falha, mas não termina verde.
$script:LinhasDeAtencao = 0

# Uma parte da desinstalação. Se ela quebra, vira ATENÇÃO e a desinstalação segue com as outras.
function Desfazer($assunto, [scriptblock]$bloco) {
  try {
    & $bloco
  } catch {
    $script:Falhas++
    Escrever-Linha $false ('{0}: não deu ({1})' -f $assunto, $_.Exception.Message)
  }
}

# Um comando para copiar, numa linha só.
function Escrever-Comando($comando) {
  Write-Host ('        {0}' -f $comando)
}

# --- 1. Serviço --------------------------------------------------------------------------------------------------------

Escrever-Passo 1 ('Serviço {0}: parar e remover' -f $NomeDoServico)
Desfazer 'o serviço' {
  $servico = Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue
  if ($null -eq $servico) {
    Escrever-Resultado ('o serviço {0} não está instalado' -f $NomeDoServico)
    return
  }
  if (Test-Path -LiteralPath $Nssm -PathType Leaf) {
    # O "nssm stop" num serviço já parado sai com erro.
    if ([string]$servico.Status -ne 'Stopped') {
      Invocar-Conferido 'nssm stop' { & $Nssm stop $NomeDoServico | Out-Null }
      Escrever-Resultado 'serviço parado'
    }
    Invocar-Conferido 'nssm remove' { & $Nssm remove $NomeDoServico confirm | Out-Null }
  } else {
    # Sem o nssm.exe (a pasta deploy\bin foi apagada), o Windows para e remove do mesmo jeito.
    Escrever-Resultado ('{0} não existe: paro e removo o serviço pelo Windows (Stop-Service e sc.exe delete)' -f $Nssm)
    if ([string]$servico.Status -ne 'Stopped') {
      Stop-Service -Name $NomeDoServico -Force
      Escrever-Resultado 'serviço parado'
    }
    Invocar-Conferido 'sc.exe delete' { & sc.exe delete $NomeDoServico | Out-Null }
  }
  if (Servico-Sumiu 15) {
    Escrever-Linha $true ('serviço {0} parado e removido' -f $NomeDoServico)
  } else {
    Escrever-Linha $false ('o serviço {0} ficou marcado para remoção: ele some quando a janela Serviços (services.msc) e o Gerenciador de Tarefas fecharem' -f $NomeDoServico)
  }
}

# --- 2. Tarefas --------------------------------------------------------------------------------------------------------

Escrever-Passo 2 ('Tarefas {0} e {1}' -f $TarefaReabrir, $TarefaAbrir)
foreach ($nomeDaTarefa in @($TarefaReabrir, $TarefaAbrir)) {
  Desfazer ('a tarefa {0}' -f $nomeDaTarefa) {
    $tarefa = Get-ScheduledTask -TaskPath '\' -TaskName $nomeDaTarefa -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $tarefa) {
      Escrever-Resultado ('a tarefa {0} não existe' -f $nomeDaTarefa)
      return
    }
    Unregister-ScheduledTask -TaskPath '\' -TaskName $nomeDaTarefa -Confirm:$false
    Escrever-Linha $true ('tarefa {0} apagada' -f $nomeDaTarefa)
  }
}

# --- 3. Atalhos da área de trabalho ------------------------------------------------------------------------------------

Escrever-Passo 3 'Atalhos Playout, Atualizar Playout e Reiniciar Playout da área de trabalho pública'
Desfazer 'os atalhos da área de trabalho' {
  $areaDeTrabalho = [Environment]::GetFolderPath('CommonDesktopDirectory')
  foreach ($nomeDoAtalho in $AtalhosDoPlayout) {
    $caminho = Join-Path $areaDeTrabalho $nomeDoAtalho
    if (Test-Path -LiteralPath $caminho -PathType Leaf) {
      Remove-Item -LiteralPath $caminho -Force
      Escrever-Linha $true ('atalho apagado: {0}' -f $caminho)
    } else {
      Escrever-Resultado ('{0} não existe' -f $caminho)
    }
  }
}

# --- 4. Firewall -------------------------------------------------------------------------------------------------------

Escrever-Passo 4 ("Regra do firewall '{0}'" -f $RegraDoFirewall)
Desfazer 'a regra do firewall' {
  $regras = @(Get-NetFirewallRule -DisplayName $RegraDoFirewall -ErrorAction SilentlyContinue)
  if ($regras.Count -eq 0) {
    Escrever-Resultado ("a regra '{0}' não existe" -f $RegraDoFirewall)
    return
  }
  Remove-NetFirewallRule -DisplayName $RegraDoFirewall
  Escrever-Linha $true ("regra '{0}' apagada" -f $RegraDoFirewall)
}

# --- 5. Atalhos do vMix de volta ---------------------------------------------------------------------------------------

Escrever-Passo 5 ('Atalhos do vMix de volta às pastas de origem ({0})' -f $OrigemDosAtalhos)
Desfazer 'os atalhos do vMix' {
  if (-not (Test-Path -LiteralPath $OrigemDosAtalhos -PathType Leaf)) {
    Escrever-Resultado 'o setup não moveu nenhum atalho do vMix'
    return
  }
  # Uma linha "<arquivo>|<pasta de origem>" por atalho (o setup.ps1, passo 9). A que não volta fica no arquivo.
  $ficam = @()
  foreach ($linha in @([System.IO.File]::ReadAllLines($OrigemDosAtalhos, [System.Text.Encoding]::UTF8))) {
    if (-not $linha.Trim()) { continue }
    try {
      $partes = @($linha -split '\|', 2)
      $nome = $partes[0]
      $pasta = ''
      if ($partes.Count -eq 2) { $pasta = $partes[1] }
      if (-not $nome -or [System.IO.Path]::GetFileName($nome) -ne $nome -or -not $pasta -or -not [System.IO.Path]::IsPathRooted($pasta)) {
        throw 'não é "<arquivo>|<pasta de origem>"'
      }
      $guardado = Join-Path $PastaAtalhosAntigos $nome
      # Path.Combine, e não Join-Path: o do 5.1 para numa unidade que não existe mais.
      $destino = [System.IO.Path]::Combine($pasta, $nome)
      if (-not (Test-Path -LiteralPath $guardado -PathType Leaf)) {
        Escrever-Resultado ('{0} não está mais em {1}: nada a devolver' -f $nome, $PastaAtalhosAntigos)
      } elseif (-not (Test-Path -LiteralPath $pasta -PathType Container)) {
        Escrever-Linha $false ('a pasta {0} não existe mais: {1} fica em {2}' -f $pasta, $nome, $PastaAtalhosAntigos)
        $ficam += $linha
      } elseif (Test-Path -LiteralPath $destino) {
        Escrever-Linha $false ('já há um {0} em {1}: o guardado fica em {2} (seriam dois lançadores do vMix)' -f $nome, $pasta, $PastaAtalhosAntigos)
        $ficam += $linha
      } else {
        Move-Item -LiteralPath $guardado -Destination $destino
        Escrever-Linha $true ('devolvi {0} para {1}' -f $nome, $pasta)
        # Na pasta de dados, só os administradores mexiam nele: o atalho volta a herdar as permissões da pasta dele.
        try {
          Invocar-Conferido ('icacls {0} /reset' -f $destino) { & icacls.exe $destino /reset | Out-Null }
        } catch {
          Escrever-Linha $false ('{0} ficou com as permissões da pasta de dados ({1}): icacls "{0}" /reset' -f $destino, $_.Exception.Message)
        }
      }
    } catch {
      $script:Falhas++
      Escrever-Linha $false ('a linha "{0}" de {1}: não deu ({2})' -f $linha, $OrigemDosAtalhos, $_.Exception.Message)
      $ficam += $linha
    }
  }
  # O arquivo fica só com o que não voltou; sem nada, ele sai (um setup depois o cria de novo).
  if ($ficam.Count -eq 0) {
    Remove-Item -LiteralPath $OrigemDosAtalhos -Force
  } else {
    [System.IO.File]::WriteAllText($OrigemDosAtalhos, (($ficam -join "`r`n") + "`r`n"), $Utf8SemBom)
  }
}

# --- 6. O que ficou ----------------------------------------------------------------------------------------------------

Escrever-Passo 6 'O que ficou, e como desfazer'
Escrever-Resultado ('ficou {0} inteira: a configuração (com os segredos), o banco (dados\playout.sqlite), os logs,' -f $PastaDeDados)
Escrever-Resultado 'os snapshots, o ffmpeg, as telas e a cópia dos scripts. Para apagá-la também, veja "Desinstalar" no deploy\README.md.'
# Antes de um icacls /T ou de apagar a pasta, nenhum link dentro dela (não é falha da desinstalação: só um aviso).
if (Test-Path -LiteralPath $PastaDeDados) {
  try {
    $links = @()
    if (((Get-Item -LiteralPath $PastaDeDados -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
      $links += $PastaDeDados
    } else {
      $links += @(Links-Em $PastaDeDados)
    }
    if ($links.Count -gt 0) {
      Escrever-Linha $false ('há link (junção ou link simbólico) em {0}, e ninguém cria um ali: {1}' -f $PastaDeDados, ($links -join ', '))
      Escrever-Resultado 'antes de qualquer icacls /T ou rmdir /s nessa pasta, apague cada link com rmdir "<link>" (sem o /s: apaga só o link)'
    }
  } catch {
    Escrever-Linha $false ('não deu para ver se há link (junção) em {0} ({1}): confira antes de um icacls /T ou rmdir /s nela' -f $PastaDeDados, $_.Exception.Message)
  }
}
Escrever-Resultado ('ficou o código, em {0} (com o NSSM em deploy\bin)' -f $Raiz)
Write-Host ''
Escrever-Resultado 'Os ajustes do Windows ficaram. Para desfazê-los, num PowerShell como administrador:'
Escrever-Resultado '- energia (o setup pôs 0, nunca, nos três; troque <minutos> pelos que a máquina tinha):'
Escrever-Comando 'powercfg /change standby-timeout-ac <minutos>'
Escrever-Comando 'powercfg /change hibernate-timeout-ac <minutos>'
Escrever-Comando 'powercfg /change monitor-timeout-ac <minutos>'
Escrever-Resultado '- Windows Update (se a política já vinha do domínio, deixe-a):'
Escrever-Comando 'reg delete "HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU" /v NoAutoRebootWithLoggedOnUsers /f'
Escrever-Resultado '- a janela "parou de funcionar" do Windows:'
Escrever-Comando 'reg delete "HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting" /v DontShowUI /f'
Escrever-Resultado '- as permissões: a pasta do código e a de dados continuam trancadas (só SYSTEM e Administradores escrevem).'
Escrever-Resultado '  Para voltarem a herdar as da pasta de cima:'
Escrever-Comando ('icacls "{0}" /reset /T' -f $Raiz)
Escrever-Comando ('icacls "{0}" /reset' -f $PastaDeDados)
Escrever-Resultado '  Na pasta de dados, sem o /T: o usuário do vMix escreve em logs\tarefa e em snapshots e pode ter posto ali um link,'
Escrever-Resultado '  que o /T seguiria. As pastas de dentro voltam a herdar dela; a configuração (com os segredos) e o'
Escrever-Resultado '  snapshots\.nao-apagar ficam com as permissões deles.'
Escrever-Resultado '- o login automático foi ligado à mão (Autologon): para desligar, abra o Autologon64.exe e clique em Disable.'

Write-Host ''
if ($script:Falhas -gt 0) {
  Write-Host ('Faltou desfazer {0} coisa(s): veja as linhas ATENÇÃO acima e rode o desinstalar.ps1 de novo.' -f $script:Falhas) -ForegroundColor Yellow
  exit 1
}
if ($script:LinhasDeAtencao -gt 0) {
  # Um atalho do vMix que não voltou, um link na pasta de dados: desinstalado, com o que fazer à mão acima.
  Write-Host 'Desinstalado, com atenção (veja acima).' -ForegroundColor Yellow
  exit 0
}
Write-Host 'Desinstalado.' -ForegroundColor Green
exit 0
