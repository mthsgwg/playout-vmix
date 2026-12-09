# S3/S6 — encerrar e reabrir o vMix com um preset, medir até a API responder,
# e conferir/religar a saída externa (SDI). Só na máquina de teste.
param(
  [string]$Exe = "C:\Program Files (x86)\vMix\vMix64.exe",
  [Parameter(Mandatory = $true)][string]$Preset,
  [string]$Url = "http://127.0.0.1:8088/api/",
  [string]$Log = ""
)

# Log na pasta do script: como serviço ou tarefa agendada, a pasta atual é C:\Windows\System32.
if (-not $Log) {
  $Log = Join-Path $PSScriptRoot ("s3-{0}-{1}.log" -f $env:USERNAME, (Get-Date -Format "yyyyMMdd-HHmmss"))
}

function Registrar([string]$m) {
  $linha = "{0} {1}" -f (Get-Date -Format o), $m
  Write-Host $linha
  Add-Content -Path $Log -Value $linha
}

function LerXml {
  try { return (Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2).Content } catch { return $null }
}

function Externo([string]$xml) {
  return [regex]::Match($xml, '<external>(.*?)</external>').Groups[1].Value
}

$sessao = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
Registrar "script na sessão $sessao, usuário $env:USERNAME"

Registrar "encerrando vMix"
taskkill /IM vMix64.exe /F 2>&1 | Out-Null
Start-Sleep -Seconds 2

$t0 = Get-Date
Start-Process -FilePath $Exe -ArgumentList ('"{0}"' -f $Preset)
Registrar "vMix iniciado com $Preset"

$xml = $null
while (((Get-Date) - $t0).TotalSeconds -lt 180) {
  $xml = LerXml
  if ($xml) { break }
  Start-Sleep -Milliseconds 500
}
if (-not $xml) { Registrar "API NÃO respondeu em 180 s"; exit 1 }
Registrar ("API respondeu em {0:N1} s" -f ((Get-Date) - $t0).TotalSeconds)

$ext = Externo $xml
Registrar "saída externa ao abrir: '$ext'"
if ($ext -ne "True") {
  $t1 = Get-Date
  try { Invoke-WebRequest -Uri ("{0}?Function=StartExternal" -f $Url) -UseBasicParsing | Out-Null } catch { Registrar "StartExternal falhou: $_" }
  while (((Get-Date) - $t1).TotalSeconds -lt 30) {
    $xml = LerXml
    if ($xml -and (Externo $xml) -eq "True") { break }
    Start-Sleep -Milliseconds 250
  }
  Registrar ("depois do StartExternal: '{0}' em {1:N1} s" -f (Externo $xml), ((Get-Date) - $t1).TotalSeconds)
}

$proc = Get-Process vMix64 -ErrorAction SilentlyContinue | Select-Object -First 1
if ($proc) {
  Registrar ("processo vMix: sessão {0}, janela '{1}'" -f $proc.SessionId, $proc.MainWindowTitle)
} else {
  Registrar "processo vMix64 não encontrado"
}
Registrar ("tempo total sem vMix: {0:N1} s" -f ((Get-Date) - $t0).TotalSeconds)
