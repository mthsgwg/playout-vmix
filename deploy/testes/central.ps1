<#
  O avisos.ps1 (e a parte da central do conferir.ps1) rodados de verdade, num Windows de mentira: o serviço, o registro
  (o AppEnvironmentExtra do NSSM), as respostas do operador, a API do playout e o Node do serviço são falsos. Confere o
  que vai para o registro, o que aparece na tela (nunca a chave nem o usuário e a senha do proxy), as respostas
  recusadas, a conferência da partida do Node antes de gravar e a volta do ambiente de antes quando o serviço não
  responde com o novo.

  Só no Linux, pela imagem oficial do PowerShell no Docker (a mesma do sintaxe.ps1), da raiz do repositório:

    docker run --rm -v "$PWD/deploy:/deploy:ro" mcr.microsoft.com/powershell:lts-7.4-ubuntu-22.04 pwsh -NoProfile -File /deploy/testes/central.ps1

  Termina com o código 0 se tudo passou, ou com o número de falhas. Os scripts são copiados para uma pasta temporária,
  com as esperas encurtadas (60 s, 15 s e 30 s viram 3 s, 2 s e 1,5 s); os de deploy\ não mudam. O que só o Windows tem (o registro
  de verdade, o NSSM, o ServiceController, o netsh, as variáveis do sistema) fica para o roteiro da máquina de teste.
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not $IsLinux) {
  Write-Host 'Este roteiro roda só no Linux, pelo Docker: veja o comando no começo do arquivo.'
  exit 1
}

# --- Os scripts, numa pasta temporária ----------------------------------------------------------------------------

$deploy = Split-Path -Parent $PSScriptRoot
$pasta = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), 'central-' + [guid]::NewGuid().ToString('N'))
[void][System.IO.Directory]::CreateDirectory($pasta)
$comBom = New-Object System.Text.UTF8Encoding $true
$trocas = @(
  ('$EsperaPelaSaudeS = 60', '$EsperaPelaSaudeS = 3'),
  ('$EsperaPelaCentralS = 15', '$EsperaPelaCentralS = 2'),
  ('WaitForExit(30000)', 'WaitForExit(1500)')
)
foreach ($arquivo in @('comum.ps1', 'avisos.ps1', 'conferir.ps1')) {
  $texto = [System.IO.File]::ReadAllText([System.IO.Path]::Combine($deploy, $arquivo))
  if ($arquivo -eq 'avisos.ps1') {
    foreach ($troca in $trocas) {
      if (-not $texto.Contains($troca[0])) { throw ('o avisos.ps1 não tem mais "{0}": acerte este roteiro' -f $troca[0]) }
      $texto = $texto.Replace($troca[0], $troca[1])
    }
  }
  [System.IO.File]::WriteAllText([System.IO.Path]::Combine($pasta, $arquivo), $texto, $comBom)
}
$avisos = [System.IO.Path]::Combine($pasta, 'avisos.ps1')
$conferir = [System.IO.Path]::Combine($pasta, 'conferir.ps1')

# O Node do serviço, de mentira: anota os argumentos (e se a chave e o proxy chegaram ao ambiente dele, nunca os
# valores) e sai como o Node 24 sairia na partida: com o NODE_USE_ENV_PROXY, um proxy sem http:// ou https:// o para.
$node = [System.IO.Path]::Combine($pasta, 'node')
$logDoNode = [System.IO.Path]::Combine($pasta, 'node.log')
$roteiroDoNode = @'
#!/bin/sh
echo "$* chave=${AVISOS_CHAVE:+sim} proxy=${HTTPS_PROXY:+sim}" >> "$NODE_FALSO_LOG"
if [ "$1" = "-p" ]; then
  echo "${NODE_FALSO_VERSAO:-24.16.0}"
  exit 0
fi
if [ -n "$NODE_FALSO_DEMORA" ]; then
  sleep 5
fi
if [ -n "$NODE_FALSO_QUEBRA" ]; then
  echo "Error: o node de mentira quebrou" >&2
  exit 1
fi
if [ "$NODE_USE_ENV_PROXY" = "1" ]; then
  for valor in "$HTTPS_PROXY" "$HTTP_PROXY"; do
    case "$valor" in
      "" | http://* | https://*) ;;
      *) echo "TypeError: Invalid URL, input: '$valor'" >&2; exit 1 ;;
    esac
  done
fi
exit 0
'@
[System.IO.File]::WriteAllText($node, $roteiroDoNode.Replace("`r", ''))
& chmod +x $node
$env:NODE_FALSO_LOG = $logDoNode

# --- O Windows de mentira (funções globais escondem os cmdlets) ---------------------------------------------------

