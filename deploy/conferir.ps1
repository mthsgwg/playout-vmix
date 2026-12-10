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

# O caminho ou o comando abre o vMix (o programa ou um preset .vmix)?
function Abre-OVmix($texto, $exe) {
  if (-not $texto) { return $false }
  return [bool]($texto -match ([regex]::Escape($exe) + '|\.vmix\b'))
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
$ExeDoVmix = 'vMix64.exe'
try {
  $lida = [System.IO.File]::ReadAllText($ArquivoDeConfig, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($lida.vmix.reabrir.programa) {
    $ExeDoVmix = [System.IO.Path]::GetFileName([string]$lida.vmix.reabrir.programa)
  }
} catch {
  $ExeDoVmix = 'vMix64.exe'
}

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

# Fora do Conferir-Parte: um código diferente de 0 é defeito deste script (argumentos errados), não da instalação.
if (-not (Test-Path -LiteralPath $ConferirConfigJs -PathType Leaf)) {
  Anotar $false ('a configuração não foi conferida: falta {0} (rode o setup.ps1, que compila a API)' -f $ConferirConfigJs)
} else {
  $node = Exigir-Programa 'node'
  Invocar-Conferido 'node conferir-config.js' { & $node $ConferirConfigJs --config $ArquivoDeConfig } |
    ForEach-Object { Repassar $_ }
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

# --- As tarefas agendadas ----------------------------------------------------------------------------------------------

Conferir-Parte ('a tarefa {0}' -f $TarefaReabrir) { Conferir-Tarefa $TarefaReabrir 'Reabrir' $false }
Conferir-Parte ('a tarefa {0}' -f $TarefaAbrir) { Conferir-Tarefa $TarefaAbrir 'Abrir' $true }

# --- Outros lançadores do vMix no logon --------------------------------------------------------------------------------

Conferir-Parte 'os outros lançadores do vMix' {
  $achados = @()

  # As pastas Inicializar: a comum e a do usuário do vMix (o perfil vem do SID).
  $pastas = @([Environment]::GetFolderPath('CommonStartup'))
  if ($SidDoVmix) {
    $perfil = Get-CimInstance -ClassName Win32_UserProfile -Filter ("SID='{0}'" -f $SidDoVmix) | Select-Object -First 1
    if ($null -ne $perfil -and $perfil.LocalPath) {
      $pastas += Join-Path $perfil.LocalPath 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup'
    }
  }
  $shell = New-Object -ComObject WScript.Shell
  foreach ($pasta in $pastas) {
    if (-not (Test-Path -LiteralPath $pasta -PathType Container)) { continue }
    foreach ($arquivo in @(Get-ChildItem -LiteralPath $pasta -File -Force)) {
      $alvo = $arquivo.FullName
      if ($arquivo.Extension -eq '.lnk') {
        $atalho = $shell.CreateShortcut($arquivo.FullName)
        $alvo = '{0} {1}' -f $atalho.TargetPath, $atalho.Arguments
      }
      if (Abre-OVmix $alvo $ExeDoVmix) {
        $achados += ('{0} (pasta Inicializar) abre o vMix: tire-o de lá (o setup.ps1 o move para {1}\atalhos-antigos)' -f $arquivo.FullName, $PastaDeDados)
      }
    }
  }

  # Os valores Run do registro: da máquina (as duas vistas) e do usuário do vMix (se ele está logado).
  $chaves = @(
    'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
    'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
  )
  if ($SidDoVmix) {
    $doUsuario = 'Registry::HKEY_USERS\{0}' -f $SidDoVmix
    if (Test-Path -LiteralPath $doUsuario) {
      $chaves += ('{0}\Software\Microsoft\Windows\CurrentVersion\Run' -f $doUsuario)
    } else {
      Anotar $false 'o Run do usuário do vMix não foi conferido (ele não está logado): rode a conferência de novo com ele logado'
    }
  }
  foreach ($chave in $chaves) {
    if (-not (Test-Path -LiteralPath $chave)) { continue }
    $item = Get-Item -LiteralPath $chave
    foreach ($valor in $item.GetValueNames()) {
      if (Abre-OVmix ([string]$item.GetValue($valor)) $ExeDoVmix) {
        $achados += ('o valor {0} de {1} abre o vMix no logon: apague-o à mão (regedit)' -f $valor, ($chave -replace '^Registry::', ''))
      }
    }
  }

  # Outras tarefas agendadas que rodam o vMix.
  foreach ($tarefa in @(Get-ScheduledTask)) {
    if ($tarefa.TaskPath -eq '\' -and @($TarefaAbrir, $TarefaReabrir) -contains $tarefa.TaskName) { continue }
    foreach ($acao in @($tarefa.Actions)) {
      if (Abre-OVmix ('{0} {1}' -f $acao.Execute, $acao.Arguments) $ExeDoVmix) {
        $achados += ('a tarefa agendada {0}{1} também abre o vMix: desabilite-a ou apague-a à mão (Agendador de Tarefas)' -f $tarefa.TaskPath, $tarefa.TaskName)
        break
      }
    }
  }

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
