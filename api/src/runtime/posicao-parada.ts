import { Instante } from '../motor';

/** A conta da posição é feita a cada tanto de leituras: abaixo disso, o erro de cada uma (até ±1 s) pesa demais. */
const JANELA_MS = 4_000;
/**
 * O erro de duas leituras juntas, com folga: cada `lido` fica até 200 ms do instante em que o vMix mediu a posição (o
 * runtime ignora a leitura de mais de 400 ms).
 */
const ERRO_ENTRE_LEITURAS_MS = 500;

interface Leitura {
  lido: Instante;
  posicaoMs: number;
  duracaoMs: number;
}

/**
 * A lista da contingência que diz `Running` mas cuja posição não anda (o vMix travou no disco ou no decoder, ou o item da
 * vez não toca): cada leitura daria um fim que anda com o relógio, e a contingência ficaria no ar sem fim. Recebe cada
 * leitura do vídeo da vez da lista no programa, em ordem, e diz se a posição está parada.
 *
 * A conta: a cada `JANELA_MS` (4 s) ou mais desde a referência, a posição está parada se andou menos que metade do tempo
 * que passou; a leitura vira a referência seguinte, e até a próxima conta vale a última. Com até ±1 s de erro em cada
 * leitura, um vídeo tocando anda pelo menos o tempo menos 2 s, que em 4 s ou mais é a metade ou mais.
 *
 * Recomeça sem estar parada (um vídeo novo, que está tocando) quando a duração muda (outro arquivo) ou a posição volta
 * (outro arquivo, ou o mesmo de novo). Uma leitura que chega quase um vídeo inteiro depois da anterior não conclui nada (o
 * vídeo pode ter recomeçado com a posição à frente): vira a referência, e a última conta vale. Quem lê chama `esquecer`
 * quando a lista sai do programa ou fica sem leitura, e cria outro a cada grade.
 */
export class PosicaoParada {
  private anterior: Leitura | null = null;
  private referencia: Leitura | null = null;
  private estaParada = false;

  /** O vídeo da vez começou em `inicio` e acaba em `fim`, pela leitura feita em `lido`: a posição está parada? */
  parada(inicio: Instante, fim: Instante, lido: Instante): boolean {
    const atual: Leitura = { lido, posicaoMs: lido - inicio, duracaoMs: fim - inicio };
    const { anterior, referencia } = this;
    this.anterior = atual;
    if (
      anterior === null ||
      referencia === null ||
      atual.duracaoMs !== anterior.duracaoMs ||
      atual.posicaoMs < anterior.posicaoMs
    ) {
      this.referencia = atual;
      this.estaParada = false;
      return false;
    }
    if (atual.lido - anterior.lido >= atual.duracaoMs - ERRO_ENTRE_LEITURAS_MS) {
      this.referencia = atual;
      return this.estaParada;
    }
    const passou = atual.lido - referencia.lido;
    if (passou < JANELA_MS) return this.estaParada;
    this.estaParada = atual.posicaoMs - referencia.posicaoMs < passou / 2;
    this.referencia = atual;
    return this.estaParada;
  }

  /** A lista saiu do programa ou ficou sem leitura: a próxima leitura recomeça a conta. */
  esquecer(): void {
    this.anterior = null;
    this.referencia = null;
    this.estaParada = false;
  }
}