function Zerar([string[]]$registro) {
  $global:Chamadas = New-Object System.Collections.Generic.List[string]
  $global:Respostas = New-Object System.Collections.Generic.Queue[string]
  $global:Gravacoes = New-Object System.Collections.Generic.List[string]
  $global:Registro = @{ Application = $node }
  if ($null -ne $registro) { $global:Registro['AppEnvironmentExtra'] = [string[]]$registro }
  $global:TipoGravado = $null
  $global:Fase = 'semGrade'
  $global:Central = @{ ok = $true; texto = 'ok'; motivo = $null }
  $global:SaudeFalha = { $false }
  $global:EstadoDoServico = 'Running'
  # Os números das chamadas ao Stop-Service e ao Set-ItemProperty que lançam (1 = a primeira).
  $global:PararFalhaNa = @()
  $global:GravarFalhaNa = @()
  $global:Paradas = 0
  [System.IO.File]::WriteAllText($logDoNode, '')
}

function global:Add-Type { param([string]$AssemblyName) }
function global:Read-Host {
  param([string]$Prompt, [switch]$AsSecureString)
  $global:Chamadas.Add('Read-Host:' + $Prompt)
  if ($global:Respostas.Count -eq 0) { throw ('o roteiro não tem resposta para "{0}"' -f $Prompt) }
  $resposta = $global:Respostas.Dequeue()
  if (-not $AsSecureString) { return $resposta }
  $seguro = New-Object System.Security.SecureString
  foreach ($c in $resposta.ToCharArray()) { $seguro.AppendChar($c) }
  return $seguro
}
function global:Get-Service { param($Name, $ErrorAction) [pscustomobject]@{ Name = $Name; Status = $global:EstadoDoServico } }
function global:Stop-Service {
  param($Name, [switch]$Force)
  $global:Paradas++
  if ($global:PararFalhaNa -contains $global:Paradas) { throw 'o serviço de mentira não parou' }
  $global:Chamadas.Add('Stop-Service:' + $Name)
  $global:EstadoDoServico = 'Stopped'
}
function global:Start-Service {
  param($Name)
  $global:Chamadas.Add('Start-Service:' + $Name)
  $global:EstadoDoServico = 'Running'
}
function global:Start-Sleep { param($Seconds, $Milliseconds) [System.Threading.Thread]::Sleep(100) }
function global:Get-ItemProperty {
  param($LiteralPath, $Name, $ErrorAction)
  if (-not $global:Registro.ContainsKey($Name)) { return $null }
  $item = New-Object PSObject
  $item | Add-Member -NotePropertyName $Name -NotePropertyValue $global:Registro[$Name]
  return $item
}
function global:Set-ItemProperty {
  param($LiteralPath, $Name, $Type, $Value)
  if ($global:GravarFalhaNa -contains ($global:Gravacoes.Count + 1)) { throw 'o registro de mentira não deixou gravar' }
  $global:Chamadas.Add('Set-ItemProperty:' + $Name)
  $global:TipoGravado = $Type
  $global:Registro[$Name] = [string[]]$Value
  $global:Gravacoes.Add((@($Value) -join '|'))
}
function global:Remove-ItemProperty {
  param($LiteralPath, $Name, $ErrorAction)
  $global:Chamadas.Add('Remove-ItemProperty:' + $Name)
  [void]$global:Registro.Remove($Name)
  $global:Gravacoes.Add('')
}
function global:Invoke-RestMethod {
  param($Uri, [switch]$UseBasicParsing, $TimeoutSec)
  if ($Uri -like '*/api/no-ar') { return [pscustomobject]@{ fase = $global:Fase; fimDaGrade = 1765990800000 } }
  if ($Uri -like '*/api/saude') {
    if ($global:EstadoDoServico -ne 'Running' -or (& $global:SaudeFalha)) { throw 'o serviço de mentira não responde' }
    return [pscustomobject]@{ ok = $true; versao = '0.0.1' }
  }
  if ($Uri -like '*/api/servicos') { return [pscustomobject]@{ avisos = [pscustomobject]$global:Central } }
  throw ('sem rota de mentira para {0}' -f $Uri)
}
# Sem o Application do NSSM, o avisos procura o node no PATH: aqui, nunca acha.
function global:Get-Command {
  param($Name, $CommandType, $ErrorAction)
  if ($Name -eq 'node') { return $null }
  Microsoft.PowerShell.Core\Get-Command -Name $Name
}
function global:netsh.exe { 'Current WinHTTP proxy settings:'; ''; '    Direct access (no proxy server).' }

# --- Os cenários --------------------------------------------------------------------------------------------------

$script:Falhas = 0
$script:LinhasDoNode = New-Object System.Collections.Generic.List[string]

