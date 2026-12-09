import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Registrador, registradorMudo } from '../registrador';
import { ClienteVmix } from './cliente-vmix';
import { FonteSnapshots, Snapshot } from './detector-de-sinal';
import { LeitorDeCinza } from './imagem';

const INTERVALO_DE_LEITURA_MS = 25;

const escaparParaRegex = (texto: string): string => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Fonte de snapshots do detector de sinal: pede ao vMix o `SnapshotInput` do input para
 * `<pasta>/<key>-<n>.jpg`, espera o arquivo aparecer, devolve o SHA-1 do conteúdo e, com um `LeitorDeCinza`, a
 * imagem reduzida em cinza para o detector comparar com tolerância; depois apaga o arquivo. Se a imagem em cinza
 * falha, o snapshot sai só com o hash (e o log diz, uma vez enquanto a falha durar).
 *
 * O playout roda na máquina do vMix, então a pasta é local e o vMix grava nela. `tirar` nunca lança: qualquer
 * falha (vMix que não responde, pasta sem permissão, arquivo que não vem) devolve `null` e vai para o log, uma
 * vez por falha diferente de cada input, para um vMix fora do ar não encher o log a cada segundo. Por isso as
 * mensagens não levam o nome do arquivo (que muda a cada snapshot, pelo contador), nem o que o Node põe nele.
 *
 * Toda chamada também varre os `<key>-<n>.jpg` que sobraram (vMix que gravou depois de desistirmos, apagar que
 * falha), para a pasta não crescer sem limite numa máquina sem operador. A varredura só loga se falhar.
 */
export class SnapshotsVmix implements FonteSnapshots {
  private readonly pasta: string;
  private readonly esperaMs: number;
  private readonly leitorDeCinza: LeitorDeCinza | null;
  private readonly log: Registrador;
  private contador = 0;
  /** Última mensagem registrada por input e categoria, para não repetir a mesma linha a cada segundo. */
  private readonly ultimaMensagem = new Map<string, string>();

  constructor(
    private readonly cliente: ClienteVmix,
    pasta: string,
    opcoes: { esperaMs?: number; cinza?: LeitorDeCinza; log?: Registrador } = {},
  ) {
    // O vMix grava a partir do diretório dele, não do nosso: o caminho que ele recebe é sempre absoluto.
    this.pasta = resolve(pasta);
    this.esperaMs = opcoes.esperaMs ?? 1500;
    this.leitorDeCinza = opcoes.cinza ?? null;
    this.log = opcoes.log ?? registradorMudo;
  }

