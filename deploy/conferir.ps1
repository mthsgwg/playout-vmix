#Requires -RunAsAdministrator
<#
  Conferência da instalação do NTV Playout. Roda no fim do setup.ps1 e sozinha, a qualquer hora:

    powershell -ExecutionPolicy Bypass -File conferir.ps1 [-UsuarioVmix DOMINIO\usuario]

  Cada linha é OK ou ATENÇÃO, com o que fazer. Não muda nada na máquina.

  O usuário do vMix vem de -UsuarioVmix ou, sem ele, do usuário da tarefa PlayoutAbrirVmix.
#>
param([string]$UsuarioVmix)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"
# A barra de progresso do Invoke-WebRequest deixa o 5.1 lento.
$ProgressPreference = 'SilentlyContinue'

$ArquivoDeConfig = Join-Path $PastaDeDados 'playout.config.json'
$ConferirConfigJs = Join-Path $Raiz 'api\dist\instalacao\conferir-config.js'
$EnderecoDoServico = 'http://localhost:{0}' -f $Porta
$MarcaOk = 'OK       '
$MarcaAtencao = 'ATENÇÃO  '

# As configurações de energia, pelo GUID (o texto do powercfg vem traduzido).
$GuidSubgrupoSuspender = '238c9fa8-0aad-41ed-83f4-97be242c8f20'  # SUB_SLEEP
$GuidSuspenderDepois = '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'    # STANDBYIDLE
$GuidHibernarDepois = '9d7815a6-7ee4-497e-8888-515a05f02364'     # HIBERNATEIDLE

$script:Atencoes = 0

# Escrever-Linha, contando as ATENÇÃO para o resumo do fim.
function Anotar($ok, $texto) {
  if (-not $ok) { $script:Atencoes++ }
  Escrever-Linha $ok $texto
}

# Uma parte da conferência. Se ela quebra, vira uma linha ATENÇÃO e a conferência segue.
function Conferir-Parte($assunto, [scriptblock]$bloco) {
  try {
    & $bloco
  } catch {
    Anotar $false ('não deu para conferir {0}: {1}' -f $assunto, $_.Exception.Message)
  }
}

# Uma linha do conferir-config.js, com o texto como veio (as marcas e a coluna são as mesmas do Escrever-Linha).
function Repassar($linha) {
  $linha = [string]$linha
  if ($linha.StartsWith($MarcaOk, [System.StringComparison]::Ordinal)) {
    Anotar $true $linha.Substring($MarcaOk.Length)
  } elseif ($linha.StartsWith($MarcaAtencao, [System.StringComparison]::Ordinal)) {
    Anotar $false $linha.Substring($MarcaAtencao.Length)
  } else {
    Write-Host $linha
  }
}

# Um valor do registro, ou $null se a chave ou o valor não existem.
function Valor-DoRegistro($chave, $nome) {
  $item = Get-ItemProperty -LiteralPath $chave -Name $nome -ErrorAction SilentlyContinue
  if ($null -eq $item) { return $null }
  return $item.$nome
}

# O SID de uma conta (DOMINIO\usuario, usuario ou o próprio SID), ou $null se o Windows não a acha.
function Sid-DaConta($conta) {
  if (-not $conta) { return $null }
  if ($conta -match '^S-1-\d+(-\d+)+$') { return $conta }
  try {
    $nt = New-Object System.Security.Principal.NTAccount -ArgumentList $conta
    return $nt.Translate([System.Security.Principal.SecurityIdentifier]).Value
  } catch {
    return $null
  }
}

# A mesma conta? Pelo SID (a tarefa pode guardar "usuario" sem o domínio); se o Windows não acha uma delas, pelo nome
# sem o domínio.
function Mesma-Conta($a, $b) {
  if (-not $a -or -not $b) { return $false }
  $sidA = Sid-DaConta $a
  $sidB = Sid-DaConta $b
  if ($sidA -and $sidB) { return $sidA -eq $sidB }
  return (($a -split '\\')[-1]) -eq (($b -split '\\')[-1])
}

