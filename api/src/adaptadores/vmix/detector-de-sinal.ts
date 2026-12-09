import { Instante } from '../../motor';
import { Registrador, registradorMudo } from '../registrador';
import { EstadoVmix } from './estado-vmix';
import { LIMITE_IMAGEM_IGUAL_DB, psnrDb } from './imagem';

/**
 * Um snapshot de um input: o hash do arquivo e, quando deu para ler, a imagem reduzida em cinza (`imagem.ts`) para
 * comparar com tolerância. `cinza` é `null` quando o ffmpeg falhou: aí só o hash decide.
 */
export interface Snapshot {
  hash: string;
  cinza: Uint8Array | null;
}

/** De onde o detector tira a imagem atual de um input; `null` se a imagem não veio. */
export interface FonteSnapshots {
  tirar(inputKey: string): Promise<Snapshot | null>;
}

export type AoMudarSinal = (input: string, presente: boolean, em: Instante) => void;

/** O que o detector sabe de cada input. `decidido`: `null` até a primeira decisão **entregue ao `aoMudar`**. */
interface SituacaoDoInput {
  decidido: boolean | null;
  /** `em` do último evento entregue ao `aoMudar`: o próximo nunca é anterior a ele. */
  ultimoEm: Instante | null;
  /** Primeira leitura zerada da sequência de zeros em andamento; `null` fora de uma sequência. */
  zeroDesde: Instante | null;
  /** Quando foi o último snapshot pedido (mesmo o que não veio): mede o intervalo e atravessa as sequências. */
  ultimoSnapshotEm: Instante | null;
  /** O último snapshot que veio desta sequência de zeros: o hash do próximo é comparado com o dele. */
  anterior: Snapshot | null;
  /**
   * A imagem em cinza com que a próxima é comparada: a primeira da série atual de imagens iguais (um movimento lento
   * acumula diferença e acaba contando como imagem que andou; o ruído de uma imagem congelada na origem não acumula).
   * Um snapshot sem imagem em cinza (o ffmpeg falhou) não a troca.
   */
  referenciaCinza: Uint8Array | null;
  /**
   * Quando foi pedido o último snapshot utilizável desta sequência de zeros (o primeiro que veio, ou um que pôde ser
   * comparado); `null` se nenhum.
   */
  ultimaImagemEm: Instante | null;
  /** Início da série atual de imagens iguais: o instante do snapshot que mostrou a imagem pela primeira vez. */
  iguaisDesde: Instante | null;
  /** Já registrou no log, nesta sequência de zeros, que o snapshot não veio. */
  avisouSemSnapshot: boolean;
  /** Já registrou no log, nesta sequência de zeros, que o ausente saiu por falta de imagem. */
  avisouSemImagem: boolean;
  /** O `aoMudar` lançou e ainda não foi entregue com sucesso: o log da falha sai uma vez por série de falhas. */
  avisouFalhaAoMudar: boolean;
}

/**
 * Decide, input a input, se um sinal SRT está presente (regra do S1, spec §6.5).
 *
 * Com o SRT caído o vMix congela o último quadro e os dois medidores ficam em zero exato; com sinal nunca ficam
 * (piso de ruído de ~0,0006), mas zeros curtos acontecem com sinal (2 s e 0,2 s foram vistos). Por isso zero não
 * basta: **sem sinal = medidores em zero e duas imagens seguidas iguais**. Uma tela congelada nunca vai ao ar.
 * Iguais = o mesmo arquivo (o SRT que cai repete o quadro) ou PSNR no limite ou acima entre as imagens em cinza: a
 * imagem congelada na origem chega recomprimida e cada snapshot sai um pouco diferente (spike S1, 2026-12-09: 53 a
 * 64 dB; imagem andando nunca passou de 36 dB).
 *
 * - Medidor acima de zero: presente na hora e a sequência de snapshots é esquecida.
 * - Medidor em zero: tira um snapshot a cada `intervaloSnapshotMs` (no máximo), mesmo depois de decidir "ausente",
 *   e compara cada um com os de antes: o hash com o do snapshot anterior; a imagem em cinza com a primeira da série
 *   atual de imagens iguais. Igual: ausente. Diferente: presente (a imagem andou). O snapshot que não veio não decide
 *   nada e não conta como imagem igual nem diferente.
 * - Snapshot sem a imagem em cinza, de hash diferente do anterior: se nenhum snapshot desde que o detector começou
 *   trouxe imagem em cinza (sem ffmpeg na máquina), só o hash decide (diferente: presente). Se algum já trouxe, o
 *   ffmpeg falhou neste: não decide e não conta como imagem utilizável (vale a regra dos 10 s abaixo), e o próximo
 *   com imagem em cinza compara com a referência. Falha do ffmpeg nunca põe a imagem congelada no ar.
 * - Medidor em zero por `semImagemAusenteAposMs` (10 s) **sem snapshot utilizável** nesse tempo (contado do início do
 *   zero ou do último snapshot que veio, o que for mais tarde): ausente, com `em` no início do zero. Se o SRT cai e a
 *   imagem para de vir (pasta sem permissão, vMix que não grava), a tela congelada ficaria no ar para sempre; o S1 só
 *   viu zeros com sinal de até 2 s. Enquanto os snapshots vêm, vale a regra normal.
 * - Input que não está no estado do vMix: ausente.
 *
 * O `em` de um "ausente" é o início da série atual de imagens iguais (para o primeiro snapshot da sequência, a
 * primeira leitura zerada) e o `em` de um "presente" é o da leitura; nenhum é anterior ao evento anterior do mesmo
 * input, porque o motor exige os sinais em ordem. `aoMudar` só é chamado quando o estado decidido muda.
 *
 * Só vale como decidido o que o `aoMudar` aceitou: se ele lançar, o erro vai para o log (uma vez por série de
 * falhas), o estado fica como estava e a próxima leitura que chegar à mesma decisão entrega de novo (um "ausente"
 * pela imagem, no próximo snapshot, com o mesmo `em`). `observar` nunca rejeita por causa do `aoMudar` de um input.
 *
 * **Não é reentrante**: `observar` espera os snapshots, então quem chama (o laço de leitura do runtime) chama de
 * novo só depois que a anterior terminar.
 */
