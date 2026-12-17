import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Teste estático dos scripts do Windows (`deploy/`): o Mac não roda o Windows PowerShell 5.1, então o que dá para
 * conferir pelo texto é conferido aqui (BOM, sintaxe só do PowerShell 7, as duas primeiras linhas, `#Requires`, `.bat`
 * em ASCII). Vale para `deploy/**` inteiro (`deploy/testes` também), menos `deploy/bin` (os binários baixados).
 */

const RAIZ = join(__dirname, '..', '..', '..');
const DEPLOY = join(RAIZ, 'deploy');
const BIN = join(DEPLOY, 'bin');

/** Os scripts que esta tarefa escreve: sem eles, os testes abaixo passariam sem olhar nada. */
const SCRIPTS_DESTA_TAREFA = ['comum.ps1', 'conferir.ps1', 'reabrir-vmix.ps1', 'testes/sintaxe.ps1'];

/** Os que mexem no Windows inteiro e só rodam como administrador. */
const DE_ADMINISTRADOR = ['setup.ps1', 'atualizar.ps1', 'reiniciar.ps1', 'desinstalar.ps1', 'conferir.ps1', 'avisos.ps1'];

/** Os arquivos com a extensão, em `deploy/` e abaixo, menos `deploy/bin`. */
function arquivosDe(extensao: string, pasta = DEPLOY): string[] {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
    const caminho = join(pasta, e.name);
    if (e.isDirectory()) return caminho === BIN ? [] : arquivosDe(extensao, caminho);
    return e.name.toLowerCase().endsWith(extensao) ? [caminho] : [];
  });
}

/** O nome do arquivo a partir de `deploy/`, com `/`. */
const nome = (arquivo: string): string => relative(DEPLOY, arquivo).split(sep).join('/');

/** O texto do script, sem o BOM (o PowerShell o tira antes de ler; o `readFileSync` não). */
const lerScript = (arquivo: string): string => readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '');

// O PowerShell aceita as aspas tipográficas como aspas de verdade: um texto com elas abre ou fecha a string.
const ASPAS_SIMPLES = new Set(["'", '\u2018', '\u2019', '\u201A', '\u201B']);
const ASPAS_DUPLAS = new Set(['"', '\u201C', '\u201D', '\u201E']);
/** Depois destes (ou no começo da linha), um `#` começa um comentário. */
const ANTES_DE_COMENTARIO = /[\s;(){}|&,=]/;

/** Troca o trecho por espaços, mas deixa as quebras de linha (os números das linhas não mudam). */
const apagar = (trecho: string): string => trecho.replace(/[^\n]/g, ' ');

/**
 * O código do PowerShell sem os comentários (`# ...` e `<# ... #>`), e, com `semStrings`, também sem as strings (`'...'`,
 * `"..."` e as here-strings `@'...'@` e `@"..."@`). O que sai é trocado por espaços.
 */