# O valor "na tomada" (AC) de uma configuração de energia do plano ativo, ou $null se o powercfg não o mostra. O texto
# do powercfg vem traduzido; a conta não depende dele: a consulta de uma configuração termina com as linhas AC e DC,
# nessa ordem, cada uma com um número 0x...
function Indice-NaTomada($subgrupo, $configuracao) {
  $saida = Invocar-Conferido 'powercfg /query' { & powercfg.exe /query SCHEME_CURRENT $subgrupo $configuracao }
  $numeros = @([regex]::Matches((@($saida) -join "`n"), '0x[0-9a-fA-F]+') | ForEach-Object { $_.Value })
  if ($numeros.Count -lt 2) { return $null }
  return [Convert]::ToInt64($numeros[$numeros.Count - 2], 16)
}

# Uma tarefa nossa: existe, é do usuário do vMix, é interativa, roda o reabrir-vmix.ps1 no modo certo, não roda com
# prioridade baixa e, a de abrir, tem o gatilho de logon.
function Conferir-Tarefa($nomeDaTarefa, $modo, [bool]$deLogon) {
  $tarefa = Get-ScheduledTask -TaskPath '\' -TaskName $nomeDaTarefa -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $tarefa) {
    Anotar $false ('a tarefa {0} não existe: rode o setup.ps1' -f $nomeDaTarefa)
    return
  }
  $faltas = @()
  $dono = [string]$tarefa.Principal.UserId
  if (-not (Mesma-Conta $dono $UsuarioVmix)) {
    $faltas += ('roda como {0}, não como o usuário do vMix ({1})' -f $dono, $UsuarioVmixTexto)
  }
  # LogonType é o enum (Interactive) ou o número (3), conforme a versão do módulo.
  if (@('Interactive', '3') -notcontains [string]$tarefa.Principal.LogonType) {
    $faltas += ('não é interativa (LogonType {0}): o vMix abriria fora da área de trabalho' -f $tarefa.Principal.LogonType)
  }
  if ([string]$tarefa.State -eq 'Disabled') {
    $faltas += 'está desabilitada'
  }
  $acoes = @($tarefa.Actions | Where-Object { $_.Arguments -like '*reabrir-vmix.ps1*' -and $_.Arguments -like "*-Modo $modo*" })
  if ($acoes.Count -eq 0) {
    $faltas += ('não roda o reabrir-vmix.ps1 -Modo {0}' -f $modo)
  }
  if ($deLogon) {
    $gatilhos = @($tarefa.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' -and $_.Enabled -ne $false })
    if ($gatilhos.Count -eq 0) {
      $faltas += 'não tem o gatilho de logon'
    }
  }
  # A prioridade padrão de uma tarefa registrada é 7 (abaixo do normal), e o vMix que ela abre herda isso.
  $prioridade = $tarefa.Settings.Priority
  $prioridadeBaixa = $null -ne $prioridade -and [int]$prioridade -gt 6
  if ($faltas.Count -gt 0) {
    Anotar $false ('a tarefa {0} {1}: rode o setup.ps1 de novo' -f $nomeDaTarefa, ($faltas -join '; '))
  }
  if ($prioridadeBaixa) {
    Anotar $false ('a tarefa {0} roda com prioridade baixa ({1}): o vMix abre com prioridade abaixo do normal; rode o setup de novo' -f $nomeDaTarefa, $prioridade)
  }
  if ($faltas.Count -eq 0 -and -not $prioridadeBaixa) {
    $quando = 'disparada pelo serviço'
    if ($deLogon) { $quando = 'no logon' }
    Anotar $true ('tarefa {0}: do usuário do vMix, interativa, {1}' -f $nomeDaTarefa, $quando)
  }
}

# --- O usuário do vMix -------------------------------------------------------------------------------------------------

$tarefaDeAbrir = Get-ScheduledTask -TaskPath '\' -TaskName $TarefaAbrir -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $UsuarioVmix -and $null -ne $tarefaDeAbrir) {
  $UsuarioVmix = [string]$tarefaDeAbrir.Principal.UserId
}
$SidDoVmix = Sid-DaConta $UsuarioVmix
$UsuarioVmixTexto = $UsuarioVmix
if (-not $UsuarioVmix) {
  $UsuarioVmixTexto = 'desconhecido: rode com -UsuarioVmix DOMINIO\usuario'
}

