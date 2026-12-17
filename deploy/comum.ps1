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

# O arquivo que deixa a pasta snapshots nunca vazia (Ruling R12): o setup.ps1 o cria e o tranca, o conferir.ps1 confere.
# Só texto (sem Join-Path, que confere a unidade): a tarefa do vMix também carrega este arquivo.
$SentinelaDosSnapshots = $PastaDeDados + '\snapshots\.nao-apagar'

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
# Cada ATENÇÃO conta em $script:LinhasDeAtencao do script que chama (como o Parar-OServico marca o ServicoParado; um
# script rodado com & tem a conta dele): o setup.ps1 e o desinstalar.ps1 terminam em amarelo se houve alguma.
function Escrever-Linha($ok, $texto) {
  if ($ok) {
    Write-Host 'OK       ' -ForegroundColor Green -NoNewline
  } else {
    $script:LinhasDeAtencao++
    Write-Host 'ATENÇÃO  ' -ForegroundColor Yellow -NoNewline
  }
  Write-Host $texto
}

# --- A grade no ar (o setup.ps1 e o atualizar.ps1 não derrubam o serviço no meio de uma) ------------------------------

# Um instante (milissegundos desde 1970, como a API manda) em HH:MM de Brasília, qualquer que seja o fuso desta máquina.
# Sem o fuso de Brasília no Windows (não deveria faltar), UTC-3: o Brasil não tem horário de verão desde 2019.
function Hora-DeBrasilia([int64]$epochMs) {
  $utc = (New-Object System.DateTime -ArgumentList 1970, 1, 1, 0, 0, 0, ([System.DateTimeKind]::Utc)).AddMilliseconds($epochMs)
  try {
    $brasilia = [System.TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($utc, 'E. South America Standard Time')
  } catch {
    $brasilia = $utc.AddHours(-3)
  }
  return $brasilia.ToString('HH:mm', [System.Globalization.CultureInfo]::InvariantCulture)
}

# O que o serviço diz da grade agora (GET /api/no-ar). Não lança; devolve:
#   Respondeu    $false se o serviço não respondeu (Erro diz por quê)
#   EmAndamento  $true com a fase preparo ou noAr (antes, encerrada e semGrade não contam)
#   Fase         a fase que veio
#   Ate          o fim da grade em HH:MM de Brasília; $null sem fimDaGrade
function Ler-GradeNoAr([int]$timeoutS = 5) {
  $endereco = 'http://localhost:{0}/api/no-ar' -f $Porta
  $grade = New-Object PSObject -Property @{
    Endereco = $endereco; Respondeu = $false; EmAndamento = $false; Fase = $null; Ate = $null; Erro = $null
  }
  try {
    $situacao = Invoke-RestMethod -Uri $endereco -UseBasicParsing -TimeoutSec $timeoutS
  } catch {
    $grade.Erro = $_.Exception.Message
    return $grade
  }
  $grade.Respondeu = $true
  $grade.Fase = [string]$situacao.fase
  $grade.EmAndamento = @('preparo', 'noAr') -contains $grade.Fase
  if ($null -ne $situacao.fimDaGrade) {
    $grade.Ate = Hora-DeBrasilia ([int64]$situacao.fimDaGrade)
  }
  return $grade
}

# Espera GET /api/saude responder, por até $prazoS segundos (atualizar.ps1 e reiniciar.ps1). Devolve a resposta
# ({ ok, versao }) ou $null.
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

# Para se o serviço diz que há uma grade em andamento (preparo ou no ar), a não ser com $forcar. Um serviço instalado que
# não responde vira ATENÇÃO, e segue (serviço quebrado: é quando mais se precisa instalar ou atualizar); sem o serviço
# instalado, não há grade nenhuma.
function Exigir-SemGradeNoAr([bool]$forcar) {
  if ($null -eq (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    Escrever-Resultado ('o serviço {0} ainda não está instalado: nenhuma grade no ar' -f $NomeDoServico)
    return
  }
  $grade = Ler-GradeNoAr
  if (-not $grade.Respondeu) {
    Escrever-Linha $false ('o serviço não respondeu em {0} ({1}): sigo sem saber se há uma grade no ar' -f $grade.Endereco, $grade.Erro)
    return
  }
  if (-not $grade.EmAndamento) {
    Escrever-Resultado ('nenhuma grade em andamento (fase {0})' -f $grade.Fase)
    return
  }
  $ate = ''
  if ($grade.Ate) { $ate = ' até {0}' -f $grade.Ate }
  if ($forcar) {
    Escrever-Linha $false ('há uma grade em andamento{0}; com -Forcar, sigo (o ar pode piscar)' -f $ate)
    return
  }
  throw ('Há uma grade em andamento{0}: rode de novo depois dela, ou com -Forcar (o ar pode piscar).' -f $ate)
}

# --- Instalar, atualizar e desinstalar (setup.ps1, atualizar.ps1 e desinstalar.ps1) ----------------------------------

# O começo de um passo: "==> [n/total] o que faz". O total é o $TotalDePassos do script que chama.
function Escrever-Passo($numero, $texto) {
  Write-Host ''
  Write-Host ('==> [{0}/{1}] {2}' -f $numero, $TotalDePassos, $texto) -ForegroundColor Cyan
}

# Uma linha do resultado de um passo.
function Escrever-Resultado($texto) {
  Write-Host ('    {0}' -f $texto)
}

# Para o serviço, se ele existe e não está parado. Antes, sem $forcar, confere de novo a grade: uma pode ter começado
# depois da primeira conferência (o download e o build levam minutos). O Stop-Service espera ele parar (o NSSM fecha o
# node antes) e não depende do nssm.exe; o "nssm stop" num serviço já parado sai com erro.
# Marca $script:ServicoParado no script que chama, antes de parar: se ele para no meio (erro ou Ctrl+C), o finally dele
# liga o serviço de volta.
function Parar-OServico($porque, [bool]$forcar) {
  $servico = Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue
  if ($null -eq $servico -or [string]$servico.Status -eq 'Stopped') { return }
  if (-not $forcar) { Exigir-SemGradeNoAr $false }
  Escrever-Resultado ('parando o serviço {0} ({1})' -f $NomeDoServico, $porque)
  $script:ServicoParado = $true
  Stop-Service -Name $NomeDoServico -Force
  Escrever-Resultado 'serviço parado'
}

# O build das telas e da API (npm ci e npm run build) e a troca da pasta web de $PastaDeDados. As telas primeiro, com o
# serviço ainda de pé: o build delas não mexe em nada que ele usa. O npm ci apaga o node_modules da API, e o serviço de
# pé segura o better-sqlite3 dele (o Windows não deixa apagar): daí em diante o serviço fica parado (Parar-OServico), até
# quem chama ligá-lo de novo. Parado, ele também não está servindo a pasta web quando ela é trocada.
function Gerar-TelasEApi($npm, [bool]$forcar) {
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
  Escrever-Resultado 'telas prontas'

  Parar-OServico 'o npm ci da API troca o node_modules que ele usa' $forcar
  Push-Location -LiteralPath (Join-Path $Raiz 'api')
  try {
    Invocar-Conferido 'npm ci (API)' { & $npm ci }
    Invocar-Conferido 'npm run build (API)' { & $npm run build }
  } finally {
    Pop-Location
  }
  Escrever-Resultado 'API pronta'

  # Só os administradores escrevem em web (o setup tranca a pasta de dados): ali não há link para o -Recurse seguir.
  $pastaDaWeb = Join-Path $PastaDeDados 'web'
  if (Test-Path -LiteralPath $pastaDaWeb) {
    Remove-Item -LiteralPath $pastaDaWeb -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $pastaDaWeb | Out-Null
  Get-ChildItem -LiteralPath $dist -Force | Copy-Item -Destination $pastaDaWeb -Recurse -Force
  Escrever-Resultado ('telas copiadas de {0} para {1}' -f $dist, $pastaDaWeb)
}

# Copia o reabrir-vmix.ps1 e este comum.ps1 de deploy\ para $PastaDeDados: as tarefas rodam a cópia, sem depender da
# pasta do código.
function Copiar-ScriptsDaTarefa {
  foreach ($nomeDoScript in @('reabrir-vmix.ps1', 'comum.ps1')) {
    Copy-Item -LiteralPath (Join-Path (Join-Path $Raiz 'deploy') $nomeDoScript) -Destination (Join-Path $PastaDeDados $nomeDoScript) -Force
  }
}

# Depois do "nssm remove", espera o Windows apagar o serviço, por até $prazoS segundos. $false se ele ainda existe: com a
# janela Serviços aberta, ele fica "marcado para remoção".
function Servico-Sumiu([int]$prazoS) {
  $relogio = [System.Diagnostics.Stopwatch]::StartNew()
  while ($null -ne (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    if ($relogio.Elapsed.TotalSeconds -ge $prazoS) { return $false }
    Start-Sleep -Milliseconds 500
  }
  return $true
}

# Os links (junções, links simbólicos) dentro da pasta, sem entrar neles. Ninguém cria um na pasta de dados: um que
# aparece serve para desviar o que o serviço (SYSTEM) escreve, e um icacls /T (ou um Remove-Item -Recurse do 5.1) o
# seguiria até fora da pasta.
function Links-Em($pasta) {
  foreach ($item in @(Get-ChildItem -LiteralPath $pasta -Force)) {
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
      $item.FullName
    } elseif ($item.PSIsContainer) {
      Links-Em $item.FullName
    }
  }
}

# --- Os outros lançadores do vMix no logon (o setup.ps1 move os atalhos; o conferir.ps1 aponta) -----------------------

# As chaves Run da máquina, nas duas vistas do registro (64 e 32 bits).
$ChavesRunDaMaquina = @(
  'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
  'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
)

# O nome do .exe do vMix na configuração (vmix.reabrir.programa); sem configuração legível ou sem o campo, $padrao.
function Exe-DoVmix($arquivoDeConfig, $padrao) {
  try {
    $lida = [System.IO.File]::ReadAllText($arquivoDeConfig, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($lida.vmix.reabrir.programa) {
      return [System.IO.Path]::GetFileName([string]$lida.vmix.reabrir.programa)
    }
  } catch {
    # Configuração que não vale: o conferir-config.js diz o que há com ela.
    $lida = $null
  }
  return $padrao
}

# O caminho ou o comando abre o vMix (o programa ou um preset .vmix)?
function Abre-OVmix($texto, $exe) {
  if (-not $texto) { return $false }
  return [bool]($texto -match ([regex]::Escape($exe) + '|\.vmix\b'))
}

# As pastas Inicializar: a comum e, se a conta tem perfil nesta máquina, a dela (o perfil vem do SID). Chame dentro de
# @(): com uma pasta só, a função a devolve sozinha, não numa lista.
function Pastas-Inicializar($sid) {
  $pastas = @([Environment]::GetFolderPath('CommonStartup'))
  if ($sid) {
    $perfil = Get-CimInstance -ClassName Win32_UserProfile -Filter ("SID='{0}'" -f $sid) | Select-Object -First 1
    if ($null -ne $perfil -and $perfil.LocalPath) {
      $pastas += Join-Path $perfil.LocalPath 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup'
    }
  }
  return $pastas
}

# Os arquivos das pastas que abrem o vMix: um atalho (.lnk) pelo alvo e pelos argumentos, outro arquivo pelo nome.
function Inicializar-QueAbremOVmix($pastas, $exe) {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($pasta in $pastas) {
    if (-not (Test-Path -LiteralPath $pasta -PathType Container)) { continue }
    foreach ($arquivo in @(Get-ChildItem -LiteralPath $pasta -File -Force)) {
      $alvo = $arquivo.FullName
      if ($arquivo.Extension -eq '.lnk') {
        $atalho = $shell.CreateShortcut($arquivo.FullName)
        $alvo = '{0} {1}' -f $atalho.TargetPath, $atalho.Arguments
      }
      if (Abre-OVmix $alvo $exe) { $arquivo }
    }
  }
}

# A chave Run da conta, ou $null se o perfil dela não está carregado (ela não está logada).
function Chave-RunDoUsuario($sid) {
  $doUsuario = 'Registry::HKEY_USERS\{0}' -f $sid
  if (-not (Test-Path -LiteralPath $doUsuario)) { return $null }
  return ('{0}\Software\Microsoft\Windows\CurrentVersion\Run' -f $doUsuario)
}

# Os valores Run das chaves e as outras tarefas agendadas (fora as duas do playout) que abrem o vMix: uma linha por
# achado, com o que fazer à mão. Não muda nada.
function Outros-LancadoresDoVmix($chaves, $exe) {
  foreach ($chave in $chaves) {
    if (-not (Test-Path -LiteralPath $chave)) { continue }
    $item = Get-Item -LiteralPath $chave
    foreach ($valor in $item.GetValueNames()) {
      if (Abre-OVmix ([string]$item.GetValue($valor)) $exe) {
        'o valor {0} de {1} abre o vMix no logon: apague-o à mão (regedit)' -f $valor, ($chave -replace '^Registry::', '')
      }
    }
  }
  foreach ($tarefa in @(Get-ScheduledTask)) {
    if ($tarefa.TaskPath -eq '\' -and @($TarefaAbrir, $TarefaReabrir) -contains $tarefa.TaskName) { continue }
    foreach ($acao in @($tarefa.Actions)) {
      if (Abre-OVmix ('{0} {1}' -f $acao.Execute, $acao.Arguments) $exe) {
        'a tarefa agendada {0}{1} também abre o vMix: desabilite-a ou apague-a à mão (Agendador de Tarefas)' -f $tarefa.TaskPath, $tarefa.TaskName
        break
      }
    }
  }
}

# --- A central de avisos no ambiente do serviço (avisos.ps1, setup.ps1, atualizar.ps1 e conferir.ps1) ----------------

# Onde o NSSM guarda os parâmetros do serviço. O ambiente dele é o valor AppEnvironmentExtra (REG_MULTI_SZ, uma linha
# NOME=valor por variável), que o serviço só lê quando sobe.
$ChaveDoServico = 'HKLM:\SYSTEM\CurrentControlSet\Services\{0}\Parameters' -f $NomeDoServico

# As linhas do ambiente do serviço que são da central de avisos e do proxy: o avisos.ps1 põe e tira só estas, e as
# outras (o NODE_ENV do setup, as postas à mão) ficam. O proxy do http:// nunca entra: as chamadas ao vMix e ao NTV-GC
# são http:// e não podem passar por ele.
$VariaveisDaCentral = @('AVISOS_URL', 'AVISOS_CHAVE', 'AVISOS_AMBIENTE', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_USE_SYSTEM_CA')

# O proxy: http(s)://[usuario:senha@]host:porta, a porta de 1 a 65535. No usuário e na senha (os dois, ou nenhum), só
# o que a URL aceita como está (letras, números e - . _ ~ ! $ & ' ( ) * + , ; =) ou %HH: um %, \, @, :, / ou # solto faz
# o Node do serviço parar na partida, com o proxy (e a senha) no log. O \x27 é a aspa simples. O avisos.ps1 confere as
# respostas com ele (sem ver a caixa); o Proxy-SemSegredo só mostra o host e a porta do que cabe nele.
$FormatoDoProxy = '^https?://((?:[a-z0-9._~!$&\x27()*+,;=-]|%[0-9a-f]{2})+:(?:[a-z0-9._~!$&\x27()*+,;=-]|%[0-9a-f]{2})+@)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?:(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3})/?$'

# As linhas do AppEnvironmentExtra do serviço; nenhuma sem ele (ou sem o serviço). Chame dentro de @(): com uma linha
# só, a função a devolve sozinha, não numa lista. Elas têm a chave da central: nunca as escreva na tela.
function Ler-AmbienteDoServico {
  $item = Get-ItemProperty -LiteralPath $ChaveDoServico -Name AppEnvironmentExtra -ErrorAction SilentlyContinue
  if ($null -eq $item) { return }
  foreach ($linha in @($item.AppEnvironmentExtra)) {
    if ($linha) { [string]$linha }
  }
}

# Grava as linhas no AppEnvironmentExtra do serviço, direto no registro: a chave da central nunca passa por linha de
# comando (um "nssm set" a mostraria a quem lista os processos). Sem linha nenhuma, tira o valor. Vale quando o serviço
# sobe de novo.
function Gravar-AmbienteDoServico([string[]]$linhas) {
  $linhas = @($linhas | Where-Object { $_ })
  if ($linhas.Count -eq 0) {
    Remove-ItemProperty -LiteralPath $ChaveDoServico -Name AppEnvironmentExtra -ErrorAction SilentlyContinue
    return
  }
  Set-ItemProperty -LiteralPath $ChaveDoServico -Name AppEnvironmentExtra -Type MultiString -Value $linhas
}

# O nome da variável de uma linha NOME=valor ('' sem o "=").
function Nome-DaLinha($linha) {
  $igual = ([string]$linha).IndexOf('=')
  if ($igual -le 0) { return '' }
  return ([string]$linha).Substring(0, $igual)
}

# O valor da variável nas linhas NOME=valor (o nome sem ver a caixa, como no Windows), ou $null se ela não está lá.
function Valor-NoAmbiente([string[]]$linhas, $nome) {
  foreach ($linha in @($linhas)) {
    if ((Nome-DaLinha $linha) -eq $nome) {
      return ([string]$linha).Substring($nome.Length + 1)
    }
  }
  return $null
}

# O proxy sem o usuário e a senha: só "host:porta", e só de um texto inteiro no $FormatoDoProxy (sem o esquema, lido
# como http://, como o TI às vezes põe nas variáveis do sistema). Qualquer outro é "ilegível" e não é repetido: um @,
# /, ?, # ou \ solto na senha faria a URL ler um pedaço dela como o host e a porta.
function Proxy-SemSegredo($proxy) {
  $texto = ([string]$proxy).Trim()
  if ($texto.IndexOf('://') -lt 0) { $texto = 'http://' + $texto }
  if (-not [regex]::IsMatch($texto, $FormatoDoProxy, 'IgnoreCase')) {
    return 'ilegível'
  }
  $uri = $null
  if (-not [System.Uri]::TryCreate($texto, [System.UriKind]::Absolute, [ref]$uri) -or -not $uri.Host) {
    return 'ilegível'
  }
  return ('{0}:{1}' -f $uri.Host, $uri.Port)
}

# A central no ambiente do serviço, numa linha, para o setup, o atualizar, o conferir e o avisos: $null sem AVISOS_URL ou
# sem AVISOS_CHAVE (o serviço a deixa desligada); senão o ambiente e, com proxy, o host e a porta dele. Nunca a chave
# nem o usuário e a senha do proxy.
function Resumo-DaCentral([string[]]$linhas) {
  if (-not (Valor-NoAmbiente $linhas 'AVISOS_URL') -or -not (Valor-NoAmbiente $linhas 'AVISOS_CHAVE')) {
    return $null
  }
  $ambiente = ([string](Valor-NoAmbiente $linhas 'AVISOS_AMBIENTE')).Trim()
  if (-not $ambiente) { $ambiente = 'producao' }
  $proxy = Valor-NoAmbiente $linhas 'HTTPS_PROXY'
  if ($proxy) {
    return ('central de avisos configurada ({0}, proxy {1})' -f $ambiente, (Proxy-SemSegredo $proxy))
  }
  return ('central de avisos configurada ({0})' -f $ambiente)
}

# Uma variável das do sistema (as da máquina, que o serviço herda), ou $null.
function Variavel-DaMaquina($nome) {
  return [System.Environment]::GetEnvironmentVariable($nome, [System.EnvironmentVariableTarget]::Machine)
}