function limpar(codigo: string, semStrings: boolean): string {
  let saida = '';
  let i = 0;
  const fimDaString = (inicio: number, fim: number): void => {
    const trecho = codigo.slice(inicio, fim);
    saida += semStrings ? apagar(trecho) : trecho;
    i = fim;
  };
  while (i < codigo.length) {
    const c = codigo[i];
    const anterior = i === 0 ? '\n' : codigo[i - 1];
    if (c === '<' && codigo[i + 1] === '#') {
      const fim = codigo.indexOf('#>', i + 2);
      const ate = fim === -1 ? codigo.length : fim + 2;
      saida += apagar(codigo.slice(i, ate));
      i = ate;
    } else if (c === '#' && ANTES_DE_COMENTARIO.test(anterior)) {
      const fim = codigo.indexOf('\n', i);
      const ate = fim === -1 ? codigo.length : fim;
      saida += apagar(codigo.slice(i, ate));
      i = ate;
    } else if (c === '@' && (codigo[i + 1] === "'" || codigo[i + 1] === '"') && /^[ \t]*\r?\n/.test(codigo.slice(i + 2))) {
      // Here-string: termina numa linha que começa com a aspa e o `@`.
      const fecho = new RegExp(`\\n${codigo[i + 1]}@`).exec(codigo.slice(i + 2));
      fimDaString(i, fecho === null ? codigo.length : i + 2 + fecho.index + fecho[0].length);
    } else if (ASPAS_SIMPLES.has(c)) {
      let j = i + 1;
      while (j < codigo.length) {
        if (ASPAS_SIMPLES.has(codigo[j])) {
          if (ASPAS_SIMPLES.has(codigo[j + 1] ?? '')) j += 2;
          else break;
        } else j += 1;
      }
      fimDaString(i, Math.min(j + 1, codigo.length));
    } else if (ASPAS_DUPLAS.has(c)) {
      let j = i + 1;
      while (j < codigo.length) {
        if (codigo[j] === '`') j += 2;
        else if (ASPAS_DUPLAS.has(codigo[j])) {
          if (ASPAS_DUPLAS.has(codigo[j + 1] ?? '')) j += 2;
          else break;
        } else j += 1;
      }
      fimDaString(i, Math.min(j + 1, codigo.length));
    } else if (c === '`') {
      saida += codigo.slice(i, i + 2);
      i += 2;
    } else {
      saida += c;
      i += 1;
    }
  }
  return saida;
}

/** O que só o PowerShell 7 entende (`??`, `??=`, `?.`, `&&` e `||` entre comandos), fora de comentários e strings. */
function sintaxeDo7(codigo: string): string[] {
  const limpo = limpar(codigo, true);
  return [...limpo.matchAll(/\?\?|\?\.|&&|\|\|/g)].map((m) => {
    const linha = limpo.slice(0, m.index).split('\n').length;
    return `linha ${linha}: ${m[0]}`;
  });
}