# O nome do .exe do vMix, da configuração (o padrão é o vMix64.exe). Configuração que não vale: o conferir-config.js diz.
$ExeDoVmix = Exe-DoVmix $ArquivoDeConfig 'vMix64.exe'

Write-Host ''
Write-Host '==> Conferência da instalação' -ForegroundColor Cyan
Write-Host ('    usuário do vMix: {0}' -f $UsuarioVmixTexto)
Write-Host ''

# --- O serviço e as telas ----------------------------------------------------------------------------------------------

Conferir-Parte 'o serviço' {
  $servico = Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue
  if ($null -eq $servico) {
    Anotar $false ('o serviço {0} não está instalado: rode o setup.ps1' -f $NomeDoServico)
  } elseif ([string]$servico.Status -ne 'Running') {
    Anotar $false ('o serviço {0} está {1}: Start-Service {0}, e veja {2}\logs\playout.err.log se ele não fica de pé' -f $NomeDoServico, $servico.Status, $PastaDeDados)
  } else {
    Anotar $true ('serviço {0} rodando' -f $NomeDoServico)
  }
}

Conferir-Parte 'a API' {
  try {
    $saude = Invoke-RestMethod -Uri ('{0}/api/saude' -f $EnderecoDoServico) -UseBasicParsing -TimeoutSec 10
    Anotar $true ('{0}/api/saude responde (versão {1})' -f $EnderecoDoServico, $saude.versao)
  } catch {
    Anotar $false ('{0}/api/saude não responde ({1}): veja {2}\logs\playout.err.log' -f $EnderecoDoServico, $_.Exception.Message, $PastaDeDados)
  }
}

Conferir-Parte 'as telas' {
  try {
    $resposta = Invoke-WebRequest -Uri ('{0}/' -f $EnderecoDoServico) -UseBasicParsing -TimeoutSec 10
    if ([string]$resposta.Content -match '(?i)<html') {
      Anotar $true ('{0}/ devolve as telas' -f $EnderecoDoServico)
    } else {
      Anotar $false ('{0}/ não devolve as telas (HTML): rode o setup.ps1 (ele copia web\dist para {1}\web)' -f $EnderecoDoServico, $PastaDeDados)
    }
  } catch {
    Anotar $false ('{0}/ não abre as telas ({1}): rode o setup.ps1 (ele copia web\dist para {2}\web)' -f $EnderecoDoServico, $_.Exception.Message, $PastaDeDados)
  }
}

# --- A configuração (conferir-config.js) -------------------------------------------------------------------------------

# O conferir-config.js sai com 0 sempre que conferiu (as linhas dele dizem o que falta). Outro código (um build quebrado,
# um erro inesperado) vira uma linha ATENÇÃO, e a conferência segue: no fim do setup, ela não pode parar a instalação.
Conferir-Parte 'a configuração' {
  if (-not (Test-Path -LiteralPath $ConferirConfigJs -PathType Leaf)) {
    Anotar $false ('a configuração não foi conferida: falta {0} (rode o setup.ps1, que compila a API)' -f $ConferirConfigJs)
    return
  }
  $node = Exigir-Programa 'node'
  Invocar-Conferido 'node conferir-config.js' { & $node $ConferirConfigJs --config $ArquivoDeConfig } |
    ForEach-Object { Repassar $_ }
}

# --- A central de avisos -----------------------------------------------------------------------------------------------

