import { InfoArquivo } from './arquivos';
import { LeitorDeMidia } from './leitor-de-midia';

/** O mesmo arquivo na mesma versão: caminho, data de modificação e tamanho. */
const chaveDe = (info: InfoArquivo): string => `${info.caminho}|${info.modificadoEm}|${info.tamanho}`;

/**
 * As durações já lidas pelo ffprobe, guardadas na memória: a tela abre a mesma pasta de novo sem rodar o ffprobe outra
 * vez. Uma leitura por vez (o ffprobe de uma pasta cheia não pode derrubar a máquina do vMix), e o mesmo arquivo
 * pedido de novo enquanto é lido espera a mesma leitura. Falha não é guardada. Passou de `maximo` arquivos, sai o mais
 * antigo; um reinício esquece tudo.
 */
export class CacheDeDuracoes {
  private readonly lidas = new Map<string, number>();
  private readonly emAndamento = new Map<string, Promise<number>>();
  /** A última leitura da fila, que cada leitura nova espera; nunca rejeita. */
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly midia: LeitorDeMidia,
    private readonly maximo = 5000,
  ) {}

  /** A duração se já foi lida (nesta versão do arquivo), sem ler nada; senão `null`. */
  emCache(info: InfoArquivo): number | null {
    return this.lidas.get(chaveDe(info)) ?? null;
  }

  /** A duração em ms: a guardada, ou a lida pelo ffprobe na sua vez. Rejeita com o motivo do ffprobe. */
  duracaoMs(info: InfoArquivo): Promise<number> {
    const chave = chaveDe(info);
    const lida = this.lidas.get(chave);
    if (lida !== undefined) return Promise.resolve(lida);

    let leitura = this.emAndamento.get(chave);
    if (leitura === undefined) {
      leitura = this.naFila(() => this.midia.duracaoMs(info.caminho)).then(
        (ms) => {
          this.emAndamento.delete(chave);
          this.guardar(chave, ms);
          return ms;
        },
        (erro: unknown) => {
          this.emAndamento.delete(chave);
          throw erro;
        },
      );
      this.emAndamento.set(chave, leitura);
    }
    return leitura;
  }

  private naFila<T>(leitura: () => Promise<T>): Promise<T> {
    const vez = this.fila.then(leitura);
    this.fila = vez.catch(() => undefined);
    return vez;
  }

  private guardar(chave: string, ms: number): void {
    this.lidas.delete(chave);
    this.lidas.set(chave, ms);
    for (const antiga of this.lidas.keys()) {
      if (this.lidas.size <= this.maximo) break;
      this.lidas.delete(antiga);
    }
  }
}
