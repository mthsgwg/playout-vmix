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
const DE_ADMINISTRADOR = ['setup.ps1', 'atualizar.ps1', 'reiniciar.ps1', 'desinstalar.ps1', 'conferir.ps1'];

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

  it('setup, atualizar, reiniciar, desinstalar e conferir têm #Requires -RunAsAdministrator', () => {
    const existentes = DE_ADMINISTRADOR.filter((arquivo) => existsSync(join(DEPLOY, arquivo)));
    expect(existentes).toEqual(DE_ADMINISTRADOR);
    const sem = existentes.filter(
      (arquivo) => !/^#Requires\s+-RunAsAdministrator\s*$/im.test(lerScript(join(DEPLOY, arquivo))),
    );
    expect(sem).toEqual([]);
  });

  it('cada .bat do operador chama o .ps1 de mesmo nome, que existe', () => {
    const bats = arquivosDe('.bat').map(nome);
    expect(bats).toEqual(expect.arrayContaining(['atualizar.bat', 'reiniciar.bat']));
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

  it('deploy/bin está no .gitignore', () => {
    const linhas = readFileSync(join(RAIZ, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
    expect(linhas.some((l) => /^\/?deploy\/bin\/?$/.test(l))).toBe(true);
  });
});