# O que o avisos.bat pôs no ambiente do serviço (o AppEnvironmentExtra do NSSM; o serviço herda também as variáveis do
# sistema) e como o último pedido à central terminou (GET /api/servicos: o serviço não pergunta à central, diz o que
# guardou). Nunca mostra a chave, nem o usuário e a senha do proxy.
Conferir-Parte 'a central de avisos' {
  $linhas = @(Ler-AmbienteDoServico)
  $resumo = Resumo-DaCentral $linhas
  if ($resumo) {
    Anotar $true $resumo
    if ((Valor-NoAmbiente $linhas 'NODE_USE_SYSTEM_CA') -eq '1') {
      Anotar $true 'NODE_USE_SYSTEM_CA=1: o Node do serviço aceita também os certificados do Windows'
    } else {
      Anotar $false 'o serviço não tem NODE_USE_SYSTEM_CA=1: um proxy que abre o HTTPS com um certificado da emissora seria recusado; rode deploy\avisos.bat'
    }
  } else {
    $faltam = @(@('AVISOS_URL', 'AVISOS_CHAVE') | Where-Object { -not (Valor-NoAmbiente $linhas $_) })
    Anotar $false ('o serviço não tem {0}: a central de avisos fica desligada, e os avisos só no log; rode deploy\avisos.bat' -f ($faltam -join ' nem '))
  }

  # O proxy que o serviço vê: o do ambiente dele ou, sem ele, o das variáveis do sistema, que ele herda.
  $httpsProxy = Valor-NoAmbiente $linhas 'HTTPS_PROXY'
  $deOnde = 'o serviço tem'
  if (-not $httpsProxy) {
    $httpsProxy = Variavel-DaMaquina 'HTTPS_PROXY'
    $deOnde = 'o serviço herda das variáveis do sistema'
  }
  if ($httpsProxy) {
    if ((Valor-NoAmbiente $linhas 'NODE_USE_ENV_PROXY') -eq '1') {
      $direto = Valor-NoAmbiente $linhas 'NO_PROXY'
      if (-not $direto) { $direto = 'nada (sem NO_PROXY)' }
      Anotar $true ('proxy {0} para o HTTPS (NODE_USE_ENV_PROXY=1; direto: {1})' -f (Proxy-SemSegredo $httpsProxy), $direto)
    } else {
      Anotar $false ('{0} HTTPS_PROXY ({1}) sem NODE_USE_ENV_PROXY=1: o Node ignora o proxy, e a central não é alcançada se esta máquina só sai por ele; rode deploy\avisos.bat e responda o proxy' -f $deOnde, (Proxy-SemSegredo $httpsProxy))
    }
  }
  $httpProxy = Valor-NoAmbiente $linhas 'HTTP_PROXY'
  $deOnde = 'o ambiente do serviço tem'
  $tirar = 'tire a linha à mão (regedit, {0}, valor AppEnvironmentExtra)' -f ($ChaveDoServico -replace '^HKLM:', 'HKLM')
  if (-not $httpProxy) {
    $httpProxy = Variavel-DaMaquina 'HTTP_PROXY'
    $deOnde = 'o serviço herda das variáveis do sistema'
    $tirar = 'peça ao TI para tirá-lo das variáveis do sistema'
  }
  if ($httpProxy) {
    Anotar $false ('{0} HTTP_PROXY ({1}): os pedidos http:// do playout (vMix, NTV-GC) que não são para localhost ou 127.0.0.1 iriam para o proxy; {2} (o serviço só precisa do HTTPS_PROXY, que o deploy\avisos.bat põe)' -f $deOnde, (Proxy-SemSegredo $httpProxy), $tirar)
  }

  try {
    $servicos = Invoke-RestMethod -Uri ('{0}/api/servicos' -f $EnderecoDoServico) -UseBasicParsing -TimeoutSec 15
  } catch {
    Anotar $false ('o estado da central não foi conferido: {0}/api/servicos não respondeu ({1})' -f $EnderecoDoServico, $_.Exception.Message)
    return
  }
  $avisos = $servicos.avisos
  if ($null -eq $avisos) {
    Anotar $false ('{0}/api/servicos não diz o estado da central: o serviço é de antes da central de avisos; rode o atualizar' -f $EnderecoDoServico)
  } elseif ($avisos.ok -eq $true) {
    Anotar $true ('central de avisos: {0} (o último pedido a ela foi aceito)' -f $avisos.texto)
  } elseif ([string]$avisos.texto -eq 'desligada') {
    # Sem as variáveis, a linha de cima já disse; com elas, o serviço ainda não foi reiniciado depois do avisos.bat.
    if ($resumo) {
      Anotar $false 'o serviço diz que a central está desligada, mas o ambiente dele a tem: ele ainda não foi reiniciado depois do avisos.bat; reinicie-o fora de uma grade (Reiniciar Playout)'
    }
  } elseif ([string]$avisos.texto -eq 'aguardando') {
    Anotar $false 'central de avisos: aguardando (nenhum pedido a ela ainda, o serviço acabou de subir): rode a conferência de novo em um minuto'
  } else {
    Anotar $false ('central de avisos: {0} ({1})' -f $avisos.texto, $avisos.motivo)
  }
}

