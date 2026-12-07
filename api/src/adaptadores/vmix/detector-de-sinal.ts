import { Instante } from '../../motor';
import { Registrador, registradorMudo } from '../registrador';
import { EstadoVmix } from './estado-vmix';

/** De onde o detector tira a imagem atual de um input: o hash do conteúdo, ou `null` se a imagem não veio. */
export interface FonteSnapshots {
  tirar(inputKey: string): Promise<string | null>;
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
  /** Último snapshot da sequência; o próximo é comparado com ele, não com o primeiro. */
  hashAnterior: string | null;
  /** Quando foi pedido o último snapshot utilizável (que veio) desta sequência de zeros; `null` se nenhum veio. */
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
 *
 * - Medidor acima de zero: presente na hora e a sequência de snapshots é esquecida.
 * - Medidor em zero: tira um snapshot a cada `intervaloSnapshotMs` (no máximo), mesmo depois de decidir "ausente",
 *   e compara cada um com o **anterior**. Igual: ausente. Diferente: presente (a imagem andou). O snapshot que não
 *   veio não decide nada e não conta como imagem igual nem diferente.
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
  private readonly log: Registrador;

  constructor(
    inputs: readonly string[],
    private readonly snapshots: FonteSnapshots,
    private readonly aoMudar: AoMudarSinal,
    opcoes: { intervaloSnapshotMs?: number; semImagemAusenteAposMs?: number; log?: Registrador } = {},
  ) {
    this.intervaloSnapshotMs = opcoes.intervaloSnapshotMs ?? 1000;
    this.semImagemAusenteAposMs = opcoes.semImagemAusenteAposMs ?? 10_000;
    this.log = opcoes.log ?? registradorMudo;
    for (const key of inputs) {
      this.situacoes.set(key, {
        decidido: null,
        ultimoEm: null,
        zeroDesde: null,
        ultimoSnapshotEm: null,
        hashAnterior: null,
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
    let hash: string | null = null;
    let motivo = 'o arquivo não apareceu';
    try {
      hash = await this.snapshots.tirar(key);
    } catch (erro) {
      motivo = motivoDe(erro);
    }

    if (hash === null) {
      // Sem imagem não há como saber: não decide, mantém o estado e avisa uma vez por sequência de zeros.
      if (!situacao.avisouSemSnapshot) {
        situacao.avisouSemSnapshot = true;
        this.log.erro(`Snapshot não apareceu para o input ${key} (${motivo}): sinal não decidido, estado mantido`);
      }
      return;
    }
    situacao.ultimaImagemEm = agora;
    if (situacao.hashAnterior === null) {
      // Primeira imagem da sequência: não há com o que comparar; a série de imagens iguais começa no zero.
      situacao.hashAnterior = hash;
      situacao.iguaisDesde = zeroDesde;
      return;
    }
    if (hash === situacao.hashAnterior) {
      this.decidir(key, situacao, false, situacao.iguaisDesde ?? zeroDesde);
      return;
    }
    situacao.hashAnterior = hash;
    situacao.iguaisDesde = agora;
    this.decidir(key, situacao, true, agora);
  }

  private esquecerSequencia(situacao: SituacaoDoInput): void {
    situacao.zeroDesde = null;
    situacao.hashAnterior = null;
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
