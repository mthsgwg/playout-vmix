#Requires -RunAsAdministrator
<#
  Instala o NTV Playout nesta máquina (a do vMix), no padrão do NTV-GC: o serviço NTV-Playout pelo NSSM, as duas
  tarefas que abrem o vMix na sessão do usuário dele, o ffmpeg, a regra do firewall e os ajustes do Windows. No fim,
  roda a conferência (conferir.ps1).

    powershell -ExecutionPolicy Bypass -File setup.ps1 -Preset "D:\vMix\playout.vmix"
        [-UsuarioVmix DOMINIO\usuario] [-ProgramaVmix <vMix64.exe>] [-ArquivoFfmpeg <zip>] [-ArquivoNssm <zip>]
        [-Forcar]

  -UsuarioVmix    a conta do vMix; padrão: quem está logado na área de trabalho desta máquina (por RDP o Windows não
                  diz quem é: aí ele é obrigatório)
  -Preset         o preset do vMix (.vmix); obrigatório só quando a configuração ainda não existe
  -ProgramaVmix   padrão: C:\Program Files (x86)\vMix\vMix64.exe
  -ArquivoFfmpeg  o zip do ffmpeg já baixado (máquina sem internet, site fora do ar); o SHA-256 é conferido igual
  -ArquivoNssm    o zip do NSSM já baixado; idem
  -Forcar         segue mesmo com uma grade em andamento (o serviço para por alguns minutos: o ar pode piscar)

  Pré-requisitos: Node 20 ou mais novo, npm e Git no PATH (os mesmos do NTV-GC). O setup não instala nem troca o Node.

  Pode rodar de novo por cima (reinstalar, ou depois de atualizar o código): a configuração que já existe fica como
  está, o serviço e as tarefas são trocados, a regra do firewall não se repete e os atalhos já movidos não se movem de
  novo. Com uma grade em andamento (GET /api/no-ar: preparo ou no ar), não começa sem -Forcar. O serviço fica parado
  do build da API (passo 4; no passo 3, se o nssm.exe ou o ffmpeg precisam ser trocados) até ser instalado de novo
  (passo 6); se o setup para antes disso (erro ou Ctrl+C), ele é ligado de volta.

  Não redirecione a saída de erro (2>&1): no 5.1, um aviso do npm viraria erro e pararia o setup.

  Windows PowerShell 5.1: este arquivo é UTF-8 com BOM (sem o BOM, o 5.1 lê os acentos errado).