export class DetectorDeSinal {
  private readonly situacoes = new Map<string, SituacaoDoInput>();
  private readonly intervaloSnapshotMs: number;
  private readonly semImagemAusenteAposMs: number;
  private readonly limiteImagemIgualDb: number;
  private readonly log: Registrador;
  /** Algum snapshot já trouxe a imagem em cinza: o ffmpeg funciona nesta máquina, e a falta dela é uma falha. */
  private jaVeioImagemEmCinza = false;

  constructor(
    inputs: readonly string[],
    private readonly snapshots: FonteSnapshots,
    private readonly aoMudar: AoMudarSinal,
    opcoes: { intervaloSnapshotMs?: number; semImagemAusenteAposMs?: number; limiteImagemIgualDb?: number; log?: Registrador } = {},
  ) {
    this.intervaloSnapshotMs = opcoes.intervaloSnapshotMs ?? 1000;
    this.semImagemAusenteAposMs = opcoes.semImagemAusenteAposMs ?? 10_000;
    this.limiteImagemIgualDb = opcoes.limiteImagemIgualDb ?? LIMITE_IMAGEM_IGUAL_DB;
    this.log = opcoes.log ?? registradorMudo;
    for (const key of inputs) {
      this.situacoes.set(key, {
        decidido: null,
        ultimoEm: null,
        zeroDesde: null,
        ultimoSnapshotEm: null,
        anterior: null,
        referenciaCinza: null,
        ultimaImagemEm: null,
        iguaisDesde: null,
        avisouSemSnapshot: false,
        avisouSemImagem: false,
        avisouFalhaAoMudar: false,
      });
    }
  }

  /** Todo input já tem estado decidido. */
  get pronto(): boolean {
    for (const situacao of this.situacoes.values()) if (situacao.decidido === null) return false;
    return true;
  }

  /**
   * Lê o estado do vMix de `agora`. Os snapshots dos inputs que precisam de um saem em paralelo e cada decisão
   * sai assim que o seu snapshot chega. Só resolve depois de todos os snapshots em andamento terminarem.
   */
  async observar(estado: EstadoVmix, agora: Instante): Promise<void> {
    const snapshotsEmAndamento: Array<Promise<void>> = [];
    for (const [key, situacao] of this.situacoes) {
      const input = estado.inputs.find((i) => i.key === key);
      if (!input) {
        this.esquecerSequencia(situacao);
        this.decidir(key, situacao, false, agora);
        continue;
      }
      if (Math.max(input.meterF1, input.meterF2) > 0) {
        this.esquecerSequencia(situacao);
        this.decidir(key, situacao, true, agora);
        continue;
      }
      situacao.zeroDesde ??= agora;
      const semImagemDesde = Math.max(situacao.zeroDesde, situacao.ultimaImagemEm ?? -Infinity);
      if (agora - semImagemDesde >= this.semImagemAusenteAposMs) {
        // Áudio zerado e nenhuma imagem nova para confirmar há tempo demais: não deixa a última tela no ar.
        this.decidirPorFaltaDeImagem(key, situacao);
      }
      const passou = situacao.ultimoSnapshotEm === null ? Infinity : agora - situacao.ultimoSnapshotEm;
      if (passou < this.intervaloSnapshotMs) continue;
      situacao.ultimoSnapshotEm = agora;
      snapshotsEmAndamento.push(this.conferir(key, situacao, agora));
    }
    // `conferir` não deveria rejeitar (a fonte e o `aoMudar` são capturados), mas `observar` não pode largar um
    // snapshot em andamento nem deixar uma rejeição sem dono, aconteça o que acontecer.
    const resultados = await Promise.allSettled(snapshotsEmAndamento);
    for (const resultado of resultados) {
      if (resultado.status === 'rejected') this.log.erro(`Falha inesperada ao conferir o snapshot: ${motivoDe(resultado.reason)}`);
    }
  }