# --- Os inputs fixos do vMix -------------------------------------------------------------------------------------------

Conferir-Parte 'os inputs fixos do vMix' {
  $fixos = $null
  try {
    $fixos = Invoke-RestMethod -Uri ('{0}/api/vmix/fixos' -f $EnderecoDoServico) -UseBasicParsing -TimeoutSec 15
  } catch {
    $status = 0
    if ($null -ne $_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    if ($status -eq 422) {
      Anotar $false 'o vMix não respondeu, então os inputs fixos não foram conferidos: abra o vMix com o preset e rode a conferência de novo'
    } else {
      Anotar $false ('os inputs fixos do vMix não foram conferidos ({0})' -f $_.Exception.Message)
    }
  }
  foreach ($fixo in @($fixos)) {
    if ($null -eq $fixo) { continue }
    if ($null -eq $fixo.problema) {
      Anotar $true ('input fixo {0}: {1} (número {2})' -f $fixo.papel, $fixo.titulo, $fixo.numero)
    } else {
      Anotar $false ('input fixo {0} ({1}): {2}' -f $fixo.papel, $fixo.ref, $fixo.problema)
    }
  }
}

# --- A pasta snapshots --------------------------------------------------------------------------------------------------

# O sentinela (Ruling R12): sem ele, ou apagável, o usuário do vMix pode esvaziar a pasta snapshots e trocá-la por um
# ponto de montagem, e o serviço (SYSTEM), que apaga os snapshots ali, apagaria outra coisa.
Conferir-Parte 'o snapshots\.nao-apagar' {
  if (-not (Test-Path -LiteralPath $SentinelaDosSnapshots -PathType Leaf)) {
    Anotar $false ('{0} não existe: sem ele, o usuário do vMix pode esvaziar a pasta snapshots e trocá-la por um link; rode o setup.ps1' -f $SentinelaDosSnapshots)
    return
  }
  $acl = Get-Acl -LiteralPath $SentinelaDosSnapshots
  $tresContas = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-32-545')
  $sobras = @()
  foreach ($regra in @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))) {
    $sid = [string]$regra.IdentityReference.Value
    if ($tresContas -contains $sid) { continue }
    try {
      $conta = $regra.IdentityReference.Translate([System.Security.Principal.NTAccount]).Value
    } catch {
      $conta = $sid
    }
    if ($sobras -notcontains $conta) { $sobras += $conta }
  }
  $faltas = @()
  if (-not $acl.AreAccessRulesProtected) { $faltas += 'herda as permissões da pasta snapshots' }
  if ($sobras.Count -gt 0) { $faltas += ('dá permissão a {0}' -f ($sobras -join ', ')) }
  if ($faltas.Count -gt 0) {
    Anotar $false ('{0} {1}: o usuário do vMix pode conseguir apagá-lo; rode o setup.ps1' -f $SentinelaDosSnapshots, ($faltas -join ' e '))
  } else {
    Anotar $true ('{0}: só SYSTEM, Administradores e Usuários, sem herança (a pasta snapshots nunca fica vazia)' -f $SentinelaDosSnapshots)
  }
}

# --- As tarefas agendadas ----------------------------------------------------------------------------------------------

Conferir-Parte ('a tarefa {0}' -f $TarefaReabrir) { Conferir-Tarefa $TarefaReabrir 'Reabrir' $false }
Conferir-Parte ('a tarefa {0}' -f $TarefaAbrir) { Conferir-Tarefa $TarefaAbrir 'Abrir' $true }

# --- Outros lançadores do vMix no logon --------------------------------------------------------------------------------

