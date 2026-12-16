export type Instante = number;

export type Inicio = { tipo: 'fixo'; horario: Instante } | { tipo: 'emSeguida' };

export type Transicao =
  | { tipo: 'corte' }
  | { tipo: 'fade'; duracaoMs: number }
  | { tipo: 'stinger'; numero: 1 | 2 | 3 | 4 };

export interface AcaoGc {
  gcPadraoId: string;
  referencia: 'inicio' | 'fim';
  deslocamentoMs: number;
  duracaoMs: number;
}

/**
 * Arquivo de vídeo. `duracaoMs` é a duração **no ar** (já descontados os cortes do começo e do fim); `inicioMs`, onde
 * o arquivo entra (ms desde o começo dele), só existe quando > 0 (o gravado sem corte no começo não ganha a chave).
 * A reserva de uma live nunca tem `inicioMs`.
 */
export interface Arquivo {
  caminho: string;
  duracaoMs: number;
  inicioMs?: number;
}

interface ItemBase {
  id: string;
  nome: string;
  inicio: Inicio;
  transicao: Transicao;
  gravar: boolean;
  gcs: AcaoGc[];
}

export interface ItemGravado extends ItemBase {
  tipo: 'gravado';
  arquivo: Arquivo;
}

export interface ItemLive extends ItemBase {
  tipo: 'live';
  inputSrt: string;
  limite: Instante;
  reserva: Arquivo | null;
}

/**
 * A Rede Minas no ar do início do item até o horário do próximo item FIXO; no último item, a grade acaba no início
 * dele (a Rede Minas segue, como depois de qualquer grade). Sem GCs nem `gravar` (quem recusa é a leitura do serviço).
 */
export interface ItemRede extends ItemBase {
  tipo: 'rede';
}

export type Item = ItemGravado | ItemLive | ItemRede;

export interface AcaoGravacao {
  horario: Instante;
  comando: 'iniciar' | 'parar';
}

export interface GradeDoDia {
  data: string; // AAAA-MM-DD
  itens: Item[];
  acoesGravacao: AcaoGravacao[];
}

/**
 * O que foi observado no ar. A falha de arquivo leva o `caminho` do arquivo que falhou: a grade armada pode trocar o
 * arquivo de um item que ainda não começou, e a falha do arquivo antigo não vale para o novo.
 * `videoDaContingencia` é o vídeo da vez da lista da contingência, lido em `em`: começou em `inicio` e acaba em `fim`
 * (a conta do runtime, `lido − posição` e `+ duração`); a contingência no ar só sai no fim dele (`saidaDaContingencia`).
 */
export type Fato =
  | { tipo: 'sinal'; input: string; presente: boolean; em: Instante }
  | { tipo: 'arquivoFalhou'; itemId: string; alvo: 'item' | 'reserva'; caminho: string; em: Instante }
  | { tipo: 'videoDaContingencia'; inicio: Instante; fim: Instante; em: Instante };

