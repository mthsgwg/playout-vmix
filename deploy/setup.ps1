#Requires -RunAsAdministrator
<#
  Instala o NTV Playout nesta máquina (a do vMix), no padrão do NTV-GC: o serviço NTV-Playout pelo NSSM, as duas
  tarefas que abrem o vMix na sessão do usuário dele, o ffmpeg, a regra do firewall e os ajustes do Windows. No fim,
  roda a conferência (conferir.ps1).

    powershell -ExecutionPolicy Bypass -File setup.ps1 -Preset "D:\vMix\playout.vmix"
        [-UsuarioVmix DOMINIO\usuario] [-ProgramaVmix <vMix64.exe>] [-ArquivoFfmpeg <zip>] [-ArquivoNssm <zip>]

  -UsuarioVmix    a conta do vMix; padrão: quem está logado na área de trabalho desta máquina (por RDP o Windows não
                  diz quem é: aí ele é obrigatório)
  -Preset         o preset do vMix (.vmix); obrigatório só quando a configuração ainda não existe
  -ProgramaVmix   padrão: C:\Program Files (x86)\vMix\vMix64.exe
  -ArquivoFfmpeg  o zip do ffmpeg já baixado (máquina sem internet, site fora do ar); o SHA-256 é conferido igual
  -ArquivoNssm    o zip do NSSM já baixado; idem

  Pré-requisitos: Node 20 ou mais novo, npm e Git no PATH (os mesmos do NTV-GC). O setup não instala nem troca o Node.

  Pode rodar de novo por cima (reinstalar, ou depois de atualizar o código): a configuração que já existe fica como
  está, o serviço e as tarefas são trocados, a regra do firewall não se repete e os atalhos já movidos não se movem de
  novo. O serviço fica parado do build (passo 4) até ser instalado de novo (passo 6); se o setup para antes disso, ele
  tenta ligá-lo de volta.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