Conferir-Parte 'os outros lançadores do vMix' {
  $achados = @()

  # As pastas Inicializar: a comum e a do usuário do vMix (o perfil vem do SID). A varredura é a mesma do setup.ps1.
  foreach ($arquivo in @(Inicializar-QueAbremOVmix @(Pastas-Inicializar $SidDoVmix) $ExeDoVmix)) {
    $achados += ('{0} (pasta Inicializar) abre o vMix: tire-o de lá (o setup.ps1 o move para {1}\atalhos-antigos)' -f $arquivo.FullName, $PastaDeDados)
  }

  # Os valores Run do registro (da máquina, nas duas vistas, e do usuário do vMix, se ele está logado) e as outras
  # tarefas agendadas que rodam o vMix.
  $chaves = $ChavesRunDaMaquina
  if ($SidDoVmix) {
    $doUsuario = Chave-RunDoUsuario $SidDoVmix
    if ($doUsuario) {
      $chaves += $doUsuario
    } else {
      Anotar $false 'o Run do usuário do vMix não foi conferido (ele não está logado): rode a conferência de novo com ele logado'
    }
  }
  $achados += @(Outros-LancadoresDoVmix $chaves $ExeDoVmix)

  if ($achados.Count -eq 0) {
    Anotar $true ('nenhum outro lançador do {0} no logon (pastas Inicializar, Run, outras tarefas)' -f $ExeDoVmix)
  }
  foreach ($achado in $achados) {
    Anotar $false $achado
  }
}

# --- Firewall ----------------------------------------------------------------------------------------------------------

Conferir-Parte 'o firewall' {
  $regras = @(Get-NetFirewallRule -DisplayName $RegraDoFirewall -ErrorAction SilentlyContinue)
  if ($regras.Count -eq 0) {
    Anotar $false ("a regra do firewall '{0}' não existe: as telas não abrem de outro computador; rode o setup.ps1" -f $RegraDoFirewall)
  } elseif (@($regras | Where-Object { [string]$_.Enabled -eq 'True' }).Count -eq 0) {
    Anotar $false ("a regra do firewall '{0}' está desabilitada: Enable-NetFirewallRule -DisplayName '{0}'" -f $RegraDoFirewall)
  } else {
    Anotar $true ("regra do firewall '{0}'" -f $RegraDoFirewall)
  }

  # O node.exe é o mesmo do NTV-GC: uma regra dele aberta no perfil Público expõe os dois a qualquer rede.
  $filtros = @(Get-NetFirewallApplicationFilter | Where-Object { $_.Program -like '*\node.exe' })
  $abertas = @()
  foreach ($filtro in $filtros) {
    $abertas += @(Get-NetFirewallRule -AssociatedNetFirewallApplicationFilter $filtro | Where-Object {
        $perfis = [int]$_.Profile
        [string]$_.Direction -eq 'Inbound' -and [string]$_.Action -eq 'Allow' -and [string]$_.Enabled -eq 'True' -and
          ($perfis -eq 0 -or ($perfis -band 4) -ne 0)  # 0 = todos os perfis; 4 = Público
      })
  }
  if ($abertas.Count -eq 0) {
    Anotar $true 'nenhuma regra do node.exe aberta no perfil Público'
  }
  foreach ($regra in $abertas) {
    Anotar $false ("a regra do firewall '{0}' deixa o node.exe aberto no perfil Público: desmarque o Público nela (Firewall do Windows com Segurança Avançada, Regras de Entrada)" -f $regra.DisplayName)
  }
}

# --- Ajustes do Windows ------------------------------------------------------------------------------------------------

Conferir-Parte 'a janela de erro do Windows' {
  $valor = Valor-DoRegistro 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting' 'DontShowUI'
  if ($valor -eq 1) {
    Anotar $true 'janela "parou de funcionar" do Windows desligada (DontShowUI = 1)'
  } else {
    Anotar $false 'a janela "parou de funcionar" do Windows está ligada: um vMix que quebra fica parado atrás dela em vez de fechar e ser reaberto; rode o setup.ps1 (DontShowUI = 1)'
  }
}

