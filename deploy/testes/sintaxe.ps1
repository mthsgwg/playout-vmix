<#
  Lê cada script de deploy\ (e das pastas abaixo, menos deploy\bin) com o parser do PowerShell e termina com o código 1
  se algum tem erro de sintaxe. Não roda nenhum deles.

    powershell -NoProfile -File deploy\testes\sintaxe.ps1

  No Mac, pela imagem oficial do PowerShell no Docker (o parser do 7 lê o 5.1; o que só o 7 entende é o teste estático
  api/src/instalacao/scripts.spec.ts que pega):

    docker run --rm -v "$PWD/deploy:/deploy:ro" mcr.microsoft.com/powershell:lts-7.4-ubuntu-22.04 pwsh -NoProfile -File /deploy/testes/sintaxe.ps1
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$deploy = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $deploy 'bin'
$arquivos = @(Get-ChildItem -LiteralPath $deploy -Filter '*.ps1' -Recurse -File |
    Where-Object { -not $_.FullName.StartsWith($bin + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase) } |
    Sort-Object FullName)

$comErro = 0
foreach ($arquivo in $arquivos) {
  $tokens = $null
  $erros = $null
  [System.Management.Automation.Language.Parser]::ParseFile($arquivo.FullName, [ref]$tokens, [ref]$erros) | Out-Null
  if ($erros.Count -eq 0) {
    Write-Host ('ok    {0}' -f $arquivo.FullName)
  } else {
    $comErro++
    foreach ($erro in $erros) {
      Write-Host ('ERRO  {0}:{1}:{2}: {3}' -f $arquivo.FullName, $erro.Extent.StartLineNumber, $erro.Extent.StartColumnNumber, $erro.Message)
    }
  }
}

if ($arquivos.Count -eq 0) {
  Write-Host ('nenhum .ps1 em {0}' -f $deploy)
  exit 1
}
if ($comErro -gt 0) {
  Write-Host ('{0} de {1} script(s) com erro de sintaxe' -f $comErro, $arquivos.Count)
  exit 1
}
Write-Host ('{0} script(s) sem erro de sintaxe' -f $arquivos.Count)
exit 0
