#Requires -RunAsAdministrator
<#
  Põe a central de avisos da NTV (o NTV Avisos) e o proxy da emissora no ambiente do serviço do NTV Playout, ou os
  tira, e reinicia o serviço para ele os ler. Normalmente quem chama é o avisos.bat, que se eleva sozinho.

    powershell -ExecutionPolicy Bypass -File avisos.ps1 [-Desligar] [-Forcar]

  -Desligar  tira do serviço a central e o proxy: os avisos ficam só no log e no registro
  -Forcar    reinicia sem perguntar, mesmo com uma grade em andamento

  Passos:
    1. confere o serviço instalado e a grade (GET /api/no-ar); com uma em andamento (preparo ou no ar), pergunta antes
       de seguir, a não ser com -Forcar (como o reiniciar.ps1)
    2. pergunta o endereço da central, a chave do projeto (sem mostrar o que se digita), se esta é a máquina do ar ou
       uma de teste, e o proxy (mostra o do Windows e o HTTPS_PROXY da máquina); com -Desligar, nada
    3. confere que o Node do serviço sobe com o ambiente novo (um "node -e 0" com ele) e só então grava no ambiente do
       serviço (o AppEnvironmentExtra do NSSM), direto no registro, sem mexer nas outras linhas; se o Node não sobe,
       não grava nada
    4. para o serviço e liga de novo, e espera GET /api/saude responder (até 60 s); se ele não responde, volta o
       ambiente de antes, liga de novo e espera de novo: o avisos nunca deixa o serviço do ar caindo
    5. espera (até 15 s) o primeiro pedido do serviço à central e mostra como ele terminou (GET /api/servicos)

  Enter vazio mantém o que o serviço já tem (o endereço, a chave, o ambiente, o proxy); sem nada, o endereço padrão,
  producao e nenhum proxy.

  A chave e a senha do proxy nunca passam por linha de comando, nunca aparecem na tela e não vão a arquivo nem a
  transcrição: só ao registro do serviço. A chave de registro não é trancada (a mesma exposição da configuração, que o
  usuário do vMix lê).

  Do proxy, só o HTTPS_PROXY: as chamadas ao vMix e ao NTV-GC são http:// e não podem passar por ele. O Node só segue o
  proxy com NODE_USE_ENV_PROXY=1 (Node 24 ou mais novo) e aceita os certificados do Windows com NODE_USE_SYSTEM_CA=1
  (24.6 ou mais novo). Um proxy que só aceita o login do Windows (NTLM, Kerberos) o Node não atravessa: o TI libera o
  endereço da central para esta máquina.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
param([switch]$Desligar, [switch]$Forcar)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"
# O finally do fim liga o serviço de volta pelo ServiceController do .NET (num Ctrl+C, comandos não rodam mais).
Add-Type -AssemblyName System.ServiceProcess
# A barra de progresso deixa o Invoke-RestMethod do 5.1 mais lento.
$ProgressPreference = 'SilentlyContinue'

$TotalDePassos = 5
$EsperaPelaSaudeS = 60
$EsperaPelaCentralS = 15
$UrlPadrao = 'https://avisos.ntv.tv.br'
# O endereço da central: http(s)://host[:porta], a porta de 1 a 65535, sem caminho e sem espaço (a conferência não vê
# a caixa). Um endereço malformado deixaria o ponto Avisos em "sem resposta" para sempre.
$FormatoDaUrl = '^https?://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?/?$'
# O proxy: http(s)://[usuario:senha@]host:porta, a porta de 1 a 65535. No usuário e na senha (os dois, ou nenhum), só
# o que a URL aceita como está (letras, números e - . _ ~ ! $ & ' ( ) * + , ; =) ou %HH: um %, \, @, :, / ou # solto faz
# o Node do serviço parar na partida, com o proxy (e a senha) no log. O \x27 é a aspa simples.
$FormatoDoProxy = '^https?://((?:[a-z0-9._~!$&\x27()*+,;=-]|%[0-9a-f]{2})+:(?:[a-z0-9._~!$&\x27()*+,;=-]|%[0-9a-f]{2})+@)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?:(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3})/?$'
# O NODE_USE_ENV_PROXY é do Node 24.0 em diante; o NODE_USE_SYSTEM_CA, do 24.6.
$NodeParaOProxy = [version]'24.6'