# Roda o avisos.ps1 com o ambiente do serviço $registro e as $respostas do operador, na ordem.
function Cenario([string[]]$registro, [string[]]$respostas, [hashtable]$opcoes) {
  if ($null -eq $opcoes) { $opcoes = @{} }
  Zerar $registro
  foreach ($resposta in $respostas) { $global:Respostas.Enqueue($resposta) }
  if ($opcoes.fase) { $global:Fase = $opcoes.fase }
  if ($opcoes.central) { $global:Central = $opcoes.central }
  if ($opcoes.saudeFalha) { $global:SaudeFalha = $opcoes.saudeFalha }
  if ($opcoes.pararFalhaNa) { $global:PararFalhaNa = $opcoes.pararFalhaNa }
  if ($opcoes.gravarFalhaNa) { $global:GravarFalhaNa = $opcoes.gravarFalhaNa }
  if ($opcoes.semApplication) { [void]$global:Registro.Remove('Application') }
  if ($opcoes.application) { $global:Registro['Application'] = $opcoes.application }
  $parametros = @{}
  if ($opcoes.desligar) { $parametros.Desligar = $true }
  $env:NODE_FALSO_VERSAO = $opcoes.versao
  $env:NODE_FALSO_QUEBRA = $opcoes.quebra
  $env:NODE_FALSO_DEMORA = $opcoes.demora
  # O que o serviço herdaria das variáveis do sistema; o avisos.ps1 e o Node dele herdam deste processo.
  $env:HTTP_PROXY = $opcoes.httpDoSistema
  try {
    $saida = @(& $avisos @parametros *>&1 | ForEach-Object { [string]$_ })
    $codigo = $LASTEXITCODE
  } finally {
    $env:NODE_FALSO_VERSAO = $null
    $env:NODE_FALSO_QUEBRA = $null
    $env:NODE_FALSO_DEMORA = $null
    $env:HTTP_PROXY = $null
  }
  $doNode = @([System.IO.File]::ReadAllLines($logDoNode) | Where-Object { $_ })
  foreach ($linha in $doNode) { $script:LinhasDoNode.Add($linha) }
  return [pscustomobject]@{
    Saida = ($saida -join "`n")
    Codigo = $codigo
    Registro = (@($global:Registro['AppEnvironmentExtra']) -join '|')
    Chamadas = @($global:Chamadas)
    Gravacoes = @($global:Gravacoes)
    Sobrou = $global:Respostas.Count
    Tipo = $global:TipoGravado
    Node = $doNode
    Mostrada = $false
  }
}

function Confere($rotulo, $ok, $cenario) {
  if ($ok) {
    Write-Host ('PASSOU  {0}' -f $rotulo)
    return
  }
  $script:Falhas++
  Write-Host ('FALHOU  {0}' -f $rotulo) -ForegroundColor Red
  if ($null -ne $cenario -and -not $cenario.Mostrada) {
    $cenario.Mostrada = $true
    Write-Host ('        código {0}; gravações: {1}' -f $cenario.Codigo, ($cenario.Gravacoes -join ' // '))
    foreach ($linha in ($cenario.Saida -split "`n")) { Write-Host ('        | {0}' -f $linha) }
  }
}

function Contem($cenario, $texto) { return $cenario.Saida.Contains($texto) }
function Vezes($cenario, $texto) { return ([regex]::Matches($cenario.Saida, [regex]::Escape($texto))).Count }
function Chamou($cenario, $chamada) { return @($cenario.Chamadas | Where-Object { $_ -eq $chamada }).Count }
# Nenhum dos $segredos na tela.
function SemSegredo($cenario, [string[]]$segredos) {
  foreach ($segredo in $segredos) { if ($cenario.Saida.Contains($segredo)) { return $false } }
  return $true
}

# (Não $central: o $global:Central dos falsos é a mesma variável, porque o -File roda o roteiro no escopo global.)
$daCentral = @('AVISOS_URL=https://avisos.ntv.tv.br', 'AVISOS_CHAVE=ntv_SEGREDO123', 'AVISOS_AMBIENTE=producao', 'NODE_USE_SYSTEM_CA=1')
$proxyComSenha = 'HTTPS_PROXY=http://DOMINIO%5Cfulano:p%40ss%3Aw%2Frd%25@proxy.emissora:3128'
$doProxy = @($proxyComSenha, 'NO_PROXY=localhost,127.0.0.1', 'NODE_USE_ENV_PROXY=1')
$antes = @('NODE_ENV=production') + $daCentral + $doProxy
$segredosDeAntes = @('SEGREDO123', 'fulano', 'p@ss', 'p%40ss', 'w/rd', 'w%2Frd')

# A: a primeira vez, com um proxy que pede usuário (DOMINIO\usuario) e senha (com @ : / %), dados à parte; a senha
# vazia é pedida de novo.
$a = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', 'http://proxy.emissora:3128', 'DOMINIO\fulano', '', 'p@ss:w/rd%') @{}
Confere 'A: as linhas gravadas, com o usuário e a senha em %XX' ($a.Registro -eq ($antes -join '|')) $a
Confere 'A: gravado como MultiString' ($a.Tipo -eq 'MultiString') $a
Confere 'A: código 0 e Pronto' (($a.Codigo -eq 0) -and (Contem $a 'Pronto.')) $a
Confere 'A: parou e ligou o serviço uma vez' (((Chamou $a 'Stop-Service:NTV-Playout') -eq 1) -and ((Chamou $a 'Start-Service:NTV-Playout') -eq 1)) $a
Confere 'A: a senha vazia é pedida de novo' ((Vezes $a 'a senha não pode ficar vazia') -eq 1) $a
Confere 'A: a tela sem a chave, o usuário e a senha' (SemSegredo $a $segredosDeAntes) $a
Confere 'A: o resumo com o host:porta' (Contem $a 'central de avisos configurada (producao, proxy proxy.emissora:3128)') $a
Confere 'A: o node -e 0 rodou com a chave e o proxy no ambiente, antes de gravar' (($a.Node -contains '-e 0 chave=sim proxy=sim') -and (Contem $a 'o Node do serviço sobe com o ambiente novo')) $a
Confere 'A: central ok' (Contem $a 'central de avisos: ok') $a
Confere 'A: todas as respostas usadas' ($a.Sobrou -eq 0) $a

