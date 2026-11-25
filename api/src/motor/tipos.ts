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

export interface Arquivo {
  caminho: string;
  duracaoMs: number;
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

export type Item = ItemGravado | ItemLive;

export interface AcaoGravacao {
  horario: Instante;
  comando: 'iniciar' | 'parar';
}

export interface GradeDoDia {
  data: string; // AAAA-MM-DD
  itens: Item[];
  acoesGravacao: AcaoGravacao[];
}

export type Fato =
  | { tipo: 'sinal'; input: string; presente: boolean; em: Instante }
  | { tipo: 'arquivoFalhou'; itemId: string; alvo: 'item' | 'reserva'; em: Instante };

export interface Tempos {
  avisoSemSinalMs: number;
  reservaAposMs: number;
  quedaParaContingenciaMs: number;
  esperaVoltaMs: number;
  preCarregarMs: number;
  retomarMinimoRestanteMs: number;
}

export const TEMPOS_PADRAO: Tempos = {
  avisoSemSinalMs: 120_000,
  reservaAposMs: 300_000,
  quedaParaContingenciaMs: 3_000,
  esperaVoltaMs: 60_000,
  preCarregarMs: 120_000,
  retomarMinimoRestanteMs: 30_000,
};

export type Fonte =
  | { tipo: 'redeMinas' }
  | { tipo: 'contingencia' }
  | { tipo: 'gravado'; itemId: string; caminho: string }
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