#>
param(
  [string]$UsuarioVmix,
  [string]$Preset,
  [string]$ProgramaVmix = 'C:\Program Files (x86)\vMix\vMix64.exe',
  [string]$ArquivoFfmpeg,
  [string]$ArquivoNssm,
  [switch]$Forcar
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
. "$PSScriptRoot\comum.ps1"
# O finally do fim liga o serviço de volta pelo ServiceController do .NET (num Ctrl+C, comandos não rodam mais).
Add-Type -AssemblyName System.ServiceProcess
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
$PastaAtalhosAntigos = Join-Path $PastaDeDados 'atalhos-antigos'
$OrigemDosAtalhos = Join-Path $PastaAtalhosAntigos 'origem.txt'
$ScriptDaTarefa = Join-Path $PastaDeDados 'reabrir-vmix.ps1'
$Utf8SemBom = New-Object System.Text.UTF8Encoding -ArgumentList $false

# O que o setup já fez com o serviço, para, se parar no meio, dizer como ele ficou (ou ligá-lo de volta). O
# Parar-OServico do comum.ps1 marca o ServicoParado.
$script:ServicoParado = $false
$script:ServicoRemovido = $false
$script:ServicoInstalado = $false
$script:Concluido = $false
# O ambiente do serviço que o passo 6 guardou antes do "nssm remove" e se já foi regravado (a central de avisos).
$ambienteGuardado = @()
$script:AmbienteRegravado = $false
# As linhas ATENÇÃO do setup (o Escrever-Linha do comum.ps1 conta; as da conferência, que roda à parte, não).
$script:LinhasDeAtencao = 0
$codigoDeSaida = 0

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

# Um icacls, com o código de saída conferido. A saída (traduzida, na página de código do console) não aparece; um
# erro sai na saída de erro, direto no console.
function Rodar-Icacls($rotuloDoIcacls, [string[]]$argumentosDoIcacls) {
  Invocar-Conferido ('icacls ({0})' -f $rotuloDoIcacls) { & icacls.exe @argumentosDoIcacls | Out-Null }
}

# Lê de volta as permissões dadas à pasta (as explícitas, não as herdadas): só as contas de $sidsEsperados podem ter
# uma. Uma a mais (dada à mão num teste, ou por quem criou a pasta antes do setup) para o setup, com o nome da conta:
# as pastas de dentro a herdariam, e o SYSTEM roda e escreve ali. Com $semHeranca, a pasta não pode herdar nada.
function Exigir-SoEstasPermissoes($pasta, [string[]]$sidsEsperados, [bool]$semHeranca) {
  $acl = Get-Acl -LiteralPath $pasta
  if ($semHeranca -and -not $acl.AreAccessRulesProtected) {
    throw ('{0} ainda herda as permissões da pasta de cima: rode o setup de novo (e, se continuar, veja com icacls)' -f $pasta)
  }
  $sobras = @()
  foreach ($regra in @($acl.GetAccessRules($true, $false, [System.Security.Principal.SecurityIdentifier]))) {
    $sid = [string]$regra.IdentityReference.Value
    if ($sidsEsperados -contains $sid) { continue }
    try {
      $conta = '{0} ({1})' -f $regra.IdentityReference.Translate([System.Security.Principal.NTAccount]).Value, $sid
    } catch {
      # Uma conta apagada ou de outro domínio: fica o SID.
      $conta = $sid
    }
    if ($sobras -notcontains $conta) { $sobras += $conta }
  }
  if ($sobras.Count -gt 0) {
    throw ('{0} ainda dá permissão a {1}, que não devia ter: tire-a (icacls com /remove) e rode o setup de novo' -f $pasta, ($sobras -join ', '))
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

  Escrever-Passo 1 'Pré-requisitos: node 20 ou mais novo, npm e git; o usuário do vMix; nenhuma grade no ar'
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
  # Por último: com uma grade em andamento (e sem -Forcar), o setup para aqui, antes de mexer em qualquer coisa.
  Exigir-SemGradeNoAr $Forcar.IsPresent

  # --- 2. Pastas e permissões ----------------------------------------------------------------------------------------

  Escrever-Passo 2 ('Pastas em {0} e quem pode mexer nelas e no código' -f $PastaDeDados)
  $ehLink = [System.IO.FileAttributes]::ReparsePoint
  if ((Test-Path -LiteralPath $PastaDeDados) -and ((Get-Item -LiteralPath $PastaDeDados -Force).Attributes -band $ehLink) -ne 0) {
    throw ('{0} é um link (junção), e ninguém cria um ali: apague-o e rode de novo' -f $PastaDeDados)
  }
  foreach ($nomeDaPasta in @('dados', 'logs', 'logs\tarefa', 'snapshots', 'ffmpeg', 'atalhos-antigos')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $PastaDeDados $nomeDaPasta) | Out-Null
  }
  Escrever-Resultado 'dados, logs, logs\tarefa, snapshots, ffmpeg e atalhos-antigos'

  # O serviço roda como SYSTEM o que está aqui (o ffmpeg) e escreve aqui (logs, banco, snapshots): quem não é
  # administrador só lê, senão plantaria um programa ou desviaria uma escrita do SYSTEM. Antes do icacls /T, nenhum link
  # dentro da pasta (o /T o seguiria até fora dela).
  $links = @(Links-Em $PastaDeDados)
  if ($links.Count -gt 0) {
    throw ('há link (junção ou link simbólico) em {0}, e ninguém cria um ali: apague {1} e rode de novo' -f $PastaDeDados, ($links -join ', '))
  }
  # O sentinela (Ruling R12): o usuário do vMix modifica tudo em snapshots, e o serviço (SYSTEM) apaga ali arquivos de
  # nome previsível. Uma pasta vazia ele poderia trocar por um ponto de montagem, e o próximo apagar do serviço cairia
  # onde ele quisesse; com este arquivo dentro, que ele não pode apagar (trancado abaixo), a pasta nunca fica vazia.
  # Criado antes do dono (Administradores) ser posto em tudo; nada no serviço o apaga (a varredura dos snapshots só
  # olha <input>-<n>.jpg).
  if (Test-Path -LiteralPath $SentinelaDosSnapshots) {
    if (-not (Test-Path -LiteralPath $SentinelaDosSnapshots -PathType Leaf)) {
      throw ('{0} existe e não é um arquivo: apague-o e rode de novo (o setup o cria)' -f $SentinelaDosSnapshots)
    }
  } else {
    $textoDoSentinela = 'Não apague: com este arquivo, a pasta snapshots nunca fica vazia (o setup.ps1 do NTV Playout o cria e o tranca).'
    [System.IO.File]::WriteAllText($SentinelaDosSnapshots, $textoDoSentinela + "`r`n", $Utf8SemBom)
  }
  # Dono: Administradores, em tudo (quem criou algo ali antes do setup perde o controle sobre isso).
  Rodar-Icacls 'dono da pasta de dados' @($PastaDeDados, '/setowner', '*S-1-5-32-544', '/T')
  # Sem herança: SYSTEM e Administradores com controle total; Usuários só leem e executam. Antes, o /reset (sem /T)
  # tira as permissões explícitas que a pasta já tinha (o /grant:r só troca as das três contas): quem criou a pasta
  # antes do setup, ou uma dada à mão, ficaria, e as pastas de dentro a herdariam.
  Rodar-Icacls 'pasta de dados, /reset' @($PastaDeDados, '/reset')
  Rodar-Icacls 'pasta de dados' @($PastaDeDados, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)(F)', '*S-1-5-32-544:(OI)(CI)(F)', '*S-1-5-32-545:(OI)(CI)(RX)')
  # O que está dentro volta a só herdar isso (tira as permissões a mais); a configuração tem as dela (passo 5).
  foreach ($item in @(Get-ChildItem -LiteralPath $PastaDeDados -Force)) {
    if ($item.FullName -eq $ArquivoDeConfig) { continue }
    Rodar-Icacls $item.Name @($item.FullName, '/reset', '/T')
  }
  # O sentinela sai do /reset /T acima herdando de snapshots, que ainda não dá nada ao usuário do vMix: trancado aqui,
  # antes do "Modificar" dele em snapshots (abaixo), ele nunca fica apagável. Sem herança, SYSTEM e Administradores com
  # controle total e Usuários só leem: o "Modificar" da pasta não inclui apagar o que está dentro (FILE_DELETE_CHILD),
  # e sem DELETE no próprio arquivo, ninguém além dos administradores o apaga ou renomeia.
  Rodar-Icacls 'snapshots\.nao-apagar' @($SentinelaDosSnapshots, '/inheritance:r', '/grant:r', '*S-1-5-18:(F)', '*S-1-5-32-544:(F)', '*S-1-5-32-545:(R)')
  # Em logs, o usuário do vMix só lê: ali o NSSM (SYSTEM) cria e renomeia os logs do serviço, e quem pode esvaziar a
  # pasta e trocá-la por uma junção faria essas escritas caírem onde quisesse. O /reset acima já tirou a permissão que
  # um setup anterior deu a ele em logs; o /remove:g garante, mesmo que a ordem mude.
  Rodar-Icacls 'logs, sem o usuário do vMix' @($PastaDeLogs, '/remove:g', ('*{0}' -f $SidDoVmix))
  # Ele escreve só em logs\tarefa (o log da tarefa, onde o SYSTEM não escreve) e em snapshots (o vMix dele grava ali o
  # SnapshotInput que o serviço pede, e o serviço lê e apaga).
  foreach ($nomeDaPasta in @('logs\tarefa', 'snapshots')) {
    Rodar-Icacls $nomeDaPasta @((Join-Path $PastaDeDados $nomeDaPasta), '/grant:r', ('*{0}:(OI)(CI)(M)' -f $SidDoVmix))
  }
  # Conferido de volta: na raiz, só as três contas e nenhuma herança; em logs, nenhuma permissão explícita a mais; em
  # logs\tarefa e snapshots, também o usuário do vMix; no sentinela, só as três e nenhuma herança.
  $tresContas = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-32-545')
  Exigir-SoEstasPermissoes $PastaDeDados $tresContas $true
  Exigir-SoEstasPermissoes $PastaDeLogs $tresContas $false
  foreach ($nomeDaPasta in @('logs\tarefa', 'snapshots')) {
    Exigir-SoEstasPermissoes (Join-Path $PastaDeDados $nomeDaPasta) ($tresContas + $SidDoVmix) $false
  }
  Exigir-SoEstasPermissoes $SentinelaDosSnapshots $tresContas $true
  Escrever-Resultado ('{0}: dono Administradores; SYSTEM e Administradores com controle total; Usuários só leem; {1} escreve em logs\tarefa e snapshots' -f $PastaDeDados, $UsuarioVmix)
  Escrever-Resultado ('{0}: só os administradores o apagam (a pasta snapshots nunca fica vazia)' -f $SentinelaDosSnapshots)

  # O código: o serviço roda <Raiz>\api\dist\main.js como SYSTEM, e o C:\ dá "Modificar" a todo usuário autenticado
  # nas pastas criadas nele. O dono fica como está: o git confere o dono do repositório.
  if ($Raiz.TrimEnd('\') -eq ([System.IO.Path]::GetPathRoot($Raiz)).TrimEnd('\')) {
    throw ('o repositório está na raiz do disco ({0}): clone-o numa pasta, por exemplo C:\ntv\playout-vmix' -f $Raiz)
  }
  # Como na pasta de dados: o /reset (sem /T, e sem mudar o dono) tira as permissões explícitas que já havia; o Windows
  # repassa a herança às pastas de dentro duas vezes (o node_modules leva alguns segundos).
  Rodar-Icacls 'pasta do código, /reset' @($Raiz, '/reset')
  Rodar-Icacls 'pasta do código' @($Raiz, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)(F)', '*S-1-5-32-544:(OI)(CI)(F)', '*S-1-5-32-545:(OI)(CI)(RX)')
  Exigir-SoEstasPermissoes $Raiz $tresContas $true
  Escrever-Resultado ('{0}: SYSTEM e Administradores com controle total; Usuários só leem (o dono fica)' -f $Raiz)

  # --- 3. NSSM e ffmpeg ----------------------------------------------------------------------------------------------

  Escrever-Passo 3 'NSSM 2.24 e ffmpeg 7.1.1, conferidos pelo SHA-256'
  if (Tem-OSha256 $Nssm $Sha256DoNssmExe) {
    Escrever-Resultado ('NSSM 2.24 já está em {0}' -f $Nssm)
  } else {
    # O serviço roda o próprio nssm.exe: trocá-lo com o serviço de pé daria "arquivo em uso".
    Parar-OServico 'o nssm.exe dele vai ser trocado' $Forcar.IsPresent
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
    Parar-OServico 'o ffprobe que ele usa vai ser trocado' $Forcar.IsPresent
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

  Escrever-Passo 4 'Build das telas e da API (npm ci e npm run build) e cópia das telas'
  # As telas com o serviço de pé; o serviço para no npm ci da API e fica parado até o passo 6 (o mesmo do atualizar.ps1).
  Gerar-TelasEApi $npm $Forcar.IsPresent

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
  # Em qualquer caso: só SYSTEM e Administradores (controle total) e o usuário do vMix (leitura: a tarefa lê dela o
  # programa e o preset), e mais ninguém. O /reset tira as permissões dadas à mão a outros (um usuário do vMix
  # anterior, por exemplo); depois, sem a herança, só as três. O usuário vai pelo SID, que não depende de como o nome
  # foi escrito.
  Rodar-Icacls 'configuração, /reset' @($ArquivoDeConfig, '/reset')
  Rodar-Icacls 'configuração' @($ArquivoDeConfig, '/inheritance:r', '/grant:r', '*S-1-5-18:(F)', '*S-1-5-32-544:(F)', ('*{0}:(R)' -f $SidDoVmix))
  Escrever-Resultado ('acesso: SYSTEM e Administradores (controle total), {0} (leitura) e mais ninguém' -f $UsuarioVmix)

  # --- 6. Serviço ----------------------------------------------------------------------------------------------------

  Escrever-Passo 6 ('Serviço {0} pelo NSSM' -f $NomeDoServico)
  # O ambiente do serviço (a central de avisos e o proxy, que o avisos.ps1 pôs, e o que mais estiver lá) sai com o
  # "nssm remove": guardado antes, sem o NODE_ENV (o "nssm set" abaixo o põe de novo), e regravado depois. Só na
  # memória: as linhas têm a chave da central.
  if ($null -ne (Get-Service -Name $NomeDoServico -ErrorAction SilentlyContinue)) {
    Parar-OServico 'reinstalação' $Forcar.IsPresent
    $ambienteGuardado = @(Ler-AmbienteDoServico | Where-Object { $_ -notmatch '^NODE_ENV=' })
    Invocar-Conferido 'nssm remove' { & $Nssm remove $NomeDoServico confirm | Out-Null }
    $script:ServicoRemovido = $true
    # Com a janela Serviços aberta, ele fica "marcado para remoção", e o "nssm install" falharia.
    if (-not (Servico-Sumiu 15)) {
      throw ('o Windows ainda não apagou o serviço {0} (ficou marcado para remoção): feche a janela Serviços (services.msc) e o Gerenciador de Tarefas e rode o setup de novo' -f $NomeDoServico)
    }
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
  if ($ambienteGuardado.Count -gt 0) {
    # Pelo registro, como o avisos.ps1: a chave não passa por linha de comando. Se não der, o serviço sobe sem a central
    # (os avisos ficam no log), e o fim do setup diz para rodar o avisos.bat.
    try {
      Gravar-AmbienteDoServico (@('NODE_ENV=production') + $ambienteGuardado)
      $script:AmbienteRegravado = $true
      Escrever-Resultado ('ambiente do serviço: NODE_ENV=production e as {0} linha(s) da instalação anterior ({1})' -f $ambienteGuardado.Count, ((@($ambienteGuardado | ForEach-Object { Nome-DaLinha $_ })) -join ', '))
    } catch {
      Escrever-Linha $false ('não consegui regravar no serviço as {0} linha(s) do ambiente anterior ({1}): rode deploy\avisos.bat' -f $ambienteGuardado.Count, $_.Exception.Message)
    }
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
  Copiar-ScriptsDaTarefa
  Escrever-Resultado 'as tarefas rodam esta cópia, sem depender da pasta do código'

  # --- 8. As duas tarefas --------------------------------------------------------------------------------------------

  Escrever-Passo 8 ('Tarefas {0} e {1} ({2}, interativas)' -f $TarefaReabrir, $TarefaAbrir, $UsuarioVmix)
  Registrar-Tarefa $TarefaReabrir 'Reabrir' 'NTV Playout: fecha e abre de novo o vMix com o preset. Disparada pelo serviço NTV-Playout (sem gatilho).' $null
  Registrar-Tarefa $TarefaAbrir 'Abrir' 'NTV Playout: abre o vMix com o preset no logon, se ele ainda não estiver aberto.' (New-ScheduledTaskTrigger -AtLogOn -User $UsuarioVmix)
  Escrever-Resultado ('{0} sem gatilho (o serviço a dispara); {1} no logon de {2}' -f $TarefaReabrir, $TarefaAbrir, $UsuarioVmix)

  # --- 9. Outros lançadores do vMix ----------------------------------------------------------------------------------

  Escrever-Passo 9 'Outros lançadores do vMix no logon (um lançador só: a tarefa de abrir)'
  $exeDoVmix = Exe-DoVmix $ArquivoDeConfig ([System.IO.Path]::GetFileName($ProgramaVmix))
  Ajustar 'os atalhos das pastas Inicializar' {
    # A pasta Inicializar comum e a do usuário do vMix; a varredura é a mesma do conferir.ps1.
    $pastas = @(Pastas-Inicializar $SidDoVmix)
    if ($pastas.Count -lt 2) {
      Escrever-Resultado ('{0} ainda não tem perfil nesta máquina: a pasta Inicializar dele não foi olhada' -f $UsuarioVmix)
    }
    $linhasDaOrigem = @()
    if (Test-Path -LiteralPath $OrigemDosAtalhos -PathType Leaf) {
      $linhasDaOrigem = @([System.IO.File]::ReadAllLines($OrigemDosAtalhos, [System.Text.Encoding]::UTF8))
    }
    $movidos = 0
    foreach ($arquivo in @(Inicializar-QueAbremOVmix $pastas $exeDoVmix)) {
      if ($arquivo.Extension -ne '.lnk') {
        Escrever-Linha $false ('{0} (pasta Inicializar) abre o vMix e não é atalho: tire-o de lá à mão' -f $arquivo.FullName)
        continue
      }
      # Os já movidos estão em atalhos-antigos, fora das pastas olhadas. Um que voltou para a pasta Inicializar é outro
      # lançador: vai também, com outro nome se o dele já está lá.
      $pasta = $arquivo.DirectoryName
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
    if ($movidos -eq 0) {
      Escrever-Resultado ('nenhum atalho do {0} nas pastas Inicializar' -f $exeDoVmix)
    }
  }
  Ajustar 'os valores Run e as outras tarefas' {
    # Não mexo: só listo, para tirar à mão (a mesma varredura do conferir.ps1).
    $chaves = $ChavesRunDaMaquina
    $doUsuario = Chave-RunDoUsuario $SidDoVmix
    if ($doUsuario) {
      $chaves += $doUsuario
    } else {
      Escrever-Resultado 'o Run do usuário do vMix não foi olhado (ele não está logado): a conferência olha quando ele estiver'
    }
    $achados = @(Outros-LancadoresDoVmix $chaves $exeDoVmix)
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
  $resumoDaCentral = Resumo-DaCentral @(Ler-AmbienteDoServico)
  if ($resumoDaCentral) {
    Escrever-Linha $true $resumoDaCentral
  } else {
    Escrever-Linha $false 'sem a central de avisos: rode deploy\avisos.bat'
  }
  $telas = 'Telas: http://localhost:{0} (ou http://{1}:{0} na rede).' -f $Porta, $env:COMPUTERNAME.ToLower()
  if ($script:LinhasDeAtencao -gt 0) {
    # Um serviço que não subiu, um ajuste do Windows que não deu: a instalação terminou, mas não está toda certa.
    Write-Host ('Instalado, com atenção (veja acima). {0}' -f $telas) -ForegroundColor Yellow
  } else {
    Write-Host ('Instalado. {0}' -f $telas) -ForegroundColor Green
  }
  $script:Concluido = $true
} catch {
  $codigoDeSaida = 1
  Write-Host ''
  Write-Host ('A instalação parou: {0}' -f $_.Exception.Message) -ForegroundColor Red
  Write-Host ('    ({0}, linha {1})' -f [System.IO.Path]::GetFileName([string]$_.InvocationInfo.ScriptName), $_.InvocationInfo.ScriptLineNumber) -ForegroundColor Red
  Write-Host 'Acerte o que a mensagem diz e rode o setup.ps1 de novo (ele pode rodar por cima).' -ForegroundColor Red
} finally {
  # Também no Ctrl+C, que o catch não vê. Num Ctrl+C, o PowerShell não roda mais comando nenhum (cmdlet nem função):
  # aqui só há instruções e o .NET (o ServiceController e o Console).
  if (-not $script:Concluido) {
    $aviso = $null
    try {
      $controle = [System.ServiceProcess.ServiceController]::new($NomeDoServico)
      $parado = [System.ServiceProcess.ServiceControllerStatus]::Stopped
      $rodando = [System.ServiceProcess.ServiceControllerStatus]::Running
      if ($script:ServicoParado -and -not $script:ServicoRemovido) {
        # Parado no passo 3 ou 4 e ainda não removido: o serviço anterior volta.
        if ($controle.Status -eq $parado) {
          $controle.Start()
          $controle.WaitForStatus($rodando, [System.TimeSpan]::FromSeconds(30))
          $aviso = 'O serviço {0}, que o setup tinha parado, foi ligado de novo (se o build parou no meio, ele pode não ficar de pé: veja {1}\playout.err.log).' -f $NomeDoServico, $PastaDeLogs
        } else {
          $aviso = 'O serviço {0}, que o setup tinha parado, está {1}.' -f $NomeDoServico, $controle.Status
        }
      } elseif ($script:ServicoRemovido -and -not $script:ServicoInstalado) {
        $aviso = 'O serviço {0} foi removido e ainda não foi instalado de novo: rode o setup de novo.' -f $NomeDoServico
      } elseif ($script:ServicoInstalado -and $controle.Status -ne $rodando) {
        $aviso = 'O serviço {0} foi instalado de novo e está {1}: rode o setup de novo.' -f $NomeDoServico, $controle.Status
      }
    } catch {
      $aviso = 'O serviço {0} pode ter ficado parado: não consegui ligá-lo de novo nem ver como ele está ({1}).' -f $NomeDoServico, $_.Exception.Message
    }
    if ($aviso -and $ambienteGuardado.Count -gt 0 -and -not $script:AmbienteRegravado) {
      $aviso = $aviso + ' A central de avisos saiu com o serviço: depois do setup, rode o deploy\avisos.bat.'
    }
    if ($aviso) {
      [Console]::ForegroundColor = [System.ConsoleColor]::Yellow
      [Console]::WriteLine($aviso)
      [Console]::ResetColor()
    }
  }
}
exit $codigoDeSaida
