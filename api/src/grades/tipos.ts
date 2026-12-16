import { InfoArquivo } from '../midia/arquivos';
import { Episodio, Origem } from '../midia/episodio';
import { AcaoGc, Instante, Transicao } from '../motor';
import { Horario } from './horarios';

interface ItemModeloBase {
  id: string;
  nome: string;
  inicio: { tipo: 'fixo'; horario: Horario } | { tipo: 'emSeguida' };
  transicao: Transicao;
  gravar: boolean;
  gcs: AcaoGc[];
}

/**
 * Os cortes de um item gravado, em ms inteiros ≥ 0: quanto pular no começo do vídeo e quanto cortar no fim. O item dura
 * `duração do arquivo − inicioMs − fimMs`. Valem para o arquivo que o item tocar (num item de pasta, o episódio da
 * semana, qualquer que seja).
 */
export interface Cortes {
  inicioMs: number;
  fimMs: number;
}

/** Um vídeo gravado: o arquivo vem da `origem` (um arquivo fixo, ou o episódio mais recente de uma pasta). */
export interface ItemModeloGravado extends ItemModeloBase {
  tipo: 'gravado';
  origem: Origem;
  /** Só com algum corte: sem cortes (ou os dois 0), o item não tem a chave. */
  cortes?: Cortes;
}

/** Uma transmissão ao vivo (uma entrada do vMix, SRT ou SDI), com a `reserva` que entra se o sinal não vier. */
export interface ItemModeloLive extends ItemModeloBase {
  tipo: 'live';
  input: string;
  limite: Horario;
  reserva: Origem | null;
}

/**
 * A Rede Minas no ar do início do item até o próximo item de horário fixo (no último item, a grade acaba no início
 * dele). Não tem arquivo, input nem reserva, não grava e não tem GCs (`gravar` é sempre `false` e `gcs` sempre `[]`).
 */
export interface ItemModeloRede extends ItemModeloBase {
  tipo: 'rede';
}

export type ItemModelo = ItemModeloGravado | ItemModeloLive | ItemModeloRede;

export interface GravacaoModelo {
  horario: Horario;
  comando: 'iniciar' | 'parar';
}

/** A grade de um dia da semana (0 = domingo ... 6 = sábado): o molde das grades das datas desse dia. */
export interface ModeloDoDia {
  diaSemana: number;
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  /** O `atualizadoEm` da linha, que o PUT devolve para conferir (`versao.ts`); `null`: o dia não tem modelo. */
  versao: number | null;
}

/**
 * O que o armar fixou de um item: o episódio escolhido (gravado), o input do vMix e a reserva escolhida (live), ou nada
 * (Rede Minas: não há o que escolher, e o congelado só diz que o armar passou por ela).
 */
export type Congelado =
  | { tipo: 'gravado'; arquivo: Episodio }
  | { tipo: 'live'; inputKey: string; reserva: Episodio | null }
  | { tipo: 'rede' };

/** Um item da grade de uma data: o do modelo, e o que foi congelado quando a grade foi armada (`null` antes). */
export type ItemDia = ItemModelo & { congelado: Congelado | null };

/**
 * Um trecho da grade: o que vai ao ar desde que a grade foi continuada (`continuar`) a partir de `primeiroItemId`. A
 * grade sem trechos é um trecho só, inteiro; cada continuação acrescenta um.
 */
export interface Trecho {
  /** O primeiro item do trecho (o id dele em `itens`). */
  primeiroItemId: string;
  /** Quando o trecho foi aberto, para saber quais marcações de gravação são dele. */
  abertoEm: Instante;
}

/**
 * Se a grade da data pode ser continuada agora (`ArmadaService.estadoDaContinuacao`), para a tela: o motivo da recusa,
 * com o texto que a rota daria; ou se continuar fecha na hora o motor do trecho anterior, que terminou no manual, o
 * instante a partir do qual o primeiro item novo pode começar (o maior entre agora e o fim do trecho atual) e quando a
 * grade terminou (`terminouEm`: o fim do trecho atual, pela linha do tempo com os fatos).
 */
export type EstadoDaContinuacao =
  | { pode: true; fechaOManual: boolean; minimo: Instante; terminouEm: Instante }
  | { pode: false; motivo: string };

/** A grade de uma data como o serviço a guarda. Só a armada tem `congelado` nos itens. */
export interface GradeSalva {
  data: string;
  armada: boolean;
  armadaEm: number | null;
  itens: ItemDia[];
  gravacoes: GravacaoModelo[];
  /** Os trechos abertos por continuação, do mais antigo ao atual; `[]`: a grade inteira é um trecho. */
  trechos: Trecho[];
  /** O `atualizadoEm` da linha, que o PUT devolve para conferir (`versao.ts`). */
  versao: number;
}

/**
 * A grade de `data` copiada do modelo do dia da semana: os mesmos itens e ids, sem nada congelado, não armada. Sem
 * versão: ela é a da linha, e só existe depois de gravada.
 */
export function gerarGrade(modelo: ModeloDoDia, data: string): Omit<GradeSalva, 'versao'> {
  return {
    data,
    armada: false,
    armadaEm: null,
    // Cópia funda: mexer na grade não pode mexer no modelo de onde ela veio.
    itens: structuredClone(modelo.itens).map((item) => ({ ...item, congelado: null })),
    gravacoes: structuredClone(modelo.gravacoes),
    trechos: [],
  };
}

/** Um arquivo da prévia: o do gravado (na própria `Previa`) ou o da reserva da live. */
export interface PreviaDoArquivo {
  /** O arquivo escolhido. A live não tem arquivo próprio (só a reserva), nem a Rede Minas. */
  arquivo: InfoArquivo | null;
  /** O episódio tem mais de 7 dias na data da grade. */
  antigo: boolean;
  /** Por que não há arquivo (pasta vazia, arquivo que sumiu...). */
  erro: string | null;
  /**
   * Só na grade armada, origem `pasta`: o episódio que a pasta escolheria agora, se não é o congelado (outro caminho,
   * outra data ou outro tamanho). `null` se é o mesmo, se a pasta não pôde ser lida, e sempre nas outras grades.
   */
  maisNovo: InfoArquivo | null;
}

/** O que cada item da grade teria no ar, para a tela mostrar antes de armar (o que já foi armado vem do congelado). */
export interface Previa extends PreviaDoArquivo {
  itemId: string;
  /** A reserva da live; `null` se a live não tem reserva (e sempre `null` no gravado e na Rede Minas). */
  reserva: PreviaDoArquivo | null;
}