# O ServicoParado diz que o avisos parou o serviço; o Concluido, que o finally não tem mais o que ligar; o
# ReinicioConfirmado, que já se respondeu S à pergunta da grade (ou veio -Forcar).
$script:ServicoParado = $false
$script:Concluido = $false
$script:ReinicioConfirmado = $false
$script:LinhasDeAtencao = 0
$codigoDeSaida = 0

# O texto de um SecureString, só para gravá-lo no registro: o BSTR com a cópia é zerado e solto logo em seguida.
function Texto-DoSeguro([System.Security.SecureString]$seguro) {
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
  try {
    return [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

# Pergunta até a resposta caber no $formato (sem ver a caixa); Enter vazio devolve $padrao. Uma resposta recusada não
# volta à tela. Sem -match, que guardaria a resposta no $Matches.
function Perguntar($pergunta, $padrao, $formato, $exemplo) {
  while ($true) {
    $resposta = ([string](Read-Host -Prompt $pergunta)).Trim()
    if (-not $resposta) { return $padrao }
    if ([regex]::IsMatch($resposta, $formato, 'IgnoreCase')) { return $resposta }
    Write-Host ('    não entendi: escreva como {0}' -f $exemplo) -ForegroundColor Yellow
  }
}

# Com uma grade em andamento, pergunta antes de reiniciar, como o reiniciar.ps1: $true para seguir. Sem resposta do
# serviço, ou com -Forcar, ATENÇÃO e segue.
function Pode-Reiniciar {
  $grade = Ler-GradeNoAr
  if (-not $grade.Respondeu) {
    Escrever-Linha $false ('o serviço não respondeu em {0} ({1}): sigo assim mesmo' -f $grade.Endereco, $grade.Erro)
    return $true
  }
  if (-not $grade.EmAndamento) {
    Escrever-Resultado ('nenhuma grade em andamento (fase {0})' -f $grade.Fase)
    return $true
  }
  $ate = ''
  if ($grade.Ate) { $ate = ' até {0}' -f $grade.Ate }
  if ($Forcar) {
    $script:ReinicioConfirmado = $true
    Escrever-Linha $false ('há uma grade em andamento{0}; com -Forcar, sigo sem perguntar' -f $ate)
    return $true
  }
  Write-Host ''
  Write-Host ('Há uma grade em andamento{0}.' -f $ate) -ForegroundColor Yellow
  Write-Host 'Para ler a central, o serviço reinicia: ele retoma a grade de onde parou, mas enquanto volta (alguns' -ForegroundColor Yellow
  Write-Host 'segundos) nada comanda o vMix, e os relatos à central que esperam reenvio se perdem.' -ForegroundColor Yellow
  $resposta = Read-Host -Prompt 'Seguir mesmo assim? Digite S e aperte Enter (qualquer outra resposta cancela)'
  if (([string]$resposta).Trim().ToUpperInvariant() -ne 'S') { return $false }
  $script:ReinicioConfirmado = $true
  Escrever-Resultado ('há uma grade em andamento{0}; sigo porque você confirmou' -f $ate)
  return $true
}

# Sai sem ter mudado nada no serviço.
function Cancelar {
  $script:Concluido = $true
  Write-Host ''
  Write-Host 'Cancelado: nada mudou no serviço.' -ForegroundColor Green
  exit 0
}

# O Node que o serviço roda (o Application do NSSM; sem ele, o node do PATH), ou $null.
function Node-DoServico {
  $parametros = Get-ItemProperty -LiteralPath $ChaveDoServico -Name Application -ErrorAction SilentlyContinue
  if ($null -ne $parametros -and $parametros.Application) { return [string]$parametros.Application }
  $comando = Get-Command -Name 'node' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -ne $comando) { return $comando.Path }
  return $null
}

# O Node do serviço sobe com estas linhas no ambiente? Roda "node -e 0" com o ambiente que o serviço teria: o deste
# processo (o HTTP_PROXY das variáveis do sistema vem junto, como no serviço), as variáveis da central como as linhas
# dizem (sem a linha, a das variáveis do sistema, que o serviço herdaria) e as outras linhas por cima. Um proxy que o
# Node não lê o faz sair com erro antes de rodar qualquer coisa: no serviço, ele cairia e voltaria a cada 3 s. Os
# valores vão só no ambiente do processo filho (este processo não muda); a saída dele, que pode repetir o proxy com a
# senha, é lida e jogada fora. Devolve 'sobe', ou por que não: 'sem node' (nem o Application do NSSM nem o node do
# PATH), 'não roda' (o programa não abre), 'demora' (não terminou em 30 s) ou 'erro' (saiu com um código diferente de 0).
function Partida-DoNode([string[]]$linhas) {
  $node = Node-DoServico
  if (-not $node) { return 'sem node' }
  $inicio = New-Object System.Diagnostics.ProcessStartInfo
  $inicio.FileName = $node
  $inicio.Arguments = '-e 0'
  $inicio.UseShellExecute = $false
  $inicio.CreateNoWindow = $true
  $inicio.RedirectStandardOutput = $true
  $inicio.RedirectStandardError = $true
  $ambiente = $inicio.EnvironmentVariables
  foreach ($nome in $VariaveisDaCentral) {
    $valor = Valor-NoAmbiente $linhas $nome
    if ($null -eq $valor) { $valor = Variavel-DaMaquina $nome }
    if ($null -eq $valor) {
      $ambiente.Remove($nome)
    } else {
      $ambiente[$nome] = [string]$valor
    }
  }
  foreach ($linha in @($linhas)) {
    $nome = Nome-DaLinha $linha
    if ($nome -and $VariaveisDaCentral -notcontains $nome) {
      $ambiente[$nome] = ([string]$linha).Substring($nome.Length + 1)
    }
  }
  try {
    $processo = [System.Diagnostics.Process]::Start($inicio)
  } catch {
    return 'não roda'
  }
  try {
    # Lidas até o fim (para o Node não travar com a saída cheia) e jogadas fora.
    [void]$processo.StandardOutput.ReadToEndAsync()
    [void]$processo.StandardError.ReadToEndAsync()
    if (-not $processo.WaitForExit(30000)) {
      $processo.Kill()
      return 'demora'
    }
    if ($processo.ExitCode -eq 0) { return 'sobe' }
    return 'erro'
  } catch {
    return 'não roda'
  } finally {
    $processo.Dispose()
  }
}

# A versão do Node que o serviço roda, ou $null se não deu para ver.
function Versao-DoNodeDoServico {
  $node = Node-DoServico
  if (-not $node) { return $null }
  try {
    $texto = (@(& $node -p 'process.versions.node') -join '').Trim()
  } catch {
    return $null
  }
  $versao = $null
  if (-not [version]::TryParse(($texto -replace '-.*$', ''), [ref]$versao)) { return $null }
  return $versao
}

# Para o serviço (se não está parado) e liga de novo: ele só lê o ambiente quando sobe. Marca o ServicoParado antes de
# parar: se o avisos para no meio, o finally o liga de volta.
function Reiniciar-OServico {
  if ([string](Get-Service -Name $NomeDoServico).Status -ne 'Stopped') {
    $script:ServicoParado = $true
    # O Stop-Service espera ele parar (o NSSM fecha o node antes).
    Stop-Service -Name $NomeDoServico -Force
    Escrever-Resultado 'serviço parado'
  } else {
    Escrever-Resultado 'o serviço já estava parado'
  }
  Start-Service -Name $NomeDoServico
  Escrever-Resultado ('serviço {0} ligado' -f $NomeDoServico)
}

# O estado da central no serviço (GET /api/servicos: avisos { ok, texto, motivo }), esperando até $prazoS segundos que
# ele deixe de ser "aguardando" (o primeiro sinal de vida sai assim que o serviço sobe, com prazo de 3 s). Devolve o
# último lido, ou $null se o serviço não respondeu.
function Esperar-Central([int]$prazoS) {
  $endereco = 'http://localhost:{0}/api/servicos' -f $Porta
  $relogio = [System.Diagnostics.Stopwatch]::StartNew()
  $avisos = $null
  while ($true) {
    try {
      $lido = (Invoke-RestMethod -Uri $endereco -UseBasicParsing -TimeoutSec 10).avisos
      if ($null -ne $lido) { $avisos = $lido }
    } catch {
      # O serviço acabou de subir: tenta de novo até o prazo.
      $lido = $null
    }
    if ($null -ne $avisos -and [string]$avisos.texto -ne 'aguardando') { return $avisos }
    if ($relogio.Elapsed.TotalSeconds -ge $prazoS) { return $avisos }
    Start-Sleep -Seconds 1
  }
}

try {
  # --- 1. Serviço e grade --------------------------------------------------------------------------------------------

  Escrever-Passo 1 'O serviço instalado e a grade em andamento'
  if ($null -eq (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    throw ('o serviço {0} não está instalado nesta máquina: instale com o setup.ps1 (veja deploy\README.md)' -f $NomeDoServico)
  }
  if (-not (Pode-Reiniciar)) { Cancelar }

  # --- 2. Perguntas --------------------------------------------------------------------------------------------------

  Escrever-Passo 2 'O endereço, a chave, o ambiente e o proxy da central de avisos'
  $linhasAtuais = @(Ler-AmbienteDoServico)
  $resumoAtual = Resumo-DaCentral $linhasAtuais
  if ($resumoAtual) {
    Escrever-Resultado ('hoje: {0}' -f $resumoAtual)
  } else {
    Escrever-Resultado 'hoje: sem a central de avisos (os avisos ficam só no log)'
  }

  $url = $null
  $chaveDoProjeto = $null
  $ambiente = $null
  $proxy = $null
  if ($Desligar) {
    Escrever-Resultado 'com -Desligar: nada a perguntar (a central e o proxy saem do ambiente do serviço)'
  } else {
    Write-Host ''
    $urlAtual = [string](Valor-NoAmbiente $linhasAtuais 'AVISOS_URL')
    if (-not [regex]::IsMatch($urlAtual, $FormatoDaUrl, 'IgnoreCase')) { $urlAtual = $UrlPadrao }
    $url = (Perguntar ('Endereço da central (Enter = {0})' -f $urlAtual) $urlAtual $FormatoDaUrl 'https://avisos.ntv.tv.br').TrimEnd('/')

    $temChave = [bool](Valor-NoAmbiente $linhasAtuais 'AVISOS_CHAVE')
    $perguntaDaChave = 'Chave do projeto na central (começa com ntv_; não aparece enquanto você digita ou cola)'
    if ($temChave) {
      $perguntaDaChave = 'Chave do projeto na central (começa com ntv_; não aparece enquanto você digita ou cola; Enter mantém a atual)'
    }
    while ($null -eq $chaveDoProjeto) {
      $seguro = Read-Host -Prompt $perguntaDaChave -AsSecureString
      if ($seguro.Length -eq 0) {
        if ($temChave) {
          $chaveDoProjeto = Valor-NoAmbiente $linhasAtuais 'AVISOS_CHAVE'
          Escrever-Resultado 'a chave fica a atual'
        } else {
          Write-Host '    a chave é obrigatória: copie-a do projeto playout na central e cole aqui' -ForegroundColor Yellow
        }
        continue
      }
      $digitada = (Texto-DoSeguro $seguro).Trim()
      if ([regex]::IsMatch($digitada, '^ntv_\S+$')) {
        $chaveDoProjeto = $digitada
      } else {
        Write-Host '    a chave do projeto começa com ntv_ e não tem espaço: confira e digite de novo' -ForegroundColor Yellow
      }
      $digitada = $null
    }
    $seguro = $null

    $ambienteAtual = ([string](Valor-NoAmbiente $linhasAtuais 'AVISOS_AMBIENTE')).Trim().ToLowerInvariant()
    if (@('producao', 'teste') -notcontains $ambienteAtual) { $ambienteAtual = 'producao' }
    $ambiente = (Perguntar ('Esta é a máquina do ar (producao) ou uma de teste (teste)? Enter = {0}' -f $ambienteAtual) $ambienteAtual '^(producao|teste)$' 'producao ou teste').ToLowerInvariant()

    # O proxy: o do Windows (WinHTTP) e o das variáveis do sistema são só sugestão; o do navegador pode ser outro.
    Write-Host ''
    Write-Host '    O proxy desta máquina para a internet, se ela sai por um (na dúvida, pergunte ao TI):'
    try {
      foreach ($linhaDoNetsh in @(& netsh.exe winhttp show proxy)) {
        if (([string]$linhaDoNetsh).Trim()) { Write-Host ('      netsh winhttp: {0}' -f ([string]$linhaDoNetsh).Trim()) }
      }
    } catch {
      Write-Host '      netsh winhttp: não deu para ler'
    }
    $httpsDaMaquina = Variavel-DaMaquina 'HTTPS_PROXY'
    if ($httpsDaMaquina) { Write-Host ('      HTTPS_PROXY das variáveis do sistema: {0}' -f (Proxy-SemSegredo $httpsDaMaquina)) }
    # Um proxy que o serviço tem e não está no formato (posto à mão, ou por uma versão anterior) não é mantido com Enter.
    $proxyAtual = Valor-NoAmbiente $linhasAtuais 'HTTPS_PROXY'
    if ($proxyAtual -and -not [regex]::IsMatch([string]$proxyAtual, $FormatoDoProxy, 'IgnoreCase')) {
      Escrever-Linha $false ('o proxy que o serviço tem hoje ({0}) não está no formato http://host:porta: responda o proxy de novo' -f (Proxy-SemSegredo $proxyAtual))
      $proxyAtual = $null
    }
    if ($proxyAtual) {
      Write-Host ('      o do serviço hoje: {0}' -f (Proxy-SemSegredo $proxyAtual))
      $perguntaDoProxy = 'Proxy (http://host:porta; Enter mantém o do serviço; nenhum = sem proxy)'
    } else {
      $perguntaDoProxy = 'Proxy (http://host:porta; Enter = sem proxy)'
    }
    while ($true) {
      $resposta = ([string](Read-Host -Prompt $perguntaDoProxy)).Trim()
      if (-not $resposta) { $proxy = $proxyAtual; break }
      if ($resposta -eq 'nenhum') { $proxy = $null; break }
      $partesDoProxy = $null
      $vale = [regex]::IsMatch($resposta, $FormatoDoProxy, 'IgnoreCase')
      if ($vale) { $vale = [System.Uri]::TryCreate($resposta, [System.UriKind]::Absolute, [ref]$partesDoProxy) }
      if (-not $vale) {
        Write-Host '    não entendi: escreva como http://proxy.emissora:3128 (o endereço e a porta, de 1 a 65535), ou nenhum; o usuário e a senha, se ele pede, vêm nas perguntas seguintes' -ForegroundColor Yellow
        continue
      }
      $proxy = $resposta.TrimEnd('/')
      $resposta = $null
      # Sem usuário na resposta, pergunta se ele pede um. A senha é lida como a chave, sem aparecer, e os dois vão na
      # URL do proxy codificados (%XX): um DOMINIO\usuario ou uma senha com % ou @ servem como são.
      if (-not $proxy.Contains('@')) {
        $usuarioDoProxy = Perguntar 'Usuário do proxy, se ele pede um (Enter = não pede)' '' '^[^\s:@/?#]+$' 'o nome do usuário, sem espaço (por exemplo DOMINIO\usuario)'
        if ($usuarioDoProxy) {
          $senhaDoProxy = ''
          while (-not $senhaDoProxy) {
            $senhaDoProxy = Texto-DoSeguro (Read-Host -Prompt 'Senha do proxy (não aparece enquanto você digita)' -AsSecureString)
            if ($senhaDoProxy) { continue }
            Write-Host '    a senha não pode ficar vazia: digite de novo' -ForegroundColor Yellow
          }
          $proxy = '{0}://{1}:{2}@{3}:{4}' -f $partesDoProxy.Scheme, [System.Uri]::EscapeDataString($usuarioDoProxy), [System.Uri]::EscapeDataString($senhaDoProxy), $partesDoProxy.Host, $partesDoProxy.Port
          $senhaDoProxy = $null
          if (-not [regex]::IsMatch($proxy, $FormatoDoProxy, 'IgnoreCase')) {
            throw 'não consegui montar a URL do proxy com o usuário e a senha: rode de novo e responda o proxy inteiro (http://usuario:senha@host:porta, com os caracteres especiais em %XX)'
          }
        }
      }
      break
    }
    $resposta = $null

    if ($proxy) {
      $versaoDoNode = Versao-DoNodeDoServico
      if ($null -eq $versaoDoNode) {
        Escrever-Linha $false 'não deu para ver a versão do Node do serviço: com o proxy, ele precisa ser o 24.6 ou mais novo'
      } elseif ($versaoDoNode -lt $NodeParaOProxy) {
        Escrever-Linha $false ('o Node do serviço é o {0}: com o proxy, ele precisa ser o 24.6 ou mais novo (o NODE_USE_ENV_PROXY é do 24, o NODE_USE_SYSTEM_CA do 24.6), senão a central não é alcançada; atualize o Node (o mesmo do NTV-GC) e rode de novo' -f $versaoDoNode)
      } else {
        Escrever-Resultado ('Node {0} no serviço: segue o proxy e aceita os certificados do Windows' -f $versaoDoNode)
      }
    }
  }

  # O serviço herda as variáveis do sistema; o HTTP_PROXY não pode chegar a ele.
  $httpDaMaquina = Variavel-DaMaquina 'HTTP_PROXY'
  if ($httpDaMaquina) {
    Escrever-Linha $false ('a máquina tem HTTP_PROXY ({0}) nas variáveis do sistema, e o serviço a herda: com o proxy ligado, os pedidos http:// do playout que não são para localhost ou 127.0.0.1 iriam para ele; peça ao TI para tirá-la' -f (Proxy-SemSegredo $httpDaMaquina))
  }
  $httpsDaMaquina = Variavel-DaMaquina 'HTTPS_PROXY'
  if ($httpsDaMaquina) {
    Escrever-Linha $false ('a máquina tem HTTPS_PROXY ({0}) nas variáveis do sistema, e o serviço a herda quando não tem um proxy dele (sem o NODE_USE_ENV_PROXY, o Node o ignora): confira com o TI' -f (Proxy-SemSegredo $httpsDaMaquina))
  }
  if (Valor-NoAmbiente $linhasAtuais 'HTTP_PROXY') {
    Escrever-Linha $false ('o ambiente do serviço tem HTTP_PROXY (posto à mão): os pedidos http:// do playout que não são para localhost iriam para o proxy; tire a linha com o regedit ({0}, valor AppEnvironmentExtra)' -f ($ChaveDoServico -replace '^HKLM:', 'HKLM'))
  }

  # --- 3. Gravar -----------------------------------------------------------------------------------------------------

  Escrever-Passo 3 'Gravar no ambiente do serviço (o AppEnvironmentExtra do NSSM, direto no registro)'
  # As perguntas levam tempo, e uma grade pode ter começado nesse meio-tempo: antes de gravar, confere de novo.
  if (-not $script:ReinicioConfirmado -and (Ler-GradeNoAr).EmAndamento) {
    if (-not (Pode-Reiniciar)) { Cancelar }
  }
  # As linhas que não são da central ficam (o NODE_ENV do setup, as postas à mão); as da central saem e, sem -Desligar,
  # entram de novo com as respostas.
  $linhas = @($linhasAtuais | Where-Object { $VariaveisDaCentral -notcontains (Nome-DaLinha $_) })
  if (-not $Desligar) {
    $linhas += 'AVISOS_URL=' + $url
    $linhas += 'AVISOS_CHAVE=' + $chaveDoProjeto
    $linhas += 'AVISOS_AMBIENTE=' + $ambiente
    $linhas += 'NODE_USE_SYSTEM_CA=1'
    if ($proxy) {
      $linhas += 'HTTPS_PROXY=' + $proxy
      $linhas += 'NO_PROXY=localhost,127.0.0.1'
      $linhas += 'NODE_USE_ENV_PROXY=1'
    }
  }
  # O serviço do ar nunca grava um ambiente com que o Node dele não sobe. Os textos são fixos: nada da saída do Node.
  $partida = Partida-DoNode $linhas
  if ($partida -eq 'sem node') {
    throw ('não achei o Node do serviço (nem o Application do NSSM em {0}, nem node no PATH), e nada foi gravado: o serviço segue como estava. Confira a instalação com deploy\conferir.ps1' -f ($ChaveDoServico -replace '^HKLM:', 'HKLM'))
  } elseif ($partida -eq 'não roda') {
    throw 'o programa do Node do serviço (o Application do NSSM) não abriu, e nada foi gravado: o serviço segue como estava. Confira a instalação com deploy\conferir.ps1'
  } elseif ($partida -eq 'demora') {
    throw 'o Node do serviço não terminou um "node -e 0" em 30 s, e nada foi gravado: o serviço segue como estava. Rode de novo; se repetir, veja com o TI o que segura a máquina (antivírus, disco)'
  } elseif ($partida -ne 'sobe') {
    throw 'o Node do serviço não sobe com esta configuração, e nada foi gravado: o serviço segue como estava. A causa provável é o proxy respondido, ou o HTTP_PROXY das variáveis do sistema (que o serviço herda) fora do formato http://host:porta; confira os dois (com o TI) e rode de novo'
  }
  Escrever-Resultado 'o Node do serviço sobe com o ambiente novo (node -e 0)'
  Gravar-AmbienteDoServico $linhas
  $chaveDoProjeto = $null
  $proxy = $null
  $resumoNovo = Resumo-DaCentral $linhas
  $nomes = (@($linhas | ForEach-Object { Nome-DaLinha $_ })) -join ', '
  $linhas = $null
  if ($resumoNovo) {
    Escrever-Linha $true $resumoNovo
  } else {
    Escrever-Resultado 'a central de avisos e o proxy saíram do ambiente do serviço'
  }
  Escrever-Resultado ('o ambiente do serviço agora: {0} (as linhas que não são da central ficaram como estavam)' -f $nomes)

  # --- 4. Reiniciar --------------------------------------------------------------------------------------------------

  Escrever-Passo 4 ('Parar e ligar o serviço {0}, para ele ler o ambiente novo (GET /api/saude, até {1} s)' -f $NomeDoServico, $EsperaPelaSaudeS)
  # Um Stop-Service ou Start-Service que falha depois de gravar vale como o serviço que não responde: o ambiente de antes
  # volta do mesmo jeito.
  $saude = $null
  $falhaAoReiniciar = $null
  try {
    Reiniciar-OServico
    $script:Concluido = $true
    $saude = Esperar-Saude $EsperaPelaSaudeS
  } catch {
    $falhaAoReiniciar = $_.Exception.Message
  }
  # A volta: $tentouVoltar, se ela foi preciso; $voltouOAmbiente, se o de antes foi gravado; $respondeuComOAntigo, se o
  # serviço respondeu com ele. A última linha do avisos diz qual dos três aconteceu.
  $tentouVoltar = $false
  $voltouOAmbiente = $false
  $respondeuComOAntigo = $false
  if ($null -ne $saude) {
    Escrever-Linha $true ('o serviço responde: versão {0}' -f $saude.versao)
  } else {
    # O avisos nunca deixa o serviço do ar caindo: o ambiente de antes volta, e o serviço é ligado de novo com ele.
    $codigoDeSaida = 1
    $tentouVoltar = $true
    if ($null -ne $falhaAoReiniciar) {
      Escrever-Linha $false ('não consegui parar e ligar o serviço com o ambiente novo ({0}): volto o ambiente de antes, e a configuração da central não foi aplicada' -f $falhaAoReiniciar)
    } else {
      Escrever-Linha $false ('o serviço não respondeu em {0} s com o ambiente novo: volto o ambiente de antes, e a configuração da central não foi aplicada' -f $EsperaPelaSaudeS)
    }
    try {
      $script:Concluido = $false
      Gravar-AmbienteDoServico $linhasAtuais
      $voltouOAmbiente = $true
      Escrever-Resultado 'o ambiente de antes voltou ao registro'
      Reiniciar-OServico
      $script:Concluido = $true
      $saude = Esperar-Saude $EsperaPelaSaudeS
      if ($null -ne $saude) {
        $respondeuComOAntigo = $true
        Escrever-Linha $true ('com o ambiente de antes, o serviço responde: versão {0}' -f $saude.versao)
      } else {
        Escrever-Linha $false ('nem com o ambiente de antes o serviço respondeu em {0} s: veja {1}\logs\playout.err.log e rode deploy\conferir.ps1' -f $EsperaPelaSaudeS, $PastaDeDados)
      }
    } catch {
      if ($voltouOAmbiente) {
        Escrever-Linha $false ('o ambiente de antes voltou, mas não consegui parar e ligar o serviço com ele ({0}): ligue-o em services.msc e rode deploy\conferir.ps1' -f $_.Exception.Message)
      } else {
        Escrever-Linha $false ('não consegui voltar o ambiente de antes ({0}): o registro ainda tem o ambiente novo' -f $_.Exception.Message)
      }
    }
  }

  # --- 5. A central --------------------------------------------------------------------------------------------------

  Escrever-Passo 5 ('A resposta da central (GET /api/servicos, até {0} s)' -f $EsperaPelaCentralS)
  if ($tentouVoltar) {
    Escrever-Resultado 'pulado: o ambiente novo não foi aplicado'
  } else {
    $avisos = Esperar-Central $EsperaPelaCentralS
    if ($null -eq $avisos) {
      $codigoDeSaida = 1
      Escrever-Linha $false 'o serviço não disse como está a central (GET /api/servicos): veja o ponto Avisos da tela No ar daqui a um minuto, ou rode deploy\conferir.ps1'
    } elseif ($Desligar) {
      if ([string]$avisos.texto -eq 'desligada') {
        Escrever-Linha $true 'central de avisos desligada: os avisos ficam só no log e no registro'
      } else {
        $codigoDeSaida = 1
        Escrever-Linha $false ('o serviço ainda diz "{0}" da central, e não "desligada": veja os logs do serviço em {1}\logs' -f $avisos.texto, $PastaDeDados)
      }
    } elseif ($avisos.ok -eq $true) {
      Escrever-Linha $true ('central de avisos: {0} (o sinal de vida chegou a ela)' -f $avisos.texto)
    } elseif ([string]$avisos.texto -eq 'aguardando') {
      Escrever-Linha $false ('central de avisos: ainda aguardando depois de {0} s (nenhum pedido a ela terminou): veja o ponto Avisos da tela No ar daqui a um minuto, ou rode deploy\conferir.ps1' -f $EsperaPelaCentralS)
    } else {
      $codigoDeSaida = 1
      Escrever-Linha $false ('central de avisos: {0} ({1})' -f $avisos.texto, $avisos.motivo)
      if ([string]$avisos.texto -like 'sem resposta*') {
        $uriDaCentral = $null
        $nomeDaCentral = 'o endereço da central'
        if ([System.Uri]::TryCreate($url, [System.UriKind]::Absolute, [ref]$uriDaCentral)) { $nomeDaCentral = $uriDaCentral.Host }
        Write-Host '         Confira o proxy (o endereço e a porta), se esta máquina sai por um. Um proxy que só aceita o login'
        Write-Host ('         do Windows (NTLM, Kerberos) o Node não atravessa: peça ao TI para liberar {0} para esta máquina.' -f $nomeDaCentral)
        Write-Host '         Um proxy que abre o HTTPS com um certificado da emissora pede o Node 24.6 ou mais novo.'
        Write-Host ('         O motivo de cada pedido que falhou fica nos logs do serviço, em {0}\logs.' -f $PastaDeDados)
      }
    }
  }

  Write-Host ''
  if ($tentouVoltar -and -not $voltouOAmbiente) {
    Write-Host 'O serviço ficou com a configuração nova da central no ambiente, e não respondeu com ela. Num PowerShell como administrador, rode deploy\avisos.ps1 -Desligar, que tira a central e o proxy do serviço e o liga de novo; se o registro não deixar, tire com o regedit as linhas da central (AVISOS_*, HTTPS_PROXY, NO_PROXY, NODE_USE_*) do valor AppEnvironmentExtra e ligue o serviço em services.msc.' -ForegroundColor Red
    Write-Host ('    (a chave do serviço: {0})' -f ($ChaveDoServico -replace '^HKLM:', 'HKLM')) -ForegroundColor Red
  } elseif ($tentouVoltar -and -not $respondeuComOAntigo) {
    Write-Host 'O ambiente de antes voltou, mas o serviço não respondeu nem com ele: veja as linhas ATENÇÃO acima, ligue o serviço em services.msc se ele estiver parado e rode deploy\conferir.ps1.' -ForegroundColor Red
  } elseif ($tentouVoltar) {
    Write-Host 'Nada mudou: o serviço voltou ao ambiente de antes, sem a configuração nova da central. Veja as linhas ATENÇÃO acima.' -ForegroundColor Yellow
  } elseif ($codigoDeSaida -ne 0) {
    Write-Host 'Gravado, mas a central não respondeu como devia: veja as linhas ATENÇÃO acima.' -ForegroundColor Yellow
  } elseif ($script:LinhasDeAtencao -gt 0) {
    Write-Host 'Gravado, com atenção (veja acima).' -ForegroundColor Yellow
  } else {
    Write-Host 'Pronto.' -ForegroundColor Green
  }
} catch {
  $codigoDeSaida = 1
  Write-Host ''
  Write-Host ('A configuração da central parou: {0}' -f $_.Exception.Message) -ForegroundColor Red
  Write-Host ('    ({0}, linha {1})' -f [System.IO.Path]::GetFileName([string]$_.InvocationInfo.ScriptName), $_.InvocationInfo.ScriptLineNumber) -ForegroundColor Red
  Write-Host 'Acerte o que a mensagem diz e rode de novo: deploy\avisos.bat ou, num PowerShell como administrador,' -ForegroundColor Red
  Write-Host ('    powershell -ExecutionPolicy Bypass -File "{0}" [-Desligar] [-Forcar]' -f (Join-Path $PSScriptRoot 'avisos.ps1')) -ForegroundColor Red
} finally {
  # Também no Ctrl+C, que o catch não vê. Num Ctrl+C, o PowerShell não roda mais comando nenhum (cmdlet nem função):
  # aqui só há instruções e o .NET (o ServiceController e o Console), como no finally do reiniciar.ps1.
  if (-not $script:Concluido -and $script:ServicoParado) {
    $aviso = $null
    try {
      $controle = [System.ServiceProcess.ServiceController]::new($NomeDoServico)
      if ($controle.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
        $controle.Start()
        $controle.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Running, [System.TimeSpan]::FromSeconds(30))
        $aviso = 'O serviço {0}, que o avisos tinha parado, foi ligado de novo.' -f $NomeDoServico
      } else {
        $aviso = 'O serviço {0}, que o avisos tinha parado, está {1}.' -f $NomeDoServico, $controle.Status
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
