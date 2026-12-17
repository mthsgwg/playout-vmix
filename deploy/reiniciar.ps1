#Requires -RunAsAdministrator
<#
  Reinicia o serviço do NTV Playout, sem mexer no código nem na instalação. Normalmente quem chama é o reiniciar.bat (o
  atalho Reiniciar Playout da área de trabalho), que se eleva sozinho.

    powershell -ExecutionPolicy Bypass -File reiniciar.ps1 [-Forcar]

  -Forcar   reinicia sem perguntar, mesmo com uma grade em andamento

  Passos:
    1. confere o serviço instalado e a grade (GET /api/no-ar); com uma em andamento (preparo ou no ar), pergunta antes
       de seguir, a não ser com -Forcar; sem resposta do serviço, segue com ATENÇÃO (é quando mais se precisa reiniciar)
    2. para o serviço e liga de novo
    3. espera GET /api/saude responder (até 60 s) e mostra a versão

  Reiniciado no meio de uma grade, o serviço a retoma de onde parou; enquanto ele volta, nada comanda o vMix, e os
  relatos à central que esperam reenvio se perdem. Se o reiniciar para com o serviço parado (erro ou Ctrl+C), ele é
  ligado de volta.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
param([switch]$Forcar)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"
# O finally do fim liga o serviço de volta pelo ServiceController do .NET (num Ctrl+C, comandos não rodam mais).
Add-Type -AssemblyName System.ServiceProcess
# A barra de progresso deixa o Invoke-RestMethod do 5.1 mais lento.
$ProgressPreference = 'SilentlyContinue'

$TotalDePassos = 3
$EsperaPelaSaudeS = 60

# O ServicoParado diz que o reiniciar parou o serviço; o Concluido, que o finally não tem mais o que ligar.
$script:ServicoParado = $false
$script:Concluido = $false
$codigoDeSaida = 0

try {
  # --- 1. Serviço e grade --------------------------------------------------------------------------------------------

  Escrever-Passo 1 'O serviço instalado e a grade em andamento'
  if ($null -eq (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    throw ('o serviço {0} não está instalado nesta máquina: instale com o setup.ps1 (veja deploy\README.md)' -f $NomeDoServico)
  }
  $grade = Ler-GradeNoAr
  if (-not $grade.Respondeu) {
    Escrever-Linha $false ('o serviço não respondeu em {0} ({1}): reinicio assim mesmo' -f $grade.Endereco, $grade.Erro)
  } elseif (-not $grade.EmAndamento) {
    Escrever-Resultado ('nenhuma grade em andamento (fase {0})' -f $grade.Fase)
  } else {
    $ate = ''
    if ($grade.Ate) { $ate = ' até {0}' -f $grade.Ate }
    if ($Forcar) {
      Escrever-Linha $false ('há uma grade em andamento{0}; com -Forcar, reinicio sem perguntar' -f $ate)
    } else {
      Write-Host ''
      Write-Host ('Há uma grade em andamento{0}.' -f $ate) -ForegroundColor Yellow
      Write-Host 'Reiniciado, o serviço retoma a grade de onde parou, mas enquanto ele volta (alguns segundos) nada comanda o' -ForegroundColor Yellow
      Write-Host 'vMix, e os relatos à central que esperam reenvio se perdem.' -ForegroundColor Yellow
      $resposta = Read-Host 'Reiniciar mesmo assim? Digite S e aperte Enter (qualquer outra resposta cancela)'
      if (([string]$resposta).Trim().ToUpperInvariant() -ne 'S') {
        $script:Concluido = $true
        Write-Host ''
        Write-Host 'Cancelado: o serviço não foi reiniciado.' -ForegroundColor Green
        exit 0
      }
      Escrever-Resultado ('há uma grade em andamento{0}; reinicio porque você confirmou' -f $ate)
    }
  }

  # --- 2. Reiniciar --------------------------------------------------------------------------------------------------

  Escrever-Passo 2 ('Parar e ligar o serviço {0}' -f $NomeDoServico)
  if ([string](Get-Service -Name $NomeDoServico).Status -ne 'Stopped') {
    # Marcado antes de parar: se o reiniciar para no meio, o finally liga o serviço de volta.
    $script:ServicoParado = $true
    # O Stop-Service espera ele parar (o NSSM fecha o node antes).
    Stop-Service -Name $NomeDoServico -Force
    Escrever-Resultado 'serviço parado'
  } else {
    Escrever-Resultado 'o serviço já estava parado'
  }
  Start-Service -Name $NomeDoServico
  $script:Concluido = $true
  Escrever-Resultado ('serviço {0} ligado' -f $NomeDoServico)

  # --- 3. Resposta ---------------------------------------------------------------------------------------------------

  Escrever-Passo 3 ('A resposta do serviço (GET /api/saude, até {0} s)' -f $EsperaPelaSaudeS)
  $saude = Esperar-Saude $EsperaPelaSaudeS
  if ($null -ne $saude) {
    Escrever-Linha $true ('o serviço responde: versão {0}' -f $saude.versao)
    Write-Host ''
    Write-Host 'Reiniciado.' -ForegroundColor Green
  } else {
    $codigoDeSaida = 1
    Escrever-Linha $false ('o serviço não respondeu em {0} s (http://localhost:{1}/api/saude): veja {2}\logs\playout.err.log e rode deploy\conferir.ps1' -f $EsperaPelaSaudeS, $Porta, $PastaDeDados)
    Write-Host ''
    Write-Host 'O serviço foi ligado, mas não respondeu: veja a linha ATENÇÃO acima.' -ForegroundColor Yellow
  }
} catch {
  $codigoDeSaida = 1
  Write-Host ''
  Write-Host ('O reiniciar parou: {0}' -f $_.Exception.Message) -ForegroundColor Red
  Write-Host ('    ({0}, linha {1})' -f [System.IO.Path]::GetFileName([string]$_.InvocationInfo.ScriptName), $_.InvocationInfo.ScriptLineNumber) -ForegroundColor Red
  Write-Host 'Acerte o que a mensagem diz e reinicie de novo: o atalho Reiniciar Playout ou, num PowerShell como administrador,' -ForegroundColor Red
  Write-Host ('    powershell -ExecutionPolicy Bypass -File "{0}" [-Forcar]' -f (Join-Path $PSScriptRoot 'reiniciar.ps1')) -ForegroundColor Red
} finally {
  # Também no Ctrl+C, que o catch não vê. Num Ctrl+C, o PowerShell não roda mais comando nenhum (cmdlet nem função):
  # aqui só há instruções e o .NET (o ServiceController e o Console), como no finally do atualizar.ps1.
  if (-not $script:Concluido -and $script:ServicoParado) {
    $aviso = $null
    try {
      $controle = [System.ServiceProcess.ServiceController]::new($NomeDoServico)
      if ($controle.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
        $controle.Start()
        $controle.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Running, [System.TimeSpan]::FromSeconds(30))
        $aviso = 'O serviço {0}, que o reiniciar tinha parado, foi ligado de novo.' -f $NomeDoServico
      } else {
        $aviso = 'O serviço {0}, que o reiniciar tinha parado, está {1}.' -f $NomeDoServico, $controle.Status
      }
    } catch {
      $aviso = 'O serviço {0} pode ter ficado parado: não consegui ligá-lo de novo nem ver como ele está ({1}). Ligue-o em services.msc.' -f $NomeDoServico, $_.Exception.Message
    }
    [Console]::ForegroundColor = [System.ConsoleColor]::Yellow
    [Console]::WriteLine($aviso)
    [Console]::ResetColor()
  }
}
exit $codigoDeSaida