  async tirar(inputKey: string): Promise<Snapshot | null> {
    this.contador += 1;
    const nome = inputKey.replace(/[^A-Za-z0-9._-]/g, '_');
    const arquivo = join(this.pasta, `${nome}-${this.contador}.jpg`);
    try {
      await mkdir(this.pasta, { recursive: true });
      // Um arquivo velho com este nome (sobra de outra execução) seria lido como o snapshot novo.
      await rm(arquivo, { force: true });
    } catch (erro) {
      return this.falhou(inputKey, `pasta de snapshots ${this.pasta} inacessível: ${motivoSemCaminho(erro)}`);
    }
    await this.varrerSobras(inputKey, nome, arquivo);

    try {
      await this.cliente.funcao('SnapshotInput', { Input: inputKey, Value: arquivo });
    } catch (erro) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, motivoDe(erro));
    }

    if (!(await this.esperar(arquivo))) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, `o vMix não gravou o snapshot em ${this.esperaMs} ms`);
    }

    let conteudo: Buffer;
    try {
      conteudo = await readFile(arquivo);
    } catch (erro) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, `não consegui ler o snapshot: ${motivoSemCaminho(erro)}`);
    }
    const cinza = await this.lerCinza(inputKey, arquivo);
    try {
      await unlink(arquivo);
      this.ultimaMensagem.delete(chave(inputKey, 'apagar'));
    } catch (erro) {
      // O hash já está calculável: arquivo que sobrou só enche a pasta.
      this.registrar(inputKey, 'apagar', `não consegui apagar o snapshot do input ${inputKey} em ${this.pasta}: ${motivoSemCaminho(erro)}`);
    }
    this.ultimaMensagem.delete(chave(inputKey, 'falha'));
    return { hash: createHash('sha1').update(conteudo).digest('hex'), cinza };
  }

  /** A imagem em cinza do arquivo, ou `null` (sem leitor, ou o leitor falhou: o log diz uma vez). */
  private async lerCinza(inputKey: string, arquivo: string): Promise<Uint8Array | null> {
    if (this.leitorDeCinza === null) return null;
    try {
      const cinza = await this.leitorDeCinza.cinza(arquivo);
      this.ultimaMensagem.delete(chave(inputKey, 'cinza'));
      return cinza;
    } catch (erro) {
      this.registrar(
        inputKey,
        'cinza',
        `Imagem em cinza do snapshot do input ${inputKey} falhou: ${motivoSemCaminho(erro)}. ` +
          'Só snapshots idênticos contam como imagem parada (a imagem congelada na origem não é vista)',
      );
      return null;
    }
  }

  /**
   * Espera o arquivo existir, ter conteúdo e parar de crescer entre duas leituras seguidas (o vMix pode ter criado o
   * arquivo e ainda estar gravando). `false` se `esperaMs` acabou antes.
   */
  private async esperar(arquivo: string): Promise<boolean> {
    const limite = Date.now() + this.esperaMs;
    let anterior = -1;
    for (;;) {
      const tamanho = await stat(arquivo).then(
        (s) => s.size,
        () => -1,
      );
      if (tamanho > 0 && tamanho === anterior) return true;
      anterior = tamanho;
      const resta = limite - Date.now();
      if (resta <= 0) return false;
      await dormir(Math.min(INTERVALO_DE_LEITURA_MS, resta));
    }
  }

  /** Apaga os `<nome>-<n>.jpg` do input que não são o de agora. Melhor esforço: o que falhar só vai para o log. */
  private async varrerSobras(inputKey: string, nome: string, atual: string): Promise<void> {
    const padrao = new RegExp(`^${escaparParaRegex(nome)}-\\d+\\.jpg$`);
    let primeiroErro: unknown;
    try {
      for (const arquivo of await readdir(this.pasta)) {
        const caminho = join(this.pasta, arquivo);
        if (caminho === atual || !padrao.test(arquivo)) continue;
        await rm(caminho, { force: true }).catch((erro: unknown) => {
          primeiroErro ??= erro;
        });
      }
    } catch (erro) {
      primeiroErro ??= erro;
    }
    if (primeiroErro === undefined) {
      this.ultimaMensagem.delete(chave(inputKey, 'varrer'));
      return;
    }
    this.registrar(
      inputKey,
      'varrer',
      `não consegui limpar snapshots velhos do input ${inputKey} em ${this.pasta}: ${motivoSemCaminho(primeiroErro)}`,
    );
  }

  /** Tira do caminho um arquivo que não vamos usar (chegou pela metade, ou depois de a chamada falhar). */
  private async limpar(arquivo: string): Promise<void> {
    await rm(arquivo, { force: true }).catch(() => undefined);
  }

  private falhou(inputKey: string, mensagem: string): null {
    this.registrar(inputKey, 'falha', `Snapshot do input ${inputKey} falhou: ${mensagem}`);
    return null;
  }

  private registrar(inputKey: string, categoria: Categoria, mensagem: string): void {
    const c = chave(inputKey, categoria);
    if (this.ultimaMensagem.get(c) === mensagem) return;
    this.ultimaMensagem.set(c, mensagem);
    this.log.erro(mensagem);
  }
}

type Categoria = 'falha' | 'apagar' | 'varrer' | 'cinza';
const chave = (inputKey: string, categoria: Categoria): string => `${categoria}:${inputKey}`;

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/**
 * A mensagem do erro sem os caminhos que o Node põe nela (`EBUSY: ..., unlink 'C:\...\k-12.jpg'`): o nome do
 * arquivo muda a cada snapshot e faria a mesma falha parecer nova a cada segundo.
 */
function motivoSemCaminho(erro: unknown): string {
  let texto = motivoDe(erro);
  if (typeof erro === 'object' && erro !== null) {
    for (const campo of ['path', 'dest'] as const) {
      const caminho = (erro as Partial<Record<typeof campo, unknown>>)[campo];
      if (typeof caminho === 'string' && caminho !== '') texto = texto.split(`'${caminho}'`).join('').split(caminho).join('');
    }
  }
  return texto.replace(/\s+/g, ' ').replace(/,\s*$/, '').trim();
}
