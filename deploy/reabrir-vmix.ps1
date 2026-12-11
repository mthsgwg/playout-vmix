<#
  Abre o vMix com o preset, na sessão do usuário do vMix. Quem roda este script são as duas tarefas agendadas que o
  setup.ps1 cria (o serviço roda na sessão 0, onde o vMix não abre):

    PlayoutAbrirVmix    no logon do usuário do vMix         -Modo Abrir    abre só se o vMix não estiver rodando
    PlayoutReabrirVmix  disparada pelo serviço (schtasks)   -Modo Reabrir  fecha o vMix à força e abre de novo

  Uso:  powershell -NoProfile -ExecutionPolicy Bypass -File reabrir-vmix.ps1 -Config <playout.config.json> -Modo Abrir|Reabrir

  O programa e o preset vêm de vmix.reabrir na configuração. Cada passo vai, com a hora e o modo, para
  C:\ProgramData\NTV-Playout\logs\tarefa\reabrir-vmix.log: a pasta logs\tarefa é a única de logs em que o usuário do
  vMix escreve (em logs, quem escreve é o serviço). Esperar a API do vMix, religar a saída SDI e retomar o ar é com o
  serviço.

  As duas tarefas nunca mexem no vMix ao mesmo tempo (um mutex com nome). No modo Reabrir, um vMix aberto há menos de
  90 s não é fechado: ele ainda está abrindo (a tarefa do logon, ou uma reabertura anterior). São 90 s, menos que os
  120 s que o serviço espera um vMix que ele vê abrindo: a tentativa que falha (a API não voltou em 120 s) deixa um vMix
  aberto há uns 110 s, e a tentativa seguinte, logo depois, tem de fechá-lo.