param(
  [string]$UsuarioVmix,
  [string]$Preset,
  [string]$ProgramaVmix = 'C:\Program Files (x86)\vMix\vMix64.exe',
  [string]$ArquivoFfmpeg,
  [string]$ArquivoNssm
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"
# A barra de progresso deixa o Expand-Archive e o Invoke-WebRequest do 5.1 muitas vezes mais lentos.
$ProgressPreference = 'SilentlyContinue'
# Só para o PowerShell 7: passa os argumentos dos programas como o 5.1 (os do serviço, no passo 6, dependem disso).
$PSNativeCommandArgumentPassing = 'Legacy'

# O NSSM 2.24 (o mesmo do NTV-GC) e o ffmpeg "essentials" do Gyan, de endereço fixo. Os SHA-256 foram calculados dos
# arquivos baixados destes endereços: o do zip confere o download (ou o zip dado); os dos .exe dizem se o que já está
# instalado é esta versão (aí o passo 3 pula).
$UrlDoNssm = 'https://nssm.cc/release/nssm-2.24.zip'
$Sha256DoNssm = '727D1E42275C605E0F04ABA98095C38A8E1E46DEF453CDFFCE42869428AA6743'
$NssmNoZip = 'nssm-2.24\win64\nssm.exe'
$Sha256DoNssmExe = 'F689EE9AF94B00E9E3F0BB072B34CAAF207F32DCB4F5782FC9CA351DF9A06C97'

$UrlDoFfmpeg = 'https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip'
$Sha256DoFfmpeg = '04861D3339C5EBE38B56C19A15CF2C0CC97F5DE4FA8910E4D47E5E6404E4A2D4'
$FfmpegNoZip = 'ffmpeg-7.1.1-essentials_build\bin'
$Sha256DosExesDoFfmpeg = @{
  'ffmpeg.exe'  = 'B90225987BDD042CCA09A1EFB5E34E9848F2D1DBF5FBCD388753A44145522997'
  'ffprobe.exe' = '05E8FA639450F8191635192871AE37A3EC3E4638FA12F3B7D49C6522BA16A8ED'
}

$TotalDePassos = 14
$Nssm = Join-Path $PSScriptRoot 'bin\nssm.exe'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$ArquivoDeConfig = Join-Path $PastaDeDados 'playout.config.json'
$PastaDeLogs = Join-Path $PastaDeDados 'logs'
$PastaDoFfmpeg = Join-Path $PastaDeDados 'ffmpeg\bin'
$PastaDaWeb = Join-Path $PastaDeDados 'web'
$PastaAtalhosAntigos = Join-Path $PastaDeDados 'atalhos-antigos'
$OrigemDosAtalhos = Join-Path $PastaAtalhosAntigos 'origem.txt'
$ScriptDaTarefa = Join-Path $PastaDeDados 'reabrir-vmix.ps1'
$ChaveDoServico = 'HKLM:\SYSTEM\CurrentControlSet\Services\{0}\Parameters' -f $NomeDoServico
$Utf8SemBom = New-Object System.Text.UTF8Encoding -ArgumentList $false

# O que o setup já fez com o serviço, para, se parar no meio, dizer como ele ficou (ou ligá-lo de volta).
$script:ServicoParado = $false
$script:ServicoRemovido = $false
$script:ServicoInstalado = $false

# O começo de um passo: "==> [n/14] o que faz".
function Escrever-Passo($numero, $texto) {
  Write-Host ''
  Write-Host ('==> [{0}/{1}] {2}' -f $numero, $TotalDePassos, $texto) -ForegroundColor Cyan
}

# Uma linha do resultado de um passo.
function Escrever-Resultado($texto) {
  Write-Host ('    {0}' -f $texto)
}

# Um ajuste do Windows (lançadores, energia, Windows Update, janela de erro, firewall): se falha, vira ATENÇÃO e a
# instalação segue; a conferência do fim mostra como ficou.
function Ajustar($assunto, [scriptblock]$bloco) {
  try {
    & $bloco
  } catch {
    Escrever-Linha $false ('{0}: não deu ({1})' -f $assunto, $_.Exception.Message)
  }
}

# O arquivo existe e tem este SHA-256?
function Tem-OSha256($arquivo, $sha256) {
  if (-not (Test-Path -LiteralPath $arquivo -PathType Leaf)) { return $false }
  return (Get-FileHash -LiteralPath $arquivo -Algorithm SHA256).Hash -eq $sha256
}

# Uma pasta nova e vazia no TEMP, para baixar e extrair um zip. Quem chama a apaga.
function Pasta-Temporaria {
  $pasta = Join-Path ([System.IO.Path]::GetTempPath()) ('ntv-playout-setup-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $pasta | Out-Null
  return $pasta
}

# Baixa o zip (ou copia o dado), confere o SHA-256 e extrai em <pasta>\zip. O Expand-Archive do 5.1 só aceita um
# arquivo terminado em .zip: por isso a cópia tem o nome do original, qualquer que seja o nome do zip dado.
function Extrair-Conferido($url, $sha256, $arquivoDado, $pasta) {
  $zip = Baixar-Conferido $url $sha256 (Join-Path $pasta ([System.IO.Path]::GetFileName($url))) $arquivoDado
  $destino = Join-Path $pasta 'zip'
  Expand-Archive -LiteralPath $zip -DestinationPath $destino -Force
  return $destino
}

# Para o serviço, se ele existe e não está parado. O Stop-Service espera ele parar (o NSSM fecha o node antes) e não
# depende do nssm.exe; o "nssm stop" num serviço já parado sai com erro.
function Parar-OServico($porque) {
  $servico = Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue
  if ($null -eq $servico -or [string]$servico.Status -eq 'Stopped') { return }
  Escrever-Resultado ('parando o serviço {0} ({1})' -f $NomeDoServico, $porque)
  $script:ServicoParado = $true
  Stop-Service -Name $NomeDoServico -Force
  Escrever-Resultado 'serviço parado'
}

# Depois do "nssm remove", espera o Windows apagar o serviço. Com a janela Serviços aberta, ele fica "marcado para
# remoção", e o "nssm install" falharia.
function Esperar-ServicoSumir {
  $relogio = [System.Diagnostics.Stopwatch]::StartNew()
  while ($null -ne (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    if ($relogio.Elapsed.TotalSeconds -ge 15) {
      throw ('o Windows ainda não apagou o serviço {0} (ficou marcado para remoção): feche a janela Serviços (services.msc) e o Gerenciador de Tarefas e rode o setup de novo' -f $NomeDoServico)
    }
    Start-Sleep -Milliseconds 500
  }
}

# Um valor DWORD no registro. Cria a chave só se ela falta: no registro, New-Item -Force numa chave que existe apaga a
# chave e cria outra, e os valores que estavam nela (as políticas do domínio, por exemplo) se perdem.
function Escrever-Dword($chave, $nome, $valor) {
  if (-not (Test-Path -LiteralPath $chave)) {
    New-Item -Path $chave -Force | Out-Null
  }
  New-ItemProperty -LiteralPath $chave -Name $nome -Value $valor -PropertyType DWord -Force | Out-Null
}

# O nome do .exe do vMix: o da configuração, se dá para lê-la (como na conferência), senão o de -ProgramaVmix.
function Exe-DoVmix {
  try {
    $lida = [System.IO.File]::ReadAllText($ArquivoDeConfig, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($lida.vmix.reabrir.programa) {
      return [System.IO.Path]::GetFileName([string]$lida.vmix.reabrir.programa)
    }
  } catch {
    # Sem configuração legível, vale o -ProgramaVmix.
    $lida = $null
  }
  return [System.IO.Path]::GetFileName($ProgramaVmix)
}

# O texto abre o vMix (o programa ou um preset .vmix)? O mesmo critério do conferir.ps1.
function Abre-OVmix($texto, $exe) {
  if (-not $texto) { return $false }
  return [bool]($texto -match ([regex]::Escape($exe) + '|\.vmix\b'))
}

# Um nome que ainda não existe na pasta: "x.lnk", senão "x (2).lnk", "x (3).lnk"...
function Nome-Livre($pasta, $nome) {
  $base = [System.IO.Path]::GetFileNameWithoutExtension($nome)
  $extensao = [System.IO.Path]::GetExtension($nome)
  $candidato = $nome
  $numero = 2
  while (Test-Path -LiteralPath (Join-Path $pasta $candidato)) {
    $candidato = '{0} ({1}){2}' -f $base, $numero, $extensao
    $numero++
  }
  return $candidato
}

# Registra (ou troca) uma das duas tarefas que rodam o reabrir-vmix.ps1 na sessão do usuário do vMix.
function Registrar-Tarefa($nome, $modo, $descricao, $gatilho) {
  $argumentos = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -Config "{1}" -Modo {2}' -f $ScriptDaTarefa, $ArquivoDeConfig, $modo
  $acao = New-ScheduledTaskAction -Execute $PowerShellExe -Argument $argumentos
  # Interativa: roda só com o usuário logado, na área de trabalho dele, e não precisa da senha.
  $principal = New-ScheduledTaskPrincipal -UserId $UsuarioVmix -LogonType Interactive
  # Prioridade 4 (normal): a padrão de uma tarefa é 7 (abaixo do normal), e o vMix que ela abre herdaria a da CPU, a de
  # disco e a de memória.
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew -Priority 4
  $registro = @{
    TaskName    = $nome
    TaskPath    = '\'
    Action      = $acao
    Principal   = $principal
    Settings    = $ajustes
    Description = $descricao
    Force       = $true
  }
  if ($null -ne $gatilho) { $registro.Trigger = $gatilho }
  Register-ScheduledTask @registro | Out-Null
  Escrever-Resultado ('{0}: -Modo {1}' -f $nome, $modo)
}

try {
  # --- 1. Pré-requisitos ---------------------------------------------------------------------------------------------

  Escrever-Passo 1 'Pré-requisitos: node 20 ou mais novo, npm e git; o usuário do vMix'
  $node = Exigir-Programa 'node'
  # O npm.cmd, e não o "npm" sem extensão (que é para o bash) nem o npm.ps1.
  $npm = Exigir-Programa 'npm.cmd'
  Exigir-Programa 'git' | Out-Null
  $textoDaVersao = (@(Invocar-Conferido 'node -p process.versions.node' { & $node -p 'process.versions.node' }) -join '').Trim()
  $versaoDoNode = $null
  if (-not [version]::TryParse(($textoDaVersao -replace '-.*$', ''), [ref]$versaoDoNode)) {
    throw ("não entendi a versão do Node ('{0}')" -f $textoDaVersao)
  }
  if ($versaoDoNode.Major -lt 20) {
    throw ('o Node desta máquina é o {0}, e o playout precisa do 20 ou mais novo. O setup não troca o Node (é o mesmo do NTV-GC): atualize-o à mão e rode de novo.' -f $textoDaVersao)
  }
  Escrever-Resultado ('node {0} ({1}), npm e git no PATH' -f $textoDaVersao, $node)

  if (-not (Test-Path -LiteralPath (Join-Path $Raiz 'api\package.json')) -or -not (Test-Path -LiteralPath (Join-Path $Raiz 'web\package.json'))) {
    throw ('não achei api\ e web\ em {0}: rode o setup.ps1 que está na pasta deploy do repositório clonado' -f $Raiz)
  }

  if (-not $UsuarioVmix) {
    # O dono da sessão do console. Por RDP, o Windows não diz quem é (vem vazio).
    $UsuarioVmix = [string](Get-CimInstance -ClassName Win32_ComputerSystem).UserName
    if (-not $UsuarioVmix) {
      throw 'não achei quem está logado na área de trabalho desta máquina (por RDP o Windows não diz): rode com -UsuarioVmix DOMINIO\usuario'
    }
  }
  # O SID dá a ACL da configuração e o perfil do usuário; o nome volta na forma DOMINIO\usuario.
  try {
    $sid = (New-Object System.Security.Principal.NTAccount -ArgumentList $UsuarioVmix).Translate([System.Security.Principal.SecurityIdentifier])
    $SidDoVmix = $sid.Value
    $UsuarioVmix = $sid.Translate([System.Security.Principal.NTAccount]).Value
  } catch {
    throw ("o Windows não achou a conta '{0}' ({1}): escreva -UsuarioVmix DOMINIO\usuario, com o domínio respondendo" -f $UsuarioVmix, $_.Exception.Message)
  }
  Escrever-Resultado ('usuário do vMix: {0}' -f $UsuarioVmix)

  # Os caminhos dados vão inteiros para a configuração; sem a barra no fim (o 5.1 estraga "C:\pasta\" num argumento).
  $ProgramaVmix = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ProgramaVmix).TrimEnd('\')
  if ($Preset) {
    $Preset = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Preset).TrimEnd('\')
  }
  # Sem a configuração e sem o preset, o passo 5 pararia: para já, antes do download e do build.
  if (-not (Test-Path -LiteralPath $ArquivoDeConfig) -and -not $Preset) {
    throw ('a configuração {0} ainda não existe, e para criá-la falta o preset do vMix: rode com -Preset "D:\caminho\do\preset.vmix"' -f $ArquivoDeConfig)
  }

  # --- 2. Pastas -----------------------------------------------------------------------------------------------------

  Escrever-Passo 2 ('Pastas em {0}' -f $PastaDeDados)
  foreach ($nomeDaPasta in @('dados', 'logs', 'snapshots', 'ffmpeg', 'atalhos-antigos')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $PastaDeDados $nomeDaPasta) | Out-Null
  }
  Escrever-Resultado 'dados, logs, snapshots, ffmpeg e atalhos-antigos'

  # --- 3. NSSM e ffmpeg ----------------------------------------------------------------------------------------------

  Escrever-Passo 3 'NSSM 2.24 e ffmpeg 7.1.1, conferidos pelo SHA-256'
  if (Tem-OSha256 $Nssm $Sha256DoNssmExe) {
    Escrever-Resultado ('NSSM 2.24 já está em {0}' -f $Nssm)
  } else {
    # O serviço roda o próprio nssm.exe: trocá-lo com o serviço de pé daria "arquivo em uso".
    Parar-OServico 'o nssm.exe dele vai ser trocado'
    $temp = Pasta-Temporaria
    try {
      $extraido = Extrair-Conferido $UrlDoNssm $Sha256DoNssm $ArquivoNssm $temp
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Nssm) | Out-Null
      Copy-Item -LiteralPath (Join-Path $extraido $NssmNoZip) -Destination $Nssm -Force
    } finally {
      Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (-not (Tem-OSha256 $Nssm $Sha256DoNssmExe)) {
      throw ('o {0} tirado do zip não é o esperado' -f $Nssm)
    }
    Escrever-Resultado ('NSSM 2.24 em {0}' -f $Nssm)
  }

  $ffmpegCerto = $true
  foreach ($exe in $Sha256DosExesDoFfmpeg.Keys) {
    if (-not (Tem-OSha256 (Join-Path $PastaDoFfmpeg $exe) $Sha256DosExesDoFfmpeg[$exe])) { $ffmpegCerto = $false }
  }
  if ($ffmpegCerto) {
    Escrever-Resultado ('ffmpeg 7.1.1 já está em {0}' -f $PastaDoFfmpeg)
  } else {
    Parar-OServico 'o ffprobe que ele usa vai ser trocado'
    $temp = Pasta-Temporaria
    try {
      $extraido = Extrair-Conferido $UrlDoFfmpeg $Sha256DoFfmpeg $ArquivoFfmpeg $temp
      New-Item -ItemType Directory -Force -Path $PastaDoFfmpeg | Out-Null
      foreach ($exe in $Sha256DosExesDoFfmpeg.Keys) {
        Copy-Item -LiteralPath (Join-Path $extraido (Join-Path $FfmpegNoZip $exe)) -Destination (Join-Path $PastaDoFfmpeg $exe) -Force
      }
    } finally {
      Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    }
    foreach ($exe in $Sha256DosExesDoFfmpeg.Keys) {
      if (-not (Tem-OSha256 (Join-Path $PastaDoFfmpeg $exe) $Sha256DosExesDoFfmpeg[$exe])) {
        throw ('o {0} tirado do zip não é o esperado' -f (Join-Path $PastaDoFfmpeg $exe))
      }
    }
    Escrever-Resultado ('ffmpeg 7.1.1 (ffmpeg.exe e ffprobe.exe) em {0}' -f $PastaDoFfmpeg)
  }

  # --- 4. Build ------------------------------------------------------------------------------------------------------

  Escrever-Passo 4 'Build da API e das telas (npm ci e npm run build) e cópia das telas'
  # O npm ci apaga o node_modules da API, e o serviço de pé segura o better-sqlite3 dele (o Windows não deixa apagar).
  # Parado aqui, ele também não está servindo a pasta web quando ela é trocada, logo abaixo.
  Parar-OServico 'o npm ci troca o node_modules que ele usa'
  Push-Location -LiteralPath (Join-Path $Raiz 'api')
  try {
    Invocar-Conferido 'npm ci (API)' { & $npm ci }
    Invocar-Conferido 'npm run build (API)' { & $npm run build }
  } finally {
    Pop-Location
  }
  Escrever-Resultado 'API pronta'

  Escrever-Resultado 'num Node mais velho que o 22.12, o npm ci da web avisa do "engines" do Vitest: não é erro (os testes da web não rodam aqui)'
  Push-Location -LiteralPath (Join-Path $Raiz 'web')
  try {
    Invocar-Conferido 'npm ci (web)' { & $npm ci }
    Invocar-Conferido 'npm run build (web)' { & $npm run build }
  } finally {
    Pop-Location
  }
  $dist = Join-Path $Raiz 'web\dist'
  if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html') -PathType Leaf)) {
    throw ('o build das telas não deixou {0}\index.html' -f $dist)
  }
  if (Test-Path -LiteralPath $PastaDaWeb) {
    Remove-Item -LiteralPath $PastaDaWeb -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $PastaDaWeb | Out-Null
  Get-ChildItem -LiteralPath $dist -Force | Copy-Item -Destination $PastaDaWeb -Recurse -Force
  Escrever-Resultado ('telas copiadas de {0} para {1}' -f $dist, $PastaDaWeb)

  # --- 5. Configuração -----------------------------------------------------------------------------------------------

  Escrever-Passo 5 ('Configuração ({0})' -f $ArquivoDeConfig)
  if (Test-Path -LiteralPath $ArquivoDeConfig) {
    Escrever-Resultado 'já existe: não mexo nela (a conferência no fim diz o que falta)'
  } else {
    if (-not $Preset) {
      throw ('a configuração {0} não existe, e para criá-la falta o preset do vMix: rode com -Preset "D:\caminho\do\preset.vmix"' -f $ArquivoDeConfig)
    }
    $criarConfig = Join-Path $Raiz 'api\dist\instalacao\criar-config.js'
    # Qualquer código diferente de 0 para o setup, com a mensagem do criar-config logo acima.
    Invocar-Conferido 'criar a configuração (criar-config.js)' {
      & $node $criarConfig --saida $ArquivoDeConfig --programa $ProgramaVmix --preset $Preset --ffmpeg $PastaDoFfmpeg --dados $PastaDeDados
    } | ForEach-Object { Escrever-Resultado $_ }
  }
  # Em qualquer caso: sem a herança, só SYSTEM e Administradores (controle total) e o usuário do vMix (leitura: a
  # tarefa lê dela o programa e o preset). O usuário vai pelo SID, que não depende de como o nome foi escrito.
  Invocar-Conferido 'icacls (configuração)' {
    & icacls.exe $ArquivoDeConfig /inheritance:r /grant:r '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' ('*{0}:(R)' -f $SidDoVmix) | Out-Null
  }
  Escrever-Resultado ('acesso: SYSTEM e Administradores (controle total), {0} (leitura); sem herança' -f $UsuarioVmix)
  # A tarefa escreve o log dela em logs\.
  Invocar-Conferido 'icacls (logs)' {
    & icacls.exe $PastaDeLogs /grant:r ('*{0}:(OI)(CI)(M)' -f $SidDoVmix) | Out-Null
  }
  Escrever-Resultado ('{0} pode escrever em {1}' -f $UsuarioVmix, $PastaDeLogs)

  # --- 6. Serviço ----------------------------------------------------------------------------------------------------

  Escrever-Passo 6 ('Serviço {0} pelo NSSM' -f $NomeDoServico)
  if ($null -ne (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    Parar-OServico 'reinstalação'
    Invocar-Conferido 'nssm remove' { & $Nssm remove $NomeDoServico confirm | Out-Null }
    $script:ServicoRemovido = $true
    Esperar-ServicoSumir
    Escrever-Resultado 'o serviço anterior foi removido'
  }
  $parametros = '"{0}" --config "{1}"' -f (Join-Path $Raiz 'api\dist\main.js'), $ArquivoDeConfig
  # O NSSM junta os argumentos com espaço e sem aspas, e o 5.1 não escapa as aspas de dentro de um argumento: os
  # parâmetros vão num argumento só, com as aspas escapadas à mão (\"). O que o NSSM gravou é conferido abaixo.
  Invocar-Conferido 'nssm install' { & $Nssm install $NomeDoServico $node ($parametros -replace '"', '\"') | Out-Null }
  $script:ServicoInstalado = $true
  $ajustesDoServico = @(
    @('AppDirectory', $PastaDeDados),
    @('AppStdout', (Join-Path $PastaDeLogs 'playout.out.log')),
    @('AppStderr', (Join-Path $PastaDeLogs 'playout.err.log')),
    @('AppRotateFiles', '1'),
    @('AppRotateOnline', '1'),
    @('AppRotateBytes', '10485760'),
    @('Start', 'SERVICE_AUTO_START'),
    @('AppExit', 'Default', 'Restart'),
    @('AppRestartDelay', '3000'),
    @('AppEnvironmentExtra', 'NODE_ENV=production')
  )
  foreach ($ajuste in $ajustesDoServico) {
    Invocar-Conferido ('nssm set {0}' -f $ajuste[0]) { & $Nssm set $NomeDoServico @ajuste | Out-Null }
  }
  $gravado = Get-ItemProperty -LiteralPath $ChaveDoServico
  if ($gravado.Application -ne $node -or $gravado.AppParameters -ne $parametros) {
    throw ('o NSSM gravou o serviço diferente do esperado: {0} {1} (esperado {2} {3})' -f $gravado.Application, $gravado.AppParameters, $node, $parametros)
  }
  Escrever-Resultado ('{0} {1}' -f $node, $parametros)
  Escrever-Resultado ('pasta {0}; logs em {1} (rotação a cada 10 MB); reinício em 3 s se cair' -f $PastaDeDados, $PastaDeLogs)
  # Um serviço que não sobe (uma configuração que já existia e não vale, por exemplo) não para o setup: a conferência
  # do fim diz o que falta.
  $global:LASTEXITCODE = 0
  & $Nssm start $NomeDoServico | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Escrever-Linha $true ('serviço {0} instalado e iniciado' -f $NomeDoServico)
  } else {
    Escrever-Linha $false ('o serviço {0} foi instalado, mas não subiu (nssm start: código {1}): veja {2}\playout.err.log; a conferência no fim diz o que falta' -f $NomeDoServico, $LASTEXITCODE, $PastaDeLogs)
  }

  # --- 7. Cópia do script da tarefa ----------------------------------------------------------------------------------

  Escrever-Passo 7 ('Cópia do reabrir-vmix.ps1 e do comum.ps1 para {0}' -f $PastaDeDados)
  foreach ($nomeDoScript in @('reabrir-vmix.ps1', 'comum.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $nomeDoScript) -Destination (Join-Path $PastaDeDados $nomeDoScript) -Force
  }
  Escrever-Resultado 'as tarefas rodam esta cópia, sem depender da pasta do código'

  # --- 8. As duas tarefas --------------------------------------------------------------------------------------------

  Escrever-Passo 8 ('Tarefas {0} e {1} ({2}, interativas)' -f $TarefaReabrir, $TarefaAbrir, $UsuarioVmix)
  Registrar-Tarefa $TarefaReabrir 'Reabrir' 'NTV Playout: fecha e abre de novo o vMix com o preset. Disparada pelo serviço NTV-Playout (sem gatilho).' $null
  Registrar-Tarefa $TarefaAbrir 'Abrir' 'NTV Playout: abre o vMix com o preset no logon, se ele ainda não estiver aberto.' (New-ScheduledTaskTrigger -AtLogOn -User $UsuarioVmix)
  Escrever-Resultado ('{0} sem gatilho (o serviço a dispara); {1} no logon de {2}' -f $TarefaReabrir, $TarefaAbrir, $UsuarioVmix)

  # --- 9. Outros lançadores do vMix ----------------------------------------------------------------------------------

  Escrever-Passo 9 'Outros lançadores do vMix no logon (um lançador só: a tarefa de abrir)'
  $exeDoVmix = Exe-DoVmix
  Ajustar 'os atalhos das pastas Inicializar' {
    # A pasta Inicializar comum e a do usuário do vMix (o perfil vem do SID), como na conferência.
    $pastas = @([Environment]::GetFolderPath('CommonStartup'))
    $perfil = Get-CimInstance -ClassName Win32_UserProfile -Filter ("SID='{0}'" -f $SidDoVmix) | Select-Object -First 1
    if ($null -ne $perfil -and $perfil.LocalPath) {
      $pastas += Join-Path $perfil.LocalPath 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup'
    } else {
      Escrever-Resultado ('{0} ainda não tem perfil nesta máquina: a pasta Inicializar dele não foi olhada' -f $UsuarioVmix)
    }
    $linhasDaOrigem = @()
    if (Test-Path -LiteralPath $OrigemDosAtalhos -PathType Leaf) {
      $linhasDaOrigem = @([System.IO.File]::ReadAllLines($OrigemDosAtalhos, [System.Text.Encoding]::UTF8))
    }
    $shell = New-Object -ComObject WScript.Shell
    $movidos = 0
    foreach ($pasta in $pastas) {
      if (-not (Test-Path -LiteralPath $pasta -PathType Container)) { continue }
      foreach ($arquivo in @(Get-ChildItem -LiteralPath $pasta -File -Force)) {
        if ($arquivo.Extension -ne '.lnk') {
          if (Abre-OVmix $arquivo.FullName $exeDoVmix) {
            Escrever-Linha $false ('{0} (pasta Inicializar) abre o vMix e não é atalho: tire-o de lá à mão' -f $arquivo.FullName)
          }
          continue
        }
        $atalho = $shell.CreateShortcut($arquivo.FullName)
        if (-not (Abre-OVmix ('{0} {1}' -f $atalho.TargetPath, $atalho.Arguments) $exeDoVmix)) { continue }
        # Os já movidos estão em atalhos-antigos, fora das pastas olhadas. Um que voltou para a pasta Inicializar é
        # outro lançador: vai também, com outro nome se o dele já está lá.
        $nome = Nome-Livre $PastaAtalhosAntigos $arquivo.Name
        Move-Item -LiteralPath $arquivo.FullName -Destination (Join-Path $PastaAtalhosAntigos $nome)
        # Uma linha "<arquivo>|<pasta de origem>" por atalho (UTF-8): o desinstalador devolve cada um à sua pasta.
        $linha = '{0}|{1}' -f $nome, $pasta
        if ($linhasDaOrigem -notcontains $linha) {
          [System.IO.File]::AppendAllText($OrigemDosAtalhos, $linha + "`r`n", $Utf8SemBom)
          $linhasDaOrigem += $linha
        }
        Escrever-Linha $true ('movi {0} para {1}\{2} (o desinstalador o devolve)' -f $arquivo.FullName, $PastaAtalhosAntigos, $nome)
        $movidos++
      }
    }
    if ($movidos -eq 0) {
      Escrever-Resultado ('nenhum atalho do {0} nas pastas Inicializar' -f $exeDoVmix)
    }
  }
  Ajustar 'os valores Run e as outras tarefas' {
    # Não mexo: só listo, para tirar à mão.
    $achados = @()
    $chaves = @(
      'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
      'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
    )
    $doUsuario = 'Registry::HKEY_USERS\{0}' -f $SidDoVmix
    if (Test-Path -LiteralPath $doUsuario) {
      $chaves += ('{0}\Software\Microsoft\Windows\CurrentVersion\Run' -f $doUsuario)
    } else {
      Escrever-Resultado 'o Run do usuário do vMix não foi olhado (ele não está logado): a conferência olha quando ele estiver'
    }
    foreach ($chave in $chaves) {
      if (-not (Test-Path -LiteralPath $chave)) { continue }
      $item = Get-Item -LiteralPath $chave
      foreach ($valor in $item.GetValueNames()) {
        if (Abre-OVmix ([string]$item.GetValue($valor)) $exeDoVmix) {
          $achados += ('o valor {0} de {1} abre o vMix no logon: apague-o à mão (regedit)' -f $valor, ($chave -replace '^Registry::', ''))
        }
      }
    }
    foreach ($tarefa in @(Get-ScheduledTask)) {
      if ($tarefa.TaskPath -eq '\' -and @($TarefaAbrir, $TarefaReabrir) -contains $tarefa.TaskName) { continue }
      foreach ($acao in @($tarefa.Actions)) {
        if (Abre-OVmix ('{0} {1}' -f $acao.Execute, $acao.Arguments) $exeDoVmix) {
          $achados += ('a tarefa agendada {0}{1} também abre o vMix: desabilite-a ou apague-a à mão (Agendador de Tarefas)' -f $tarefa.TaskPath, $tarefa.TaskName)
          break
        }
      }
    }
    foreach ($achado in $achados) {
      Escrever-Linha $false $achado
    }
    if ($achados.Count -eq 0) {
      Escrever-Resultado 'nenhum valor Run nem outra tarefa agendada abre o vMix'
    }
  }

  # --- 10. Energia ---------------------------------------------------------------------------------------------------

  Escrever-Passo 10 'Energia na tomada: sem suspender, sem hibernar, vídeo sempre ligado'
  Ajustar 'a energia (powercfg)' {
    foreach ($ajuste in @('standby-timeout-ac', 'hibernate-timeout-ac', 'monitor-timeout-ac')) {
      Invocar-Conferido ('powercfg /change {0} 0' -f $ajuste) { & powercfg.exe /change $ajuste 0 | Out-Null }
    }
    Escrever-Linha $true 'powercfg /change standby-timeout-ac 0, hibernate-timeout-ac 0 e monitor-timeout-ac 0'
  }

  # --- 11. Windows Update --------------------------------------------------------------------------------------------

  Escrever-Passo 11 'Windows Update: não reiniciar sozinho com o usuário logado'
  Ajustar 'a política de reinício do Windows Update' {
    Escrever-Dword 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU' 'NoAutoRebootWithLoggedOnUsers' 1
    Escrever-Linha $true 'NoAutoRebootWithLoggedOnUsers = 1 (HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU)'
    $wu = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate' -Name 'WUServer' -ErrorAction SilentlyContinue
    if ($null -ne $wu -and $wu.WUServer) {
      Escrever-Linha $false 'o Windows Update desta máquina é do domínio (WUServer): o TI pode desfazer o NoAutoRebootWithLoggedOnUsers; combine com ele'
    }
  }

  # --- 12. Janela de erro --------------------------------------------------------------------------------------------

  Escrever-Passo 12 'Sem a janela "parou de funcionar" do Windows (um vMix que quebra fecha e é reaberto)'
  Ajustar 'a janela de erro do Windows' {
    Escrever-Dword 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting' 'DontShowUI' 1
    Escrever-Linha $true 'DontShowUI = 1 (HKLM\SOFTWARE\Microsoft\Windows\Windows Error Reporting)'
  }

  # --- 13. Firewall --------------------------------------------------------------------------------------------------

  Escrever-Passo 13 ("Firewall: regra '{0}' (TCP {1}, perfis Domínio e Privado, só da sub-rede local)" -f $RegraDoFirewall, $Porta)
  Ajustar 'a regra do firewall' {
    $regras = @(Get-NetFirewallRule -DisplayName $RegraDoFirewall -ErrorAction SilentlyContinue)
    if ($regras.Count -eq 0) {
      New-NetFirewallRule -DisplayName $RegraDoFirewall -Direction Inbound -Protocol TCP -LocalPort $Porta -Action Allow -Profile Domain,Private -RemoteAddress LocalSubnet | Out-Null
      Escrever-Linha $true ("regra '{0}' criada" -f $RegraDoFirewall)
    } else {
      Escrever-Linha $true ("a regra '{0}' já existe: não crio outra" -f $RegraDoFirewall)
    }
    # Com a política do domínio ignorando as regras locais, a regra existe e não vale.
    $ignoram = @(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object {
        @('Domain', 'Private') -contains [string]$_.Name -and [string]$_.AllowLocalFirewallRules -eq 'False'
      } | ForEach-Object { [string]$_.Name })
    if ($ignoram.Count -gt 0) {
      Escrever-Linha $false ('a política do domínio ignora as regras locais do firewall (perfil {0}): peça ao TI para liberar a porta TCP {1} vinda da sub-rede local' -f ($ignoram -join ' e '), $Porta)
    }
  }

  # --- 14. Atalhos e conferência -------------------------------------------------------------------------------------

  Escrever-Passo 14 'Atalhos na área de trabalho pública e conferência da instalação'
  & "$PSScriptRoot\criar-atalhos.ps1"
  & "$PSScriptRoot\conferir.ps1" -UsuarioVmix $UsuarioVmix

  Write-Host ''
  Write-Host ('Instalado. Telas: http://localhost:{0} (ou http://{1}:{0} na rede).' -f $Porta, $env:COMPUTERNAME.ToLower()) -ForegroundColor Green
} catch {
  $falha = $_
  Write-Host ''
  if ($script:ServicoParado -and -not $script:ServicoRemovido) {
    try {
      Start-Service -Name $NomeDoServico
      Write-Host ('O serviço {0}, que o setup tinha parado, foi ligado de novo (se o build parou no meio, ele pode não ficar de pé: veja {1}\playout.err.log).' -f $NomeDoServico, $PastaDeLogs) -ForegroundColor Yellow
    } catch {
      Write-Host ('O serviço {0} ficou parado: não consegui ligá-lo de novo ({1}).' -f $NomeDoServico, $_.Exception.Message) -ForegroundColor Yellow
    }
  } elseif ($script:ServicoRemovido -and -not $script:ServicoInstalado) {
    Write-Host ('O serviço {0} foi removido e ainda não foi instalado de novo.' -f $NomeDoServico) -ForegroundColor Yellow
  } elseif ($script:ServicoInstalado) {
    $servico = Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue
    if ($null -ne $servico -and [string]$servico.Status -ne 'Running') {
      Write-Host ('O serviço {0} foi instalado de novo e está {1}.' -f $NomeDoServico, $servico.Status) -ForegroundColor Yellow
    }
  }
  Write-Host ('A instalação parou: {0}' -f $falha.Exception.Message) -ForegroundColor Red
  Write-Host ('    ({0}, linha {1})' -f [System.IO.Path]::GetFileName([string]$falha.InvocationInfo.ScriptName), $falha.InvocationInfo.ScriptLineNumber) -ForegroundColor Red
  Write-Host 'Acerte o que a mensagem diz e rode o setup.ps1 de novo (ele pode rodar por cima).' -ForegroundColor Red
  exit 1
}
exit 0
