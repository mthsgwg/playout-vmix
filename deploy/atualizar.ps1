#Requires -RunAsAdministrator
<#
  Atualiza o NTV Playout com o código novo do GitHub (a branch main), como o update.ps1 do NTV-GC. Normalmente quem
  chama é o atualizar.bat (o atalho Atualizar Playout da área de trabalho), que se eleva sozinho.

    powershell -ExecutionPolicy Bypass -File atualizar.ps1 [-Forcar]

  -Forcar   segue mesmo com uma grade em andamento (o serviço para por alguns minutos: o ar pode piscar)

  Passos:
    1. confere o npm, o git e o serviço instalado; com uma grade em andamento (GET /api/no-ar: preparo ou no ar), para
       sem mexer em nada, a não ser com -Forcar; sem resposta do serviço, segue com ATENÇÃO
    2. git fetch origin e git checkout -f -B main origin/main na pasta do repositório: descarta qualquer alteração local
       no código (esta máquina é de operação, não de desenvolvimento)
    3. build das telas (com o serviço de pé) e da API (com o serviço parado: o npm ci troca o node_modules que ele usa)
       e troca da pasta web
    4. cópia do reabrir-vmix.ps1 e do comum.ps1 para a pasta de dados (as tarefas rodam a cópia)
    5. liga o serviço, espera GET /api/saude responder (até 60 s) e mostra a versão

  O serviço fica parado do npm ci da API (passo 3) até o passo 5; se o atualizar para antes (erro ou Ctrl+C), ele é
  ligado de volta. Não troca o serviço, as tarefas nem o ffmpeg: quando a versão nova muda a instalação, rode o
  setup.ps1 de novo por cima.

  Não redirecione a saída de erro (2>&1 ou *>&1): no 5.1, um aviso do git ou do npm viraria erro e pararia o atualizar.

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

$TotalDePassos = 5
$EsperaPelaSaudeS = 60

# O Parar-OServico do comum.ps1 marca o ServicoParado; o Concluido diz que o finally não tem mais o que ligar.
$script:ServicoParado = $false
$script:Concluido = $false
$codigoDeSaida = 0

# O commit em que o repositório está (curto), para dizer de qual para qual o código foi.
function Commit-Atual($git) {
  return (@(Invocar-Conferido 'git rev-parse' { & $git rev-parse --short HEAD }) -join '').Trim()
}

# Espera GET /api/saude responder, por até $prazoS segundos. Devolve a resposta ({ ok, versao }) ou $null.
function Esperar-Saude([int]$prazoS) {
  $endereco = 'http://localhost:{0}/api/saude' -f $Porta
  $relogio = [System.Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    try {
      return (Invoke-RestMethod -Uri $endereco -UseBasicParsing -TimeoutSec 5)
    } catch {
      if ($relogio.Elapsed.TotalSeconds -ge $prazoS) { return $null }
      Start-Sleep -Seconds 1
    }
  }
}

