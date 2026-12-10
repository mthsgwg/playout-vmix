<#
  Comum aos scripts da instalação do NTV Playout: os nomes fixos e as funções que todos usam.

  Carregue com:  . "$PSScriptRoot\comum.ps1"

  Também é copiado para C:\ProgramData\NTV-Playout\, ao lado do reabrir-vmix.ps1 (a tarefa agendada não depende da
  pasta do código). Lá, $Raiz não é o repositório, e o reabrir-vmix.ps1 não a usa.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$NomeDoServico   = 'NTV-Playout'
$Porta           = 3200
$PastaDeDados    = 'C:\ProgramData\NTV-Playout'
$TarefaReabrir   = 'PlayoutReabrirVmix'
$TarefaAbrir     = 'PlayoutAbrirVmix'
$RegraDoFirewall = 'NTV-Playout 3200'

# A pasta do repositório (a que tem api\, web\ e deploy\). Num arquivo carregado com ".", $PSScriptRoot é a pasta dele.
$Raiz = Split-Path -Parent $PSScriptRoot

# Para com a mensagem se o programa não está no PATH; devolve o caminho dele.
function Exigir-Programa($nome) {
  $comando = Get-Command -Name $nome -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $comando) {
    throw "Falta o programa '$nome': ele não está no PATH. Instale-o e rode de novo."
  }
  return $comando.Path
}

# Um comando nativo que falha não para o PowerShell: confere o código de saída (como o Invoke-Checked do NTV-GC).
# O que o bloco escreve sai como saída desta função.
function Invocar-Conferido($rotulo, [scriptblock]$bloco) {
  $global:LASTEXITCODE = 0
  & $bloco
  if ($LASTEXITCODE -ne 0) {
    throw "Falhou: $rotulo (código $LASTEXITCODE)"
  }
}

# Baixa $url para o arquivo $destino ou, com $arquivoLocal (o zip já baixado), copia esse arquivo para lá. Confere o
# SHA-256 e, se não bate, apaga a cópia e para. Devolve o caminho completo de $destino.
function Baixar-Conferido($url, $sha256, $destino, $arquivoLocal) {
  $origem = $null
  $destinoCompleto = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($destino)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destinoCompleto) | Out-Null

  if ($arquivoLocal) {
    if (-not (Test-Path -LiteralPath $arquivoLocal -PathType Leaf)) {
      throw "O arquivo dado não existe: $arquivoLocal"
    }
    $origem = (Resolve-Path -LiteralPath $arquivoLocal).ProviderPath
    $fonte = $origem
    Write-Host "    usando o arquivo dado: $origem"
    if ($origem -ne $destinoCompleto) {
      Copy-Item -LiteralPath $origem -Destination $destinoCompleto -Force
    }
  } else {
    $fonte = $url
    Write-Host "    baixando $url"
    # O 5.1 pode não oferecer o TLS 1.2 por padrão, e o GitHub o exige.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    # A barra de progresso do Invoke-WebRequest deixa o download do 5.1 muitas vezes mais lento.
    $progresso = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'
    try {
      Invoke-WebRequest -Uri $url -OutFile $destinoCompleto -UseBasicParsing
    } finally {
      $ProgressPreference = $progresso
    }
  }

  $calculado = (Get-FileHash -LiteralPath $destinoCompleto -Algorithm SHA256).Hash
  if ($calculado -ne $sha256) {
    # O arquivo dado no próprio destino não é apagado: é do usuário.
    if ($origem -ne $destinoCompleto) {
      Remove-Item -LiteralPath $destinoCompleto -Force -ErrorAction SilentlyContinue
    }
    $mensagem = 'O SHA-256 de {0} não bate (esperado {1}, veio {2}): o arquivo veio corrompido ou não é o esperado. ' +
      'Nada foi instalado com ele.'
    throw ($mensagem -f $fonte, $sha256, $calculado)
  }
  Write-Host '    SHA-256 conferido'
  return $destinoCompleto
}

# Uma linha da conferência, com as mesmas marcas e a mesma coluna do conferir-config.js: OK em verde, ATENÇÃO em amarelo.
function Escrever-Linha($ok, $texto) {
  if ($ok) {
    Write-Host 'OK       ' -ForegroundColor Green -NoNewline
  } else {
    Write-Host 'ATENÇÃO  ' -ForegroundColor Yellow -NoNewline
  }
  Write-Host $texto
}