describe('scripts do Windows (deploy/)', () => {
  it('todo deploy/*.ps1 começa com o BOM do UTF-8', () => {
    const scripts = arquivosDe('.ps1');
    expect(scripts.map(nome)).toEqual(expect.arrayContaining(SCRIPTS_DESTA_TAREFA));
    const semBom = scripts.filter((arquivo) => {
      const inicio = readFileSync(arquivo).subarray(0, 3);
      return !(inicio[0] === 0xef && inicio[1] === 0xbb && inicio[2] === 0xbf);
    });
    expect(semBom.map(nome)).toEqual([]);
  });

  it('nenhum deploy/*.ps1 usa sintaxe só do PowerShell 7 (??, ?., && e || entre comandos)', () => {
    // O detector acha o que deve e não confunde comentário nem string com código.
    expect(sintaxeDo7('$a = $b ?? 1\nnpm ci && npm run build\n$c?.d\nx || y')).toEqual([
      'linha 1: ??',
      'linha 2: &&',
      'linha 3: ?.',
      'linha 4: ||',
    ]);
    expect(
      sintaxeDo7("# a ?? b\n<# c && d\n#>\n'e || f' \"g ?. h\" \u2018i ?? j\u2019\n@'\nk && l\n'@\nWrite-Host \"`\" && \"\n"),
    ).toEqual([]);

    const achados = arquivosDe('.ps1').flatMap((arquivo) =>
      sintaxeDo7(lerScript(arquivo)).map((achado) => `${nome(arquivo)}, ${achado}`),
    );
    expect(achados).toEqual([]);
  });

  it('todo deploy/*.ps1 põe $ErrorActionPreference = Stop e a saída do console em UTF-8', () => {
    const faltando = arquivosDe('.ps1').flatMap((arquivo) => {
      const codigo = limpar(lerScript(arquivo), false);
      const falta: string[] = [];
      if (!/^\s*\$ErrorActionPreference\s*=\s*'Stop'\s*$/im.test(codigo)) falta.push('$ErrorActionPreference');
      if (!/^\s*\[Console\]::OutputEncoding\s*=\s*\[System\.Text\.Encoding\]::UTF8\s*$/im.test(codigo)) {
        falta.push('[Console]::OutputEncoding');
      }
      return falta.map((f) => `${nome(arquivo)}: ${f}`);
    });
    expect(faltando).toEqual([]);
  });

  it('setup, atualizar, reiniciar, desinstalar, conferir e avisos têm #Requires -RunAsAdministrator', () => {
    const existentes = DE_ADMINISTRADOR.filter((arquivo) => existsSync(join(DEPLOY, arquivo)));
    expect(existentes).toEqual(DE_ADMINISTRADOR);
    const sem = existentes.filter(
      (arquivo) => !/^#Requires\s+-RunAsAdministrator\s*$/im.test(lerScript(join(DEPLOY, arquivo))),
    );
    expect(sem).toEqual([]);
  });

  it('cada .bat do operador chama o .ps1 de mesmo nome, que existe', () => {
    const bats = arquivosDe('.bat').map(nome);
    expect(bats).toEqual(expect.arrayContaining(['atualizar.bat', 'reiniciar.bat', 'avisos.bat']));
    const semPs1 = bats.filter((bat) => {
      const ps1 = bat.replace(/\.bat$/, '.ps1');
      const texto = readFileSync(join(DEPLOY, bat), 'utf8');
      return !existsSync(join(DEPLOY, ps1)) || !texto.includes(`%~dp0${ps1}`);
    });
    expect(semPs1).toEqual([]);
  });

  it('o desinstalar apaga todos os atalhos que o criar-atalhos põe na área de trabalho', () => {
    const criados = [...lerScript(join(DEPLOY, 'criar-atalhos.ps1')).matchAll(/Join-Path \$AreaDeTrabalho '([^']+)'/g)].map(
      (m) => m[1],
    );
    expect(criados).toEqual(['Playout.url', 'Atualizar Playout.lnk', 'Reiniciar Playout.lnk']);
    const lista = /\$AtalhosDoPlayout = @\(([^)]*)\)/.exec(lerScript(join(DEPLOY, 'desinstalar.ps1')))?.[1] ?? '';
    const apagados = [...lista.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(apagados).toEqual(criados);
  });

  it('todo deploy/*.bat é ASCII', () => {
    const naoAscii = arquivosDe('.bat').filter((arquivo) => readFileSync(arquivo).some((byte) => byte > 0x7f));
    expect(naoAscii.map(nome)).toEqual([]);
  });

  describe('o que a revisão final fixou (só o texto: o resto é no roteiro da máquina de teste)', () => {
    /** O código do script sem os comentários (as strings ficam). */
    const codigo = (arquivo: string): string => limpar(lerScript(join(DEPLOY, arquivo)), false);
    /** A posição do trecho no código; falha o teste se ele não está lá, ou se está mais de uma vez. */
    const posicao = (texto: string, trecho: string): number => {
      const i = texto.indexOf(trecho);
      expect([trecho, i >= 0 && texto.indexOf(trecho, i + 1) === -1]).toEqual([trecho, true]);
      return i;
    };

    it('R12: o setup cria o snapshots\\.nao-apagar antes do dono, e o tranca depois do /reset /T e antes do "Modificar" do usuário do vMix em snapshots', () => {
      expect(codigo('comum.ps1')).toContain("$SentinelaDosSnapshots = $PastaDeDados + '\\snapshots\\.nao-apagar'");
      const setup = codigo('setup.ps1');
      const cria = posicao(setup, '[System.IO.File]::WriteAllText($SentinelaDosSnapshots,');
      const dono = posicao(setup, "'/setowner', '*S-1-5-32-544', '/T'");
      const reset = posicao(setup, "Rodar-Icacls $item.Name @($item.FullName, '/reset', '/T')");
      const tranca = posicao(
        setup,
        "@($SentinelaDosSnapshots, '/inheritance:r', '/grant:r', '*S-1-5-18:(F)', '*S-1-5-32-544:(F)', '*S-1-5-32-545:(R)')",
      );
      const modificar = posicao(setup, "('*{0}:(OI)(CI)(M)' -f $SidDoVmix)");
      const confere = posicao(setup, 'Exigir-SoEstasPermissoes $SentinelaDosSnapshots $tresContas $true');
      expect([cria < dono, reset < tranca, tranca < modificar, modificar < confere]).toEqual([true, true, true, true]);

      const conferir = codigo('conferir.ps1');
      expect(conferir).toContain('Get-Acl -LiteralPath $SentinelaDosSnapshots');
      expect(conferir).toContain('AreAccessRulesProtected');
    });

    it('R14: a tarefa não fecha o vMix aberto há menos de 90 s', () => {
      expect(codigo('reabrir-vmix.ps1')).toMatch(/^\$AindaAbrindoS = 90$/m);
    });

    it('o conferir-config.js roda dentro de um Conferir-Parte: um código diferente de 0 vira ATENÇÃO, não para a conferência', () => {
      const conferir = codigo('conferir.ps1');
      const parte = posicao(conferir, "Conferir-Parte 'a configuração' {");
      const fim = conferir.indexOf('\n}\n', parte);
      expect(conferir.slice(parte, fim)).toContain("Invocar-Conferido 'node conferir-config.js'");
    });

    it('setup e desinstalar terminam em amarelo com uma ATENÇÃO; o desinstalar não sugere /T na pasta de dados', () => {
      expect(codigo('comum.ps1')).toContain('$script:LinhasDeAtencao++');
      expect(codigo('setup.ps1')).toContain("'Instalado, com atenção (veja acima). {0}'");
      const desinstalar = codigo('desinstalar.ps1');
      expect(desinstalar).toContain("'Desinstalado, com atenção (veja acima).'");
      expect(desinstalar).toContain(`Escrever-Comando ('icacls "{0}" /reset' -f $PastaDeDados)`);
      expect(desinstalar).not.toContain(`'icacls "{0}" /reset /T' -f $PastaDeDados`);
    });
  });

  describe('a central de avisos no ambiente do serviço (avisos.ps1, setup, atualizar e conferir)', () => {
    /** O código do script sem os comentários (as strings ficam). */
    const codigo = (arquivo: string): string => limpar(lerScript(join(DEPLOY, arquivo)), false);
    /** O código sem os comentários e sem as strings: só o que roda. */
    const soComandos = (arquivo: string): string => limpar(lerScript(join(DEPLOY, arquivo)), true);
    /** Um padrão escrito no script como `$Nome = '...'`, como regex do .NET (o -match do PowerShell não vê a caixa). */
    const padraoDoScript = (arquivo: string, nomeDaVariavel: string): RegExp => {
      const achado = new RegExp(`^\\$${nomeDaVariavel} = '([^']+)'$`, 'm').exec(codigo(arquivo));
      expect([nomeDaVariavel, achado !== null]).toEqual([nomeDaVariavel, true]);
      return new RegExp(achado?.[1] ?? '', 'i');
    };

    it('avisos.ps1 lê a chave com Read-Host -AsSecureString e nenhuma linha que escreve mostra $chaveDoProjeto', () => {
      const codigoDoAvisos = lerScript(join(DEPLOY, 'avisos.ps1'));
      expect(codigoDoAvisos).toMatch(/Read-Host[^\n]*-AsSecureString/);
      const escreve = /Write-Host|Write-Output|Escrever-|Out-File|Set-Content|Add-Content/;
      expect(codigoDoAvisos.split('\n').filter((l) => escreve.test(l) && l.includes('chaveDoProjeto'))).toEqual([]);
      // Nem a chave digitada antes de conferida, nem a senha do proxy, nem o proxy com ela.
      const segredos = /\$(digitada|senhaDoProxy|proxy|resposta)\b/;
      expect(codigoDoAvisos.split('\n').filter((l) => escreve.test(l) && segredos.test(l))).toEqual([]);
      expect(codigoDoAvisos).not.toMatch(/Start-Transcript/);
      expect(codigoDoAvisos).not.toMatch(/-Verbose\b/);
    });

    it('a chave nunca passa por linha de comando: o avisos.ps1 grava pelo Set-ItemProperty do comum.ps1 e solta a cópia da chave', () => {
      // Nenhum programa de fora no avisos.ps1 que pudesse receber a chave (nssm, reg, setx, cmd).
      expect(soComandos('avisos.ps1')).not.toMatch(/\bnssm\b|\breg(\.exe)?\b|\bsetx\b|\bcmd(\.exe)?\b|Start-Process/i);
      expect(codigo('avisos.ps1')).toContain('Gravar-AmbienteDoServico');
      expect(codigo('comum.ps1')).toMatch(
        /Set-ItemProperty -LiteralPath \$ChaveDoServico -Name AppEnvironmentExtra -Type MultiString/,
      );
      // A chave em texto vem do SecureString por um BSTR, que é zerado e solto no finally.
      const avisos = codigo('avisos.ps1');
      const bstr = avisos.indexOf('SecureStringToBSTR');
      const solta = avisos.indexOf('ZeroFreeBSTR');
      expect([bstr >= 0, solta > bstr, avisos.lastIndexOf('finally', solta) > bstr]).toEqual([true, true, true]);
    });

    it('o comum.ps1 tem a chave do serviço no registro e as sete variáveis da central', () => {
      const comum = codigo('comum.ps1');
      expect(comum).toContain("$ChaveDoServico = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\{0}\\Parameters' -f $NomeDoServico");
      expect(comum).toContain(
        "$VariaveisDaCentral = @('AVISOS_URL', 'AVISOS_CHAVE', 'AVISOS_AMBIENTE', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_USE_SYSTEM_CA')",
      );
      expect(codigo('setup.ps1')).not.toMatch(/^\s*\$ChaveDoServico\s*=/m);
    });

    it('nenhum script de deploy grava HTTP_PROXY', () => {
      const gravam = arquivosDe('.ps1').filter((arquivo) => /\bHTTP_PROXY=/i.test(lerScript(arquivo)));
      expect(gravam.map(nome)).toEqual([]);
    });

    it('nenhum script de deploy fala mais do Telegram', () => {
      const falam = [...arquivosDe('.ps1'), ...arquivosDe('.bat')].filter((arquivo) =>
        /telegram/i.test(readFileSync(arquivo, 'utf8')),
      );
      expect(falam.map(nome)).toEqual([]);
    });

    it('o setup guarda o ambiente antes do nssm remove e o regrava depois do nssm set', () => {
      const setup = codigo('setup.ps1');
      const guarda = setup.indexOf('Ler-AmbienteDoServico');
      const remove = setup.indexOf("Invocar-Conferido 'nssm remove'");
      const ultimoSet = setup.lastIndexOf("'nssm set {0}'");
      const regrava = setup.indexOf('Gravar-AmbienteDoServico');
      expect([guarda >= 0, remove >= 0, ultimoSet >= 0, regrava >= 0]).toEqual([true, true, true, true]);
      expect([guarda < remove, remove < ultimoSet, ultimoSet < regrava]).toEqual([true, true, true]);
      // Sem o NODE_ENV guardado (o nssm set o põe de novo), e ele volta na frente das linhas guardadas.
      expect(setup).toMatch(/Ler-AmbienteDoServico[^\n]*-notmatch '\^NODE_ENV='/);
      expect(setup).toContain("Gravar-AmbienteDoServico (@('NODE_ENV=production') + $ambienteGuardado)");
    });

    it('setup, atualizar e conferir mostram o Resumo-DaCentral', () => {
      for (const arquivo of ['setup.ps1', 'atualizar.ps1']) {
        const texto = codigo(arquivo);
        expect([arquivo, texto.includes('Resumo-DaCentral')]).toEqual([arquivo, true]);
        expect([arquivo, texto.includes("'sem a central de avisos: rode deploy\\avisos.bat'")]).toEqual([arquivo, true]);
      }
      const conferir = codigo('conferir.ps1');
      const parte = conferir.indexOf("Conferir-Parte 'a central de avisos' {");
      expect(parte).toBeGreaterThanOrEqual(0);
      const bloco = conferir.slice(parte, conferir.indexOf('\n}\n', parte));
      expect(bloco).toContain('Resumo-DaCentral');
      expect(bloco).toContain('/api/servicos');
      expect(bloco).toContain('NODE_USE_ENV_PROXY');
      expect(bloco).toContain('NODE_USE_SYSTEM_CA');
      expect(bloco).toContain('HTTP_PROXY');
    });

    it('o Resumo-DaCentral nunca mostra a chave nem o usuário e a senha do proxy: só o ambiente e o host:porta', () => {
      const comum = codigo('comum.ps1');
      const funcao = (nomeDaFuncao: string): string => {
        const inicio = comum.indexOf(`function ${nomeDaFuncao}`);
        expect([nomeDaFuncao, inicio >= 0]).toEqual([nomeDaFuncao, true]);
        return comum.slice(inicio, comum.indexOf('\n}\n', inicio));
      };
      const retornos = (texto: string): string[] => [...texto.matchAll(/\breturn\b([^\n]*)/g)].map((m) => m[1].trim());

      expect(retornos(funcao('Resumo-DaCentral'))).toEqual([
        '$null',
        "('central de avisos configurada ({0}, proxy {1})' -f $ambiente, (Proxy-SemSegredo $proxy))",
        "('central de avisos configurada ({0})' -f $ambiente)",
      ]);
      // Do proxy, só o host e a porta; um proxy que não se lê como URL não é repetido (pode ter a senha).
      const semSegredo = retornos(funcao('Proxy-SemSegredo'));
      expect(semSegredo).toContain("('{0}:{1}' -f $uri.Host, $uri.Port)");
      expect(semSegredo.filter((r) => r.includes('$') && !r.includes('$uri.Host'))).toEqual([]);
    });

    it('o avisos.ps1 recusa uma URL da central fora de http(s)://host[:porta]', () => {
      const url = padraoDoScript('avisos.ps1', 'FormatoDaUrl');
      for (const boa of [
        'https://avisos.ntv.tv.br',
        'https://avisos.ntv.tv.br/',
        'http://10.0.0.5:8080',
        'HTTPS://Avisos.NTV.tv.br',
        'https://avisos.ntv.tv.br:65535',
        'http://10.0.0.5:1',
      ]) {
        expect([boa, url.test(boa)]).toEqual([boa, true]);
      }
      for (const ruim of [
        '',
        'avisos.ntv.tv.br',
        'https://',
        'https:// avisos.ntv.tv.br',
        'https://avisos.ntv.tv.br/v1',
        'ftp://avisos.ntv.tv.br',
        'https://avisos.ntv.tv.br:porta',
        'https://usuario:senha@avisos.ntv.tv.br',
        // Portas que o Node não aceita: ele não sobe.
        'https://avisos.ntv.tv.br:99999',
        'https://avisos.ntv.tv.br:65536',
        'https://avisos.ntv.tv.br:0',
      ]) {
        expect([ruim, url.test(ruim)]).toEqual([ruim, false]);
      }
    });

    it('o avisos.ps1 recusa um proxy fora de http(s)://[usuario:senha@]host:porta', () => {
      // Um só formato, no comum.ps1: o avisos.ps1 confere as respostas com ele, e o Proxy-SemSegredo só mostra o que cabe nele.
      const proxy = padraoDoScript('comum.ps1', 'FormatoDoProxy');
      expect(codigo('avisos.ps1')).not.toMatch(/^\s*\$FormatoDoProxy\s*=/m);
      expect(codigo('comum.ps1')).toMatch(/function Proxy-SemSegredo[\s\S]*?\[regex\]::IsMatch\(\$texto, \$FormatoDoProxy, 'IgnoreCase'\)/);
      for (const bom of [
        'http://proxy.emissora:3128',
        'http://10.0.0.1:8080/',
        'https://proxy.emissora:443',
        'http://usuario:s3nh%40forte@proxy.emissora:3128',
        'http://proxy.emissora:65535',
        // O usuário e a senha com os caracteres que a URL aceita como estão (RFC 3986) e os codificados (%HH).
        "http://usuario:a!b$c&d'e(f)g*h+i,j;k=l~m.n_o-p%40@proxy.emissora:3128",
        'http://DOMINIO%5Cusuario:s3nh%40@proxy.emissora:3128',
      ]) {
        expect([bom, proxy.test(bom)]).toEqual([bom, true]);
      }
      for (const ruim of [
        'proxy.emissora:3128',
        'http://proxy.emissora',
        'http://proxy emissora:3128',
        'http://:3128',
        'socks5://proxy.emissora:1080',
        'http://usuario:senha@:3128',
        // Com estes, o Node do serviço nem sobe (e o "Invalid URL" repete o proxy, com a senha, no log).
        'http://u:s3nhaSECRETA@proxy.emissora:99999',
        'http://proxy.emissora:65536',
        'http://proxy.emissora:0',
        'http://u:50%off@proxy.emissora:3128',
        'http://DOMINIO\\usuario:senha@proxy.emissora:3128',
        'http://usuario:s3nha\\x@proxy.emissora:3128',
        // Usuário sem senha.
        'http://usuario@proxy.emissora:3128',
        'http://usuario:@proxy.emissora:3128',
      ]) {
        expect([ruim, proxy.test(ruim)]).toEqual([ruim, false]);
      }
    });

    it('antes de gravar, o avisos.ps1 confere que o Node do serviço sobe com o ambiente novo, sem a linha de comando nem a saída dele', () => {
      const avisos = codigo('avisos.ps1');
      const inicio = avisos.indexOf('function Partida-DoNode');
      expect(inicio).toBeGreaterThanOrEqual(0);
      const funcao = avisos.slice(inicio, avisos.indexOf('\n}\n', inicio));
      // Os valores vão no ambiente do processo filho; na linha de comando, só "-e 0"; a saída (pode ter a senha) não aparece.
      expect(funcao).toContain('.EnvironmentVariables');
      expect(funcao).toContain(".Arguments = '-e 0'");
      expect(funcao).toContain('.RedirectStandardOutput = $true');
      expect(funcao).toContain('.RedirectStandardError = $true');
      expect(funcao).not.toMatch(/Write-Host|Escrever-/);
      // Antes de gravar; e, sem subir, nada é gravado.
      const confere = avisos.indexOf('$partida = Partida-DoNode $linhas');
      const grava = avisos.indexOf('Gravar-AmbienteDoServico $linhas');
      expect([confere > inicio, grava > confere]).toEqual([true, true]);
    });

    it('se o serviço não responde com o ambiente novo, o avisos.ps1 volta o ambiente de antes', () => {
      const avisos = codigo('avisos.ps1');
      const grava = avisos.indexOf('Gravar-AmbienteDoServico $linhas\n');
      const saude = avisos.indexOf('Esperar-Saude $EsperaPelaSaudeS', grava);
      const volta = avisos.indexOf('Gravar-AmbienteDoServico $linhasAtuais', saude);
      expect([grava >= 0, saude > grava, volta > saude]).toEqual([true, true, true]);
      expect(avisos.indexOf('Esperar-Saude $EsperaPelaSaudeS', volta)).toBeGreaterThan(volta);
    });

    it('o avisos.ps1 não usa -match na chave, na senha nem no proxy (o $Matches guardaria o texto)', () => {
      const linhas = codigo('avisos.ps1').split('\n');
      const comMatch = linhas.filter((l) => /-(not)?match\b/i.test(l) && /\$(digitada|resposta|proxy|senhaDoProxy|chaveDoProjeto)\b/.test(l));
      expect(comMatch).toEqual([]);
    });

    it('o roteiro do avisos.ps1 com o Windows de mentira fica em deploy/testes/central.ps1, com o comando do Docker', () => {
      const roteiro = lerScript(join(DEPLOY, 'testes', 'central.ps1'));
      expect(roteiro).toContain(
        'docker run --rm -v "$PWD/deploy:/deploy:ro" mcr.microsoft.com/powershell:lts-7.4-ubuntu-22.04 pwsh -NoProfile -File /deploy/testes/central.ps1',
      );
    });
  });

  it('deploy/bin está no .gitignore', () => {
    const linhas = readFileSync(join(RAIZ, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
    expect(linhas.some((l) => /^\/?deploy\/bin\/?$/.test(l))).toBe(true);
  });
});