# B: de novo; cada URL fora de http(s)://host[:porta] é recusada sem voltar à tela; Enter mantém a chave e o proxy;
# a linha que não é da central fica.
$urlsRecusadas = @(
  'https://bad url',
  'https://avisos.ntv.tv.br/v1',
  'https://avisos.ntv.tv.br:99999',
  'https://avisos.ntv.tv.br:65536',
  'https://avisos.ntv.tv.br:0',
  'ftp://avisos.ntv.tv.br',
  'avisos.ntv.tv.br',
  'https://usuario:SECRETA@avisos.ntv.tv.br'
)
$b = Cenario ($antes + 'OUTRA=1') ($urlsRecusadas + @('', '', 'teste', '')) @{}
$esperadoB = @('NODE_ENV=production', 'OUTRA=1', 'AVISOS_URL=https://avisos.ntv.tv.br', 'AVISOS_CHAVE=ntv_SEGREDO123', 'AVISOS_AMBIENTE=teste', 'NODE_USE_SYSTEM_CA=1') + $doProxy
Confere 'B: as linhas gravadas' ($b.Registro -eq ($esperadoB -join '|')) $b
Confere ('B: as {0} URLs ruins recusadas' -f $urlsRecusadas.Count) ((Vezes $b 'não entendi') -eq $urlsRecusadas.Count) $b
Confere 'B: a tela sem as respostas recusadas, a chave e a senha' (SemSegredo $b ($segredosDeAntes + 'SECRETA' + 'bad url' + '99999')) $b
Confere 'B: mostra o proxy de hoje sem o usuário e a senha' (Contem $b 'o do serviço hoje: proxy.emissora:3128') $b
Confere 'B: todas as respostas usadas' ($b.Sobrou -eq 0) $b

# P: cada proxy fora de http(s)://[usuario:senha@]host:porta (porta de 1 a 65535; no usuário e na senha, só o que a URL
# aceita como está ou %HH) é recusado sem voltar à tela; depois, um bom.
$proxiesRecusados = @(
  'http://u:s3nhaSECRETA@proxy.emissora:99999',
  'http://proxy.emissora:65536',
  'http://proxy.emissora:0',
  'http://u:50%offSECRETA@proxy.emissora:3128',
  'http://DOMINIO\usuario:SECRETA@proxy.emissora:3128',
  'http://usuarioSECRETA@proxy.emissora:3128',
  'http://usuarioSECRETA:@proxy.emissora:3128',
  'proxy.emissora:3128',
  'http://proxy.emissora',
  'socks5://proxy.emissora:1080'
)
$p = Cenario @('NODE_ENV=production') (@('', 'ntv_SEGREDO123', '') + $proxiesRecusados + @('http://proxy.emissora:3128', '')) @{}
$esperadoP = @('NODE_ENV=production') + $daCentral + @('HTTPS_PROXY=http://proxy.emissora:3128', 'NO_PROXY=localhost,127.0.0.1', 'NODE_USE_ENV_PROXY=1')
Confere ('P: os {0} proxies ruins recusados' -f $proxiesRecusados.Count) ((Vezes $p 'não entendi') -eq $proxiesRecusados.Count) $p
Confere 'P: a tela sem as respostas recusadas' (SemSegredo $p @('SECRETA', '99999', '65536', '50%')) $p
Confere 'P: grava o proxy bom' ($p.Registro -eq ($esperadoP -join '|')) $p
Confere 'P: código 0 e todas as respostas usadas' (($p.Codigo -eq 0) -and ($p.Sobrou -eq 0)) $p

# C: -Desligar tira as sete variáveis da central e deixa o resto.
$c = Cenario ($antes + 'OUTRA=1') @() @{ desligar = $true; central = @{ ok = $null; texto = 'desligada'; motivo = 'sem AVISOS_URL' } }
Confere 'C: só ficam NODE_ENV e OUTRA' ($c.Registro -eq 'NODE_ENV=production|OUTRA=1') $c
Confere 'C: o node -e 0 rodou sem a chave nem o proxy' ($c.Node -contains '-e 0 chave= proxy=') $c
Confere 'C: desligada, código 0' (($c.Codigo -eq 0) -and (Contem $c 'central de avisos desligada')) $c

