import { InfoArquivo } from '../midia/arquivos';
import { Episodio, Origem } from '../midia/episodio';
import { AcaoGc, Transicao } from '../motor';
import { Horario } from './horarios';

interface ItemModeloBase {
  id: string;
  nome: string;
  inicio: { tipo: 'fixo'; horario: Horario } | { tipo: 'emSeguida' };
  transicao: Transicao;
  gravar: boolean;
  gcs: AcaoGc[];
}

/** Um vídeo gravado: o arquivo vem da `origem` (um arquivo fixo, ou o episódio mais recente de uma pasta). */
export interface ItemModeloGravado extends ItemModeloBase {
  tipo: 'gravado';
  origem: Origem;
}

/** Uma transmissão ao vivo (input SRT do vMix), com a `reserva` que entra se o sinal não vier. */
export interface ItemModeloLive extends ItemModeloBase {
  tipo: 'live';
  input: string;
  limite: Horario;
  reserva: Origem | null;
}

export type ItemModelo = ItemModeloGravado | ItemModeloLive;

export interface GravacaoModelo {
  horario: Horario;
  comando: 'iniciar' | 'parar';
}

/** A grade de um dia da semana (0 = domingo ... 6 = sábado): o molde das grades das datas desse dia. */
export interface ModeloDoDia {
  diaSemana: number;
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
}

/** O que o armar fixou de um item: o episódio escolhido (gravado) ou o input do vMix e a reserva escolhida (live). */
export type Congelado =
  { tipo: 'gravado'; arquivo: Episodio } | { tipo: 'live'; inputKey: string; reserva: Episodio | null };

/** Um item da grade de uma data: o do modelo, e o que foi congelado quando a grade foi armada (`null` antes). */
export type ItemDia = ItemModelo & { congelado: Congelado | null };

/** A grade de uma data como o serviço a guarda. Só a armada tem `congelado` nos itens. */
export interface GradeSalva {
  data: string;
  armada: boolean;
  armadaEm: number | null;
  itens: ItemDia[];
  gravacoes: GravacaoModelo[];
}

/** A grade de `data` copiada do modelo do dia da semana: os mesmos itens e ids, sem nada congelado, não armada. */
export function gerarGrade(modelo: ModeloDoDia, data: string): GradeSalva {
  return {
    data,
    armada: false,
    armadaEm: null,
    // Cópia funda: mexer na grade não pode mexer no modelo de onde ela veio.
    itens: structuredClone(modelo.itens).map((item) => ({ ...item, congelado: null })),
    gravacoes: structuredClone(modelo.gravacoes),
  };
}

/** O que cada item da grade teria no ar, para a tela mostrar antes de armar (o que já foi armado vem do congelado). */
export interface Previa {
  itemId: string;
  /** O gravado: o arquivo escolhido. A live não tem arquivo próprio. */
  arquivo: InfoArquivo | null;
  /** O episódio tem mais de 7 dias na data da grade. */
  antigo: boolean;
  /** Por que não há arquivo (pasta vazia, arquivo que sumiu...). */
  erro: string | null;
  /** A reserva da live; `null` se a live não tem reserva (e sempre `null` no gravado). */
  reserva: { arquivo: InfoArquivo | null; antigo: boolean; erro: string | null } | null;
}
