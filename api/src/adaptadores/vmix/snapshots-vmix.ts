import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Registrador, registradorMudo } from '../registrador';
import { ClienteVmix } from './cliente-vmix';
import { FonteSnapshots } from './detector-de-sinal';

const INTERVALO_DE_LEITURA_MS = 25;

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Fonte de snapshots do detector de sinal: pede ao vMix o `SnapshotInput` do input para
 * `<pasta>/<key>-<n>.jpg`, espera o arquivo aparecer, devolve o SHA-1 do conteúdo e apaga o arquivo.
 *
 * O playout roda na máquina do vMix, então a pasta é local e o vMix grava nela. `tirar` nunca lança: qualquer
 * falha (vMix que não responde, pasta sem permissão, arquivo que não vem) devolve `null` e vai para o log, uma
 * vez por falha diferente de cada input, para um vMix fora do ar não encher o log a cada segundo.
 */
export class SnapshotsVmix implements FonteSnapshots {
  private readonly pasta: string;
  private readonly esperaMs: number;
  private readonly log: Registrador;
  private contador = 0;
  private readonly ultimaFalha = new Map<string, string>();

  constructor(
    private readonly cliente: ClienteVmix,
    pasta: string,
    opcoes: { esperaMs?: number; log?: Registrador } = {},
  ) {
    // O vMix grava a partir do diretório dele, não do nosso: o caminho que ele recebe é sempre absoluto.
    this.pasta = resolve(pasta);
    this.esperaMs = opcoes.esperaMs ?? 1500;
    this.log = opcoes.log ?? registradorMudo;
  }

  async tirar(inputKey: string): Promise<string | null> {
    this.contador += 1;
    const arquivo = join(this.pasta, `${inputKey.replace(/[^A-Za-z0-9._-]/g, '_')}-${this.contador}.jpg`);
    try {
      await mkdir(this.pasta, { recursive: true });
      // Um arquivo velho com este nome (sobra de outra execução) seria lido como o snapshot novo.
      await rm(arquivo, { force: true });
    } catch (erro) {
      return this.falhou(inputKey, `pasta de snapshots ${this.pasta} inacessível: ${motivoDe(erro)}`);
    }

    try {
      await this.cliente.funcao('SnapshotInput', { Input: inputKey, Value: arquivo });
    } catch (erro) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, motivoDe(erro));
    }

    if (!(await this.esperar(arquivo))) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, `o vMix não gravou ${arquivo} em ${this.esperaMs} ms`);
    }

    let conteudo: Buffer;
    try {
      conteudo = await readFile(arquivo);
    } catch (erro) {
      await this.limpar(arquivo);
      return this.falhou(inputKey, `não consegui ler ${arquivo}: ${motivoDe(erro)}`);
    }
    try {
      await unlink(arquivo);
    } catch (erro) {
      // O hash já está calculável: arquivo que sobrou só enche a pasta.
      this.registrar(inputKey, `não consegui apagar o snapshot do input ${inputKey} em ${this.pasta}: ${motivoDe(erro)}`);
    }
    this.ultimaFalha.delete(inputKey);
    return createHash('sha1').update(conteudo).digest('hex');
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

  /** Tira do caminho um arquivo que não vamos usar (chegou pela metade, ou depois de a chamada falhar). */
  private async limpar(arquivo: string): Promise<void> {
    await rm(arquivo, { force: true }).catch(() => undefined);
  }

  private falhou(inputKey: string, mensagem: string): null {
    this.registrar(inputKey, `Snapshot do input ${inputKey} falhou: ${mensagem}`);
    return null;
  }

  private registrar(inputKey: string, mensagem: string): void {
    if (this.ultimaFalha.get(inputKey) === mensagem) return;
    this.ultimaFalha.set(inputKey, mensagem);
    this.log.erro(mensagem);
  }
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));