# D: grade no ar e a resposta n: nada muda.
$d = Cenario @('NODE_ENV=production') @('n') @{ fase = 'noAr' }
Confere 'D: cancelado, sem gravar nem parar o serviço, código 0' ((Contem $d 'Cancelado: nada mudou') -and ($d.Gravacoes.Count -eq 0) -and ((Chamou $d 'Stop-Service:NTV-Playout') -eq 0) -and ($d.Codigo -eq 0)) $d

# E: a chave sem ntv_ é recusada; sem proxy; a central sem resposta dá código 1 e as dicas.
$e = Cenario @('NODE_ENV=production') @('', 'abcSECRETA', 'ntv_OUTRA9', '', '') @{ central = @{ ok = $false; texto = 'sem resposta desde 10h47'; motivo = 'sem internet, proxy errado ou a central fora' } }
Confere 'E: a chave sem ntv_ recusada' (Contem $e 'começa com ntv_') $e
Confere 'E: sem proxy, sem NO_PROXY nem NODE_USE_ENV_PROXY' ($e.Registro -eq 'NODE_ENV=production|AVISOS_URL=https://avisos.ntv.tv.br|AVISOS_CHAVE=ntv_OUTRA9|AVISOS_AMBIENTE=producao|NODE_USE_SYSTEM_CA=1') $e
Confere 'E: código 1 e as dicas' (($e.Codigo -eq 1) -and (Contem $e 'NTLM') -and (Contem $e 'liberar avisos.ntv.tv.br')) $e
Confere 'E: a tela sem as chaves' (SemSegredo $e @('OUTRA9', 'abcSECRETA')) $e

# F: o Node 22 com um proxy dá ATENÇÃO; o proxy com usuário e senha na resposta é gravado como está.
$f = Cenario $antes @('', '', '', 'http://u2:x2SECRETA@proxy2:8080') @{ versao = '22.12.0' }
Confere 'F: ATENÇÃO do Node 22' (Contem $f 'o Node do serviço é o 22.12.0') $f
Confere 'F: o proxy da resposta gravado' (@($f.Registro -split '\|') -contains 'HTTPS_PROXY=http://u2:x2SECRETA@proxy2:8080') $f
Confere 'F: termina com atenção, sem o usuário e a senha na tela' ((Contem $f 'Gravado, com atenção') -and (SemSegredo $f @('x2SECRETA', 'u2:'))) $f

# G: nenhum tira o proxy.
$g = Cenario $antes @('', '', '', 'nenhum') @{}
Confere 'G: nenhum tira o proxy e o NODE_USE_ENV_PROXY' (-not ($g.Registro.Contains('PROXY') -or $g.Registro.Contains('NODE_USE_ENV_PROXY'))) $g

# H: o HTTP_PROXY do sistema sem http:// e um proxy respondido: o Node não subiria; nada é gravado nem parado.
$h = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', 'http://proxy.emissora:3128', '') @{ httpDoSistema = 'proxy.emissora:3128' }
Confere 'H: nada gravado, o serviço não parado' (($h.Gravacoes.Count -eq 0) -and ((Chamou $h 'Stop-Service:NTV-Playout') -eq 0) -and ($h.Registro -eq 'NODE_ENV=production')) $h
Confere 'H: código 1 e o texto fixo' (($h.Codigo -eq 1) -and (Contem $h 'o Node do serviço não sobe com esta configuração, e nada foi gravado')) $h
Confere 'H: a tela sem a chave' (SemSegredo $h @('SEGREDO123')) $h

# I: o mesmo HTTP_PROXY, sem proxy respondido (sem o NODE_USE_ENV_PROXY, o Node o ignora): grava.
$i = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', '') @{ httpDoSistema = 'proxy.emissora:3128' }
Confere 'I: gravado, código 0' (($i.Registro -eq ((@('NODE_ENV=production') + $daCentral) -join '|')) -and ($i.Codigo -eq 0)) $i

# J: -Desligar com um Node que não sobe: nada gravado nem parado.
$j = Cenario $antes @() @{ desligar = $true; quebra = '1' }
Confere 'J: -Desligar sem o Node subir: nada gravado, código 1' (($j.Gravacoes.Count -eq 0) -and ((Chamou $j 'Stop-Service:NTV-Playout') -eq 0) -and ($j.Registro -eq ($antes -join '|')) -and ($j.Codigo -eq 1)) $j