#>
param(
  [string]$Config,
  [string]$Modo
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"

$NomeDoMutex = 'Global\PlayoutAbrirVmix'
$EsperaPelaOutraTarefaS = 60
$EsperaParaFecharS = 10
$AindaAbrindoS = 90
$ArquivoDoLog = Join-Path $PastaDeDados 'logs\tarefa\reabrir-vmix.log'

# Uma linha no log, com a hora (ISO 8601, com o fuso) e o modo. Um log que não dá para escrever não impede de abrir o vMix
# (nem a pasta logs\tarefa que falta e que o usuário do vMix não pode criar: quem a cria é o setup.ps1).
function Registrar($texto) {
  $hora = (Get-Date).ToString("yyyy-MM-dd'T'HH:mm:ss.fffzzz", [System.Globalization.CultureInfo]::InvariantCulture)
  $linha = '{0} [{1}] {2}' -f $hora, $Modo, $texto
  Write-Host $linha
  try {
    $pasta = Split-Path -Parent $ArquivoDoLog
    if (-not (Test-Path -LiteralPath $pasta)) {
      New-Item -ItemType Directory -Force -Path $pasta | Out-Null
    }
    [System.IO.File]::AppendAllText($ArquivoDoLog, $linha + "`r`n", (New-Object System.Text.UTF8Encoding -ArgumentList $false))
  } catch {
    Write-Host ('não consegui escrever no log {0}: {1}' -f $ArquivoDoLog, $_.Exception.Message)
  }
}

# vmix.reabrir da configuração (programa e preset). O arquivo é UTF-8, com ou sem BOM: os acentos do preset chegam certos.
function Ler-Reabrir($arquivo) {
  $caminho = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($arquivo)
  $texto = [System.IO.File]::ReadAllText($caminho, [System.Text.Encoding]::UTF8)
  $reabrir = ($texto | ConvertFrom-Json).vmix.reabrir
  if ($null -eq $reabrir -or -not $reabrir.programa -or -not $reabrir.preset) {
    throw ('a configuração {0} não tem vmix.reabrir com o programa e o preset' -f $caminho)
  }
  return $reabrir
}

# Os processos do vMix agora (chame dentro de @(): uma função devolve um processo só como ele mesmo, não como lista).
# Get-Process quer o nome sem o .exe.
function Processos-DoVmix($nome) {
  Get-Process -Name $nome -ErrorAction SilentlyContinue
}

# Há quantos segundos o processo abriu; $null se o Windows não deixa ler.
function Segundos-Aberto($processo) {
  try {
    return ((Get-Date) - $processo.StartTime).TotalSeconds
  } catch {
    return $null
  }
}

# Fecha o vMix à força e espera ele sumir. Se ele não some no prazo, para (não abre um segundo vMix).
function Fechar-OVmix($nome, $exe, $pids) {
  Registrar ('fechando o vMix (PID {0}): taskkill /IM {1} /F' -f $pids, $exe)
  $relogio = [System.Diagnostics.Stopwatch]::StartNew()
  # A saída do taskkill vem traduzida e na página de código do console: só o código de saída vai para o log.
  & taskkill.exe /IM $exe /F | Out-Null
  $codigo = $LASTEXITCODE
  if ($codigo -ne 0) {
    Registrar ('o taskkill saiu com o código {0}; confiro se o vMix fechou assim mesmo' -f $codigo)
  }
  while (@(Processos-DoVmix $nome).Count -gt 0 -and $relogio.Elapsed.TotalSeconds -lt $EsperaParaFecharS) {
    Start-Sleep -Milliseconds 250
  }
  if (@(Processos-DoVmix $nome).Count -gt 0) {
    throw ('o vMix não fechou em {0} s; não abro outro' -f $EsperaParaFecharS)
  }
  Registrar ('o vMix fechou em {0:0.0} s' -f $relogio.Elapsed.TotalSeconds)
}

# Abre o programa com o preset entre aspas (o caminho pode ter espaço e acento), como no spike S3.
function Abrir-OVmix($programa, $preset) {
  if (-not (Test-Path -LiteralPath $programa -PathType Leaf)) {
    throw ('o programa do vMix não existe: {0}' -f $programa)
  }
  if (-not (Test-Path -LiteralPath $preset -PathType Leaf)) {
    Registrar ('ATENÇÃO: o preset não existe: {0}; abro assim mesmo e o vMix diz o que achou' -f $preset)
  }
  $processo = Start-Process -FilePath $programa -ArgumentList ('"{0}"' -f $preset) -PassThru
  Registrar ('abri o vMix (PID {0}) com o preset {1}' -f $processo.Id, $preset)
  # Uma tarefa agendada com a prioridade padrão (7) roda abaixo do normal, e o vMix herdaria isso. Volta a prioridade
  # da CPU ao Normal (a de disco e de memória não dá para trocar daqui). Se não der, só vai ao log: o vMix já abriu.
  try {
    $processo.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::Normal
    Registrar 'prioridade do vMix: Normal'
  } catch {
    Registrar ('não consegui pôr o vMix na prioridade Normal ({0}); sigo' -f $_.Exception.Message)
  }
}

$codigoDeSaida = 0
$mutex = $null
$temAVez = $false
try {
  if (@('Abrir', 'Reabrir') -notcontains $Modo) {
    throw ("use -Modo Abrir ou -Modo Reabrir (veio '{0}')" -f $Modo)
  }
  if (-not $Config) {
    throw 'falta -Config <arquivo da configuração>'
  }

  # As duas tarefas (logon e reabrir) podem disparar juntas: uma espera a outra terminar.
  $mutex = New-Object System.Threading.Mutex -ArgumentList $false, $NomeDoMutex
  try {
    $temAVez = $mutex.WaitOne($EsperaPelaOutraTarefaS * 1000)
  } catch {
    # A outra tarefa morreu com o mutex na mão: a vez passa para esta (o .NET avisa com AbandonedMutexException,
    # que o PowerShell embrulha).
    $erro = $_.Exception
    if ($null -ne $erro.InnerException) { $erro = $erro.InnerException }
    if ($erro -isnot [System.Threading.AbandonedMutexException]) { throw }
    $temAVez = $true
    Registrar 'a outra tarefa terminou sem devolver a vez; sigo'
  }
  if (-not $temAVez) {
    throw ('a outra tarefa ainda está mexendo no vMix depois de {0} s; não faço nada' -f $EsperaPelaOutraTarefaS)
  }

  $reabrir = Ler-Reabrir $Config
  $programa = [string]$reabrir.programa
  $preset = [string]$reabrir.preset
  $exe = [System.IO.Path]::GetFileName($programa)
  $nome = [System.IO.Path]::GetFileNameWithoutExtension($programa)
  Registrar ('começo: programa {0}, preset {1}' -f $programa, $preset)

  $abertos = @(Processos-DoVmix $nome)
  $abrir = $true
  if ($abertos.Count -gt 0) {
    $pids = ($abertos | ForEach-Object { $_.Id }) -join ', '
    if ($Modo -eq 'Abrir') {
      Registrar ('o vMix já está rodando (PID {0}): não faço nada' -f $pids)
      $abrir = $false
    } else {
      $maisNovo = $null
      foreach ($processo in $abertos) {
        $segundos = Segundos-Aberto $processo
        if ($null -ne $segundos -and ($null -eq $maisNovo -or $segundos -lt $maisNovo)) { $maisNovo = $segundos }
      }
      if ($null -eq $maisNovo) {
        Registrar 'não consegui ler quando o vMix abriu; trato como aberto há muito tempo'
      }
      if ($null -ne $maisNovo -and $maisNovo -lt $AindaAbrindoS) {
        Registrar ('o vMix (PID {0}) abriu há {1:0} s, menos de {2} s: ainda está abrindo; não fecho nem abro outro' -f $pids, $maisNovo, $AindaAbrindoS)
        $abrir = $false
      } else {
        Fechar-OVmix $nome $exe $pids
      }
    }
  }
  if ($abrir) {
    Abrir-OVmix $programa $preset
  }
} catch {
  Registrar ('falhou: {0}' -f $_.Exception.Message)
  $codigoDeSaida = 1
} finally {
  if ($temAVez) { $mutex.ReleaseMutex() }
  if ($null -ne $mutex) { $mutex.Close() }
}
exit $codigoDeSaida
