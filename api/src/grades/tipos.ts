import { Origem } from '../midia/episodio';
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