  private decidirPorFaltaDeImagem(key: string, situacao: SituacaoDoInput): void {
    const zeroDesde = situacao.zeroDesde ?? 0;
    if (!situacao.avisouSemImagem) {
      situacao.avisouSemImagem = true;
      this.log.erro(
        `Sem imagem para confirmar há ${Math.round(this.semImagemAusenteAposMs / 1000)} s com áudio zerado no input ${key}: ` +
          'tratando como sem sinal',
      );
    }
    this.decidir(key, situacao, false, zeroDesde);
  }

  private async conferir(key: string, situacao: SituacaoDoInput, agora: Instante): Promise<void> {
    const zeroDesde = situacao.zeroDesde ?? agora;
    let snapshot: Snapshot | null = null;
    let motivo = 'o arquivo não apareceu';
    try {
      snapshot = await this.snapshots.tirar(key);
    } catch (erro) {
      motivo = motivoDe(erro);
    }

    if (snapshot === null) {
      // Sem imagem não há como saber: não decide, mantém o estado e avisa uma vez por sequência de zeros.
      if (!situacao.avisouSemSnapshot) {
        situacao.avisouSemSnapshot = true;
        this.log.erro(`Snapshot não apareceu para o input ${key} (${motivo}): sinal não decidido, estado mantido`);
      }
      return;
    }
    if (snapshot.cinza !== null) this.jaVeioImagemEmCinza = true;
    if (situacao.anterior === null) {
      // Primeira imagem da sequência: não há com o que comparar; a série de imagens iguais começa no zero.
      situacao.ultimaImagemEm = agora;
      situacao.anterior = snapshot;
      situacao.referenciaCinza = snapshot.cinza;
      situacao.iguaisDesde = zeroDesde;
      return;
    }
    const comparacao = this.comparar(snapshot, situacao.anterior, situacao.referenciaCinza);
    situacao.anterior = snapshot;
    if (comparacao === 'sem comparação') {
      if (snapshot.cinza !== null) situacao.referenciaCinza = snapshot.cinza;
      return;
    }
    situacao.ultimaImagemEm = agora;
    if (comparacao === 'igual') {
      situacao.referenciaCinza ??= snapshot.cinza;
      this.decidir(key, situacao, false, situacao.iguaisDesde ?? zeroDesde);
      return;
    }
    situacao.referenciaCinza = snapshot.cinza;
    situacao.iguaisDesde = agora;
    this.decidir(key, situacao, true, agora);
  }

  /**
   * Igual: o mesmo arquivo do anterior, ou PSNR no limite ou acima com a imagem em cinza de referência. Sem o ffmpeg
   * na máquina (nenhuma imagem em cinza até hoje), só o hash: diferente. Senão, sem as duas imagens em cinza, não há
   * como saber.
   */
  private comparar(
    novo: Snapshot,
    anterior: Snapshot,
    referenciaCinza: Uint8Array | null,
  ): 'igual' | 'diferente' | 'sem comparação' {
    if (novo.hash === anterior.hash) return 'igual';
    if (novo.cinza !== null && referenciaCinza !== null && novo.cinza.length === referenciaCinza.length) {
      return psnrDb(novo.cinza, referenciaCinza) >= this.limiteImagemIgualDb ? 'igual' : 'diferente';
    }
    if (!this.jaVeioImagemEmCinza) return 'diferente';
    return 'sem comparação';
  }

  private esquecerSequencia(situacao: SituacaoDoInput): void {
    situacao.zeroDesde = null;
    situacao.anterior = null;
    situacao.referenciaCinza = null;
    situacao.ultimaImagemEm = null;
    situacao.iguaisDesde = null;
    situacao.avisouSemSnapshot = false;
    situacao.avisouSemImagem = false;
  }

  private decidir(key: string, situacao: SituacaoDoInput, presente: boolean, em: Instante): void {
    if (situacao.decidido === presente) return;
    const emFinal = Math.max(em, situacao.ultimoEm ?? em);
    try {
      this.aoMudar(key, presente, emFinal);
    } catch (erro) {
      // O motor não recebeu: o estado fica como estava para a próxima leitura tentar de novo.
      if (!situacao.avisouFalhaAoMudar) {
        situacao.avisouFalhaAoMudar = true;
        this.log.erro(
          `Falha ao informar o sinal ${presente ? 'presente' : 'ausente'} do input ${key}: ${motivoDe(erro)}; ` +
            'vai tentar de novo na próxima leitura',
        );
      }
      return;
    }
    situacao.avisouFalhaAoMudar = false;
    situacao.decidido = presente;
    situacao.ultimoEm = emFinal;
  }
}

const motivoDe = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));