try {
  # --- 1. Pré-requisitos ---------------------------------------------------------------------------------------------

  Escrever-Passo 1 'Pré-requisitos: npm e git; o serviço instalado; nenhuma grade no ar'
  # O npm.cmd, e não o "npm" sem extensão (que é para o bash) nem o npm.ps1.
  $npm = Exigir-Programa 'npm.cmd'
  $git = Exigir-Programa 'git'
  if ($null -eq (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    throw ('o serviço {0} não está instalado nesta máquina: o atualizar só atualiza uma instalação feita pelo setup.ps1 (veja deploy\README.md)' -f $NomeDoServico)
  }
  Escrever-Resultado ('npm, git e o serviço {0} instalado' -f $NomeDoServico)
  # Com uma grade em andamento (e sem -Forcar), para aqui, antes de mexer em qualquer coisa.
  Exigir-SemGradeNoAr $Forcar.IsPresent

  # --- 2. Código novo ------------------------------------------------------------------------------------------------

  Escrever-Passo 2 ('Código novo do GitHub em {0}: git fetch origin e git checkout -f -B main origin/main' -f $Raiz)
  Push-Location -LiteralPath $Raiz
  try {
    $commitAntes = Commit-Atual $git
    Invocar-Conferido 'git fetch origin' { & $git fetch origin }
    # -f -B: a main local passa a ser a origin/main, e as alterações locais se perdem, mesmo em outra branch.
    Invocar-Conferido 'git checkout -f -B main origin/main' { & $git checkout -f -B main origin/main }
    $commitDepois = Commit-Atual $git
  } finally {
    Pop-Location
  }
  if ($commitAntes -eq $commitDepois) {
    Escrever-Resultado ('o código já era o mais novo ({0}): o build e o reinício seguem do mesmo jeito' -f $commitDepois)
  } else {
    Escrever-Resultado ('código de {0} para {1}' -f $commitAntes, $commitDepois)
  }

  # --- 3. Build ------------------------------------------------------------------------------------------------------

  Escrever-Passo 3 'Build das telas e da API (npm ci e npm run build) e cópia das telas'
  # As telas com o serviço de pé; o serviço para no npm ci da API e fica parado até o passo 5 (o mesmo do setup.ps1).
  Gerar-TelasEApi $npm $Forcar.IsPresent

  # --- 4. Cópia do script da tarefa ----------------------------------------------------------------------------------

  Escrever-Passo 4 ('Cópia do reabrir-vmix.ps1 e do comum.ps1 para {0}' -f $PastaDeDados)
  Copiar-ScriptsDaTarefa
  Escrever-Resultado 'as tarefas rodam esta cópia, sem depender da pasta do código'

  # --- 5. Serviço ----------------------------------------------------------------------------------------------------

  Escrever-Passo 5 ('Serviço {0} de volta e a versão nova (GET /api/saude, até {1} s)' -f $NomeDoServico, $EsperaPelaSaudeS)
  # Ligado também se já estava parado antes do atualizar: a versão nova tem de ficar no ar.
  if ([string](Get-Service -Name $NomeDoServico).Status -ne 'Running') {
    Start-Service -Name $NomeDoServico
  }
  # Daqui em diante, o finally não tem o que ligar.
  $script:Concluido = $true
  Escrever-Resultado ('serviço {0} ligado' -f $NomeDoServico)
  $saude = Esperar-Saude $EsperaPelaSaudeS
  if ($null -ne $saude) {
    Escrever-Linha $true ('o serviço responde: versão {0}, código {1}' -f $saude.versao, $commitDepois)
  } else {
    $codigoDeSaida = 1
    Escrever-Linha $false ('o serviço não respondeu em {0} s (http://localhost:{1}/api/saude): veja {2}\logs\playout.err.log e rode deploy\conferir.ps1' -f $EsperaPelaSaudeS, $Porta, $PastaDeDados)
  }

  Write-Host ''
  if ($codigoDeSaida -eq 0) {
    Write-Host 'Atualizado.' -ForegroundColor Green
  } else {
    Write-Host 'O código foi atualizado, mas o serviço não respondeu: veja a linha ATENÇÃO acima.' -ForegroundColor Yellow
  }
  Write-Host 'Nas telas abertas (nesta máquina e nos outros computadores), aperte Ctrl+F5 para carregar a versão nova.' -ForegroundColor Green
} catch {
  $codigoDeSaida = 1
  Write-Host ''
  Write-Host ('A atualização parou: {0}' -f $_.Exception.Message) -ForegroundColor Red
  Write-Host ('    ({0}, linha {1})' -f [System.IO.Path]::GetFileName([string]$_.InvocationInfo.ScriptName), $_.InvocationInfo.ScriptLineNumber) -ForegroundColor Red
  Write-Host 'Acerte o que a mensagem diz e atualize de novo: o atalho Atualizar Playout ou, num PowerShell como administrador,' -ForegroundColor Red
  Write-Host ('    powershell -ExecutionPolicy Bypass -File "{0}" [-Forcar]' -f (Join-Path $PSScriptRoot 'atualizar.ps1')) -ForegroundColor Red
  Write-Host '(-Forcar só para atualizar no meio de uma grade em andamento: o ar pode piscar).' -ForegroundColor Red
} finally {
  # Também no Ctrl+C, que o catch não vê. Num Ctrl+C, o PowerShell não roda mais comando nenhum (cmdlet nem função):
  # aqui só há instruções e o .NET (o ServiceController e o Console), como no finally do setup.ps1.
  if (-not $script:Concluido -and $script:ServicoParado) {
    $aviso = $null
    try {
      $controle = [System.ServiceProcess.ServiceController]::new($NomeDoServico)
      if ($controle.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
        $controle.Start()
        $controle.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Running, [System.TimeSpan]::FromSeconds(30))
        $aviso = 'O serviço {0}, que o atualizar tinha parado, foi ligado de novo (se o build da API parou no meio, ele pode não ficar de pé: veja {1}\logs\playout.err.log e atualize de novo).' -f $NomeDoServico, $PastaDeDados
      } else {
        $aviso = 'O serviço {0}, que o atualizar tinha parado, está {1}.' -f $NomeDoServico, $controle.Status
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