export interface Tempos {
  avisoSemSinalMs: number;
  /**
   * Paciência do início da live (§6.5): até `início + reservaAposMs`, sem sinal fica a contingência e uma queda
   * volta a esperar (não consome a live); no fim dela entra a reserva, se a live não estiver no ar.
   */
  reservaAposMs: number;
  /** Tempo sem sinal (tela congelada no ar) até a contingência entrar. */
  quedaParaContingenciaMs: number;
  /** Queda da live começada depois da paciência: até quando (desde a queda) a volta do sinal a põe de novo no ar. */
  esperaVoltaMs: number;
  /**
   * Sinal contínuo para a live contar como começada (§6.5); com a reserva no ar, a live só entra depois disso, ou
   * antes, se a reserva acabar ou falhar; com a contingência no ar, entra na hora, mas uma queda antes disso é pisco
   * (volta a esperar, não consome a live).
   */
  liveEstavelMs: number;
  preCarregarMs: number;
  retomarMinimoRestanteMs: number;
  /** Com a tela de segurança no ar, de quanto em quanto a fonte fixa pedida é tentada de novo. */
  retentarFonteFixaMs: number;
  /** Intervalo mínimo entre tentativas de tirar do ar um GC cuja saída falhou. */
  retentarGcMs: number;
  /**
   * Por quanto tempo um arquivo já carregado que não entra no ar é tentado de novo antes de dado como falho. É também o
   * prazo do pedido a que o vMix não responde (`VmixSemResposta`): passado ele, o executor sobe a camada de segurança
   * (a contingência; se ela também falhar, a tela), sem dar o arquivo como falho.
   */
  retentarArquivoMs: number;
  /** Live instável: no máximo um aviso de "instável" por intervalo (a contar da primeira queda), com o total de quedas. */
  avisoInstavelIntervaloMs: number;
  /** Tempo da live no ar, sem cair, para anunciar que chegou ou que voltou (um pisco não anuncia nada). */
  voltouEstavelMs: number;
  /** O fim do vídeo da contingência só vira um fato novo se difere do último anotado em mais que isto. */
  fimDoVideoMudouMs: number;
  /**
   * Na conferência do fim marcado, um vídeo mais novo que começou até este tanto antes do fim previsto conta como o
   * seguinte (a lista trocou na hora prevista, a conta do fim carrega o erro da leitura); antes disso, não rodou como
   * previsto (pausa, salto) e a saída vai para o fim dele.
   */
  trocaNoFimMs: number;
  /**
   * Um vídeo acabou há menos que isto e o seguinte não foi lido: a leitura ainda não o viu (na queda de uma live ela sai a
   * cada 1 s ou mais), e a saída espera até `fim` + isto.
   */
  leituraDoVideoMs: number;
  /** A saída da contingência é marcada tanto antes do fim previsto do vídeo (o ciclo do executor mais o tempo do corte). */
  antecipacaoSaidaMs: number;
  /** Um vídeo lido com mais que isto de duração não é levado em conta (leitura suspeita; não prende a contingência no ar). */
  videoMaximoContingenciaMs: number;
}

export const TEMPOS_PADRAO: Tempos = {
  avisoSemSinalMs: 120_000,
  reservaAposMs: 300_000,
  quedaParaContingenciaMs: 15_000,
  esperaVoltaMs: 60_000,
  liveEstavelMs: 10_000,
  preCarregarMs: 120_000,
  retomarMinimoRestanteMs: 30_000,
  retentarFonteFixaMs: 30_000,
  retentarGcMs: 5_000,
  retentarArquivoMs: 10_000,
  avisoInstavelIntervaloMs: 600_000,
  voltouEstavelMs: 60_000,
  fimDoVideoMudouMs: 500,
  trocaNoFimMs: 1_000,
  leituraDoVideoMs: 2_000,
  antecipacaoSaidaMs: 300,
  videoMaximoContingenciaMs: 600_000,
};

export type Fonte =
  | { tipo: 'redeMinas' }
  | { tipo: 'contingencia' }
  | { tipo: 'gravado'; itemId: string; caminho: string; inicioMs?: number }
  | { tipo: 'reserva'; itemId: string; caminho: string }
  | { tipo: 'live'; itemId: string; input: string };

export interface Segmento {
  inicio: Instante;
  fim: Instante;
  fonte: Fonte;
  itemId: string | null;
  entrada: Transicao;
}

export type Desfecho =
  | 'ok'
  | 'cortadoPorFixo'
  | 'pulado'
  | 'falhou'
  | 'limite'
  | 'encerrada'
  | 'semSinal'
  | 'reserva';

export interface JanelaItem {
  itemId: string;
  inicio: Instante;
  fim: Instante;
  inicioNoAr: Instante | null;
  desfecho: Desfecho;
}

export interface Linha {
  segmentos: Segmento[];
  janelas: JanelaItem[];
}