# K: o serviço não responde com o ambiente novo: o de antes volta, o serviço é ligado com ele e responde.
$k = Cenario $antes @('', '', 'teste', '') @{ saudeFalha = { @($global:Registro['AppEnvironmentExtra']) -contains 'AVISOS_AMBIENTE=teste' } }
Confere 'K: gravou o novo e depois o de antes' (($k.Gravacoes.Count -eq 2) -and ($k.Gravacoes[0].Contains('AVISOS_AMBIENTE=teste')) -and ($k.Gravacoes[1] -eq ($antes -join '|'))) $k
Confere 'K: o registro termina com o ambiente de antes' ($k.Registro -eq ($antes -join '|')) $k
Confere 'K: parou e ligou duas vezes, e o serviço fica ligado' (((Chamou $k 'Stop-Service:NTV-Playout') -eq 2) -and ((Chamou $k 'Start-Service:NTV-Playout') -eq 2) -and ($global:EstadoDoServico -eq 'Running')) $k
Confere 'K: diz que voltou, que responde e que nada mudou' ((Contem $k 'volto o ambiente de antes, e a configuração da central não foi aplicada') -and (Contem $k 'com o ambiente de antes, o serviço responde') -and (Contem $k 'pulado: o ambiente novo não foi aplicado') -and (Contem $k 'Nada mudou')) $k
Confere 'K: código 1, sem segredo na tela' (($k.Codigo -eq 1) -and (SemSegredo $k $segredosDeAntes)) $k

# L: o mesmo com -Desligar.
$l = Cenario $antes @() @{ desligar = $true; saudeFalha = { -not (@($global:Registro['AppEnvironmentExtra']) -contains 'NODE_USE_SYSTEM_CA=1') } }
Confere 'L: -Desligar sem resposta: o ambiente de antes volta' (($l.Gravacoes.Count -eq 2) -and ($l.Registro -eq ($antes -join '|')) -and ($l.Codigo -eq 1) -and (Contem $l 'com o ambiente de antes, o serviço responde')) $l

# M: nem com o ambiente de antes o serviço responde: diz isso, e o registro fica com o de antes.
$m = Cenario $antes @('', '', '', '') @{ saudeFalha = { $true } }
Confere 'M: nem com o de antes: ATENÇÃO, código 1, o de antes no registro' ((Contem $m 'nem com o ambiente de antes o serviço respondeu') -and ($m.Codigo -eq 1) -and ($m.Registro -eq ($antes -join '|'))) $m
Confere 'M: a última linha diz que o serviço não respondeu nem com o de antes, e não "Nada mudou"' ((Contem $m 'O ambiente de antes voltou, mas o serviço não respondeu nem com ele') -and -not (Contem $m 'Nada mudou')) $m

# I3: o Stop-Service lança depois de gravar o ambiente novo: vale como o serviço que não responde, e o de antes volta.
$pararFalha = Cenario $antes @('', '', 'teste', '') @{ pararFalhaNa = @(1) }
Confere 'parar falha: diz que não conseguiu e volta o ambiente de antes' ((Contem $pararFalha 'não consegui parar e ligar o serviço com o ambiente novo (o serviço de mentira não parou)') -and ($pararFalha.Gravacoes.Count -eq 2) -and ($pararFalha.Registro -eq ($antes -join '|'))) $pararFalha
Confere 'parar falha: liga com o de antes, responde, Nada mudou, código 1' (((Chamou $pararFalha 'Start-Service:NTV-Playout') -eq 1) -and (Contem $pararFalha 'com o ambiente de antes, o serviço responde') -and (Contem $pararFalha 'Nada mudou') -and ($pararFalha.Codigo -eq 1)) $pararFalha

# O finally do avisos.ps1 tenta o ServiceController quando a volta não terminou; o Linux não o tem: as linhas "pode ter
# ficado parado" que os dois cenários abaixo escrevem direto no console são esperadas.
Write-Host '(os dois cenários seguintes escrevem "O serviço NTV-Playout pode ter ficado parado...": esperado, o Linux não tem o ServiceController)'

# I4: o registro não deixa voltar o de antes: a última linha diz que o novo ficou, e o que fazer.
$naoVolta = Cenario $antes @('', '', 'teste', '') @{ gravarFalhaNa = @(2); saudeFalha = { @($global:Registro['AppEnvironmentExtra']) -contains 'AVISOS_AMBIENTE=teste' } }
Confere 'não volta: o registro fica com o novo, e diz isso' (($naoVolta.Registro.Contains('AVISOS_AMBIENTE=teste')) -and (Contem $naoVolta 'não consegui voltar o ambiente de antes (o registro de mentira não deixou gravar): o registro ainda tem o ambiente novo')) $naoVolta
Confere 'não volta: a última linha manda tirar a central, e não diz "Nada mudou"' ((Contem $naoVolta 'O serviço ficou com a configuração nova da central no ambiente') -and (Contem $naoVolta 'avisos.ps1 -Desligar') -and -not (Contem $naoVolta 'Nada mudou') -and ($naoVolta.Codigo -eq 1)) $naoVolta
Confere 'não volta: sem segredo na tela' (SemSegredo $naoVolta $segredosDeAntes) $naoVolta