Conferir-Parte 'o login automático' {
  $chave = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
  $ligado = [string](Valor-DoRegistro $chave 'AutoAdminLogon')
  $nome = [string](Valor-DoRegistro $chave 'DefaultUserName')
  $dominio = [string](Valor-DoRegistro $chave 'DefaultDomainName')
  $conta = $nome
  if ($dominio) { $conta = '{0}\{1}' -f $dominio, $nome }

  if ($ligado -eq '1' -and $nome -and (Mesma-Conta $conta $UsuarioVmix)) {
    Anotar $true ('login automático ligado para {0}' -f $conta)
  } else {
    if ($ligado -ne '1') {
      $porque = 'o login automático está desligado'
    } else {
      $porque = 'o login automático está ligado para {0}, não para o usuário do vMix ({1})' -f $conta, $UsuarioVmixTexto
    }
    Anotar $false ('{0}: depois de uma queda de energia, ninguém entra e o vMix não volta sozinho' -f $porque)
    Write-Host '         Para ligar: baixe o Autologon da Sysinternals (https://learn.microsoft.com/sysinternals/downloads/autologon),'
    Write-Host ('         rode o Autologon64.exe como administrador, preencha Username, Domain e Password do usuário do vMix ({0}),' -f $UsuarioVmixTexto)
    Write-Host '         clique em Enable e reinicie a máquina para ver o vMix abrir sozinho.'
    Write-Host '         A senha de uma conta do domínio expira (ou o TI a troca), e aí o login automático para de funcionar:'
    Write-Host '         peça ao TI uma senha que não expira para essa conta, ou use uma conta local só para o playout.'
  }
}

Conferir-Parte 'a suspensão' {
  $suspender = Indice-NaTomada $GuidSubgrupoSuspender $GuidSuspenderDepois
  # Com a hibernação desligada no Windows, o powercfg pode não mostrar o "hibernar depois de": aí ela não acontece.
  $hibernar = $null
  try { $hibernar = Indice-NaTomada $GuidSubgrupoSuspender $GuidHibernarDepois } catch { $hibernar = $null }
  if ($null -eq $suspender) {
    Anotar $false 'não deu para ler a suspensão no powercfg: confira à mão (Opções de Energia, "Suspender" na tomada: Nunca)'
  } elseif ($suspender -eq 0 -and ($null -eq $hibernar -or $hibernar -eq 0)) {
    Anotar $true 'suspensão e hibernação desligadas na tomada'
  } else {
    Anotar $false 'a máquina suspende ou hiberna sozinha na tomada: rode o setup.ps1 (powercfg /change standby-timeout-ac 0 e hibernate-timeout-ac 0)'
  }
}

Conferir-Parte 'o reinício do Windows Update' {
  $valor = Valor-DoRegistro 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU' 'NoAutoRebootWithLoggedOnUsers'
  if ($valor -eq 1) {
    Anotar $true 'o Windows Update não reinicia sozinho com o usuário logado (NoAutoRebootWithLoggedOnUsers = 1)'
  } else {
    Anotar $false 'o Windows Update pode reiniciar a máquina sozinho no meio de uma grade: rode o setup.ps1 (NoAutoRebootWithLoggedOnUsers = 1)'
  }
}

# --- Lembretes (o script não confere) ----------------------------------------------------------------------------------

Escrever-Linha $false 'lembrete (o script não confere): a BIOS liga a máquina sozinha quando a energia volta (na BIOS, algo como "Restore on AC Power Loss: Power On")'
Escrever-Linha $false 'lembrete (o script não confere): o horário ativo do Windows Update cobre o fim de semana (Configurações, Windows Update, Opções avançadas, Horário ativo)'

Write-Host ''
if ($script:Atencoes -eq 0) {
  Write-Host 'Tudo certo. Falta só conferir à mão os dois lembretes.' -ForegroundColor Green
} else {
  Write-Host ('{0} ATENÇÃO acima (fora os lembretes), cada uma com o que fazer. Depois de acertar, rode de novo: deploy\conferir.ps1' -f $script:Atencoes) -ForegroundColor Yellow
}
exit 0