# I4: o de antes volta, mas o Stop-Service da volta lança.
$voltaSemLigar = Cenario $antes @('', '', 'teste', '') @{ pararFalhaNa = @(2); saudeFalha = { @($global:Registro['AppEnvironmentExtra']) -contains 'AVISOS_AMBIENTE=teste' } }
Confere 'volta sem ligar: o de antes no registro, e a última linha não diz "Nada mudou"' (($voltaSemLigar.Registro -eq ($antes -join '|')) -and (Contem $voltaSemLigar 'o ambiente de antes voltou, mas não consegui parar e ligar o serviço com ele') -and (Contem $voltaSemLigar 'O ambiente de antes voltou, mas o serviço não respondeu nem com ele') -and -not (Contem $voltaSemLigar 'Nada mudou')) $voltaSemLigar

# M1: o Node que não sobe por outro motivo que o proxy: um texto para cada, nada gravado nem parado.
$semNode = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', '') @{ semApplication = $true }
$naoRoda = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', '') @{ application = '/nao/existe/node' }
$demora = Cenario @('NODE_ENV=production') @('', 'ntv_SEGREDO123', '', '') @{ demora = '1' }
foreach ($caso in @(@($semNode, 'sem node', 'não achei o Node do serviço'), @($naoRoda, 'não roda', 'o programa do Node do serviço (o Application do NSSM) não abriu'), @($demora, 'demora', 'não terminou um "node -e 0" em 30 s'))) {
  $doCaso = $caso[0]
  Confere ('Node {0}: o texto dele, e não o do proxy' -f $caso[1]) ((Contem $doCaso $caso[2]) -and -not (Contem $doCaso 'A causa provável é o proxy')) $doCaso
  Confere ('Node {0}: nada gravado nem parado, código 1' -f $caso[1]) (($doCaso.Gravacoes.Count -eq 0) -and ((Chamou $doCaso 'Stop-Service:NTV-Playout') -eq 0) -and ($doCaso.Codigo -eq 1)) $doCaso
}
Confere 'H: o texto do proxy, e não os outros' ((Contem $h 'A causa provável é o proxy') -and -not (Contem $h 'não achei o Node') -and -not (Contem $h 'não abriu') -and -not (Contem $h 'em 30 s')) $h

# N: um proxy no serviço fora do formato (posto à mão) não é mantido com Enter nem mostrado com a senha.
$n = Cenario (@('NODE_ENV=production') + $daCentral + @('HTTPS_PROXY=http://u:SECRETA@proxy.emissora:99999', 'NO_PROXY=localhost,127.0.0.1', 'NODE_USE_ENV_PROXY=1')) @('', '', '', '') @{}
Confere 'N: ATENÇÃO do proxy fora do formato' (Contem $n 'não está no formato http://host:porta') $n
Confere 'N: a pergunta não oferece manter' ($n.Chamadas -contains 'Read-Host:Proxy (http://host:porta; Enter = sem proxy)') $n
Confere 'N: Enter tira o proxy' ($n.Registro -eq ((@('NODE_ENV=production') + $daCentral) -join '|')) $n
Confere 'N: a tela sem a senha' (SemSegredo $n @('SECRETA')) $n

# O Node só viu "-p process.versions.node" e "-e 0" na linha de comando: nada da chave, do proxy ou da senha.
$foraDoEsperado = @($script:LinhasDoNode | Where-Object { -not [regex]::IsMatch($_, '^(-p process\.versions\.node|-e 0) chave=(sim)? proxy=(sim)?$') })
Confere ('o Node só recebeu -p e -e 0 nos argumentos ({0} chamadas)' -f $script:LinhasDoNode.Count) (($foraDoEsperado.Count -eq 0) -and ($script:LinhasDoNode.Count -gt 0)) $null

# --- As funções do comum.ps1 --------------------------------------------------------------------------------------

. ([System.IO.Path]::Combine($pasta, 'comum.ps1'))
Confere 'Resumo: sem URL ou sem chave é $null' (($null -eq (Resumo-DaCentral @('AVISOS_CHAVE=ntv_x'))) -and ($null -eq (Resumo-DaCentral @('AVISOS_URL=https://a', 'AVISOS_CHAVE=')))) $null
Confere 'Resumo: o ambiente padrão e a caixa do nome' (((Resumo-DaCentral @('AVISOS_URL=https://a', 'AVISOS_CHAVE=ntv_x')) -eq 'central de avisos configurada (producao)') -and ((Resumo-DaCentral @('avisos_url=https://a', 'Avisos_Chave=ntv_x', 'AVISOS_AMBIENTE=teste')) -eq 'central de avisos configurada (teste)')) $null
Confere 'Resumo: o proxy sem o usuário e a senha' ((Resumo-DaCentral @('AVISOS_URL=https://a', 'AVISOS_CHAVE=ntv_x', 'HTTPS_PROXY=http://u:SECRETA@h.x:3128')) -eq 'central de avisos configurada (producao, proxy h.x:3128)') $null
Confere 'Proxy-SemSegredo: sem o esquema, lê como http://' ((Proxy-SemSegredo 'proxy.emissora:3128') -eq 'proxy.emissora:3128') $null
Confere 'Proxy-SemSegredo: ilegível não repete o texto' (((Proxy-SemSegredo 'http://u:SECRETA@h.x:99999') -eq 'ilegível') -and ((Proxy-SemSegredo '') -eq 'ilegível')) $null
# Só o texto inteiro no formato do proxy (o $FormatoDoProxy, com o esquema opcional) vira host:porta; o resto, mesmo
# o que a URL leria, é ilegível: um @, /, ?, # ou \ solto na senha faria do "host" um pedaço dela.
$ambiguos = @(
  'http://fulano:Ntv@Senha#1@proxy:3128',
  'fulano:Ntv@Senha/1@proxy:3128',
  'http://fulano:Ntv@Senha?1@proxy:3128',
  'http://fulano:1234/x@proxy:3128',
  'http://fulano:1234#x@proxy:3128',
  'http://fulano:1234?x@proxy:3128',
  'fulano:1234/x@proxy:3128',
  'DOMINIO\fulano:s@proxy:3128',
  'http://DOMINIO\fulano:1234@proxy:3128',
  'http://u:50%off@proxy:3128',
  'socks5://proxy.emissora:1080'
)
foreach ($ruim in $ambiguos) {
  Confere ('Proxy-SemSegredo: {0} é ilegível' -f $ruim) ((Proxy-SemSegredo $ruim) -eq 'ilegível') $null
}
$legitimos = @(
  ('proxy.emissora:3128', 'proxy.emissora:3128'),
  ('http://proxy.emissora:3128/', 'proxy.emissora:3128'),
  ('http://u:p@proxy.emissora:3128', 'proxy.emissora:3128'),
  ('https://u:p%40x@proxy.emissora:8443', 'proxy.emissora:8443'),
  ('u:p@proxy.emissora:3128', 'proxy.emissora:3128'),
  ('http://u:p%2Fx@proxy.emissora:3128', 'proxy.emissora:3128')
)
foreach ($bom in $legitimos) {
  Confere ('Proxy-SemSegredo: {0} mostra {1}' -f $bom[0], $bom[1]) ((Proxy-SemSegredo $bom[0]) -eq $bom[1]) $null
}
Confere 'Valor-NoAmbiente e Nome-DaLinha' (((Valor-NoAmbiente @('X=a=b') 'x') -eq 'a=b') -and ((Nome-DaLinha 'NODE_ENV=production') -eq 'NODE_ENV') -and ((Nome-DaLinha 'sem igual') -eq '')) $null

# --- A parte da central do conferir.ps1 ---------------------------------------------------------------------------

function global:Get-ScheduledTask { param($TaskPath, $TaskName, $ErrorAction) $null }
function global:Join-Path { param($Path, $ChildPath) '{0}\{1}' -f $Path, $ChildPath }
function Conferencia([string[]]$registro, $central) {
  Zerar $registro
  if ($central) { $global:Central = $central }
  $saida = @(& $conferir *>&1 | ForEach-Object { [string]$_ })
  return [pscustomobject]@{ Saida = ($saida -join "`n"); Codigo = $LASTEXITCODE; Mostrada = $false; Gravacoes = @($global:Gravacoes) }
}
$q = Conferencia $antes $null
Confere 'conferir: a central com o proxy, sem o usuário e a senha' ((Contem $q 'central de avisos configurada (producao, proxy proxy.emissora:3128)') -and (SemSegredo $q $segredosDeAntes)) $q
Confere 'conferir: não grava nada' ($q.Gravacoes.Count -eq 0) $q
# Uma linha HTTP_PROXY posta à mão no serviço, que o conferir aponta (montada com -f: o teste estático pega um script de
# deploy que a escreve literalmente).
$httpPostoAMao = '{0}=http://fulano:p%40ss@proxy.emissora:3128' -f 'HTTP_PROXY'
$r = Conferencia @('NODE_ENV=production', 'AVISOS_URL=https://a.b', 'AVISOS_CHAVE=ntv_SEGREDO123', 'HTTPS_PROXY=http://proxy.emissora:3128', $httpPostoAMao) @{ ok = $false; texto = 'chave recusada'; motivo = 'a central recusou a AVISOS_CHAVE' }
Confere 'conferir: o HTTP_PROXY do serviço, sem o NODE_USE_ENV_PROXY e sem o NODE_USE_SYSTEM_CA dão ATENÇÃO' ((Contem $r 'regedit') -and (Contem $r 'NODE_USE_ENV_PROXY') -and (Contem $r 'NODE_USE_SYSTEM_CA') -and (Contem $r 'chave recusada')) $r
Confere 'conferir: a tela sem a chave, o usuário e a senha' (SemSegredo $r $segredosDeAntes) $r
Remove-Item -LiteralPath 'function:global:Join-Path'

[System.IO.Directory]::Delete($pasta, $true)
Write-Host ''
if ($script:Falhas -gt 0) {
  Write-Host ('{0} falha(s).' -f $script:Falhas) -ForegroundColor Red
} else {
  Write-Host 'Tudo passou.' -ForegroundColor Green
}
exit $script:Falhas
