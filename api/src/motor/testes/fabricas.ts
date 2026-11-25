import { AcaoGravacao, Arquivo, Fato, GradeDoDia, Item, ItemGravado, ItemLive } from '../tipos';
import { DIA_PADRAO, h } from './tempo';

function inicioDe(fixoEm?: string): ItemGravado['inicio'] {
  return fixoEm ? { tipo: 'fixo', horario: h(fixoEm) } : { tipo: 'emSeguida' };
}

export function gravado(id: string, duracaoMin: number, fixoEm?: string, extra: Partial<ItemGravado> = {}): ItemGravado {
  return {
    id,
    nome: id,
    tipo: 'gravado',
    inicio: inicioDe(fixoEm),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    arquivo: { caminho: `C:/videos/${id}.mp4`, duracaoMs: duracaoMin * 60_000 },
    ...extra,
  };
}

export function live(
  id: string,
  input: string,
  fixoEm: string | undefined,
  limite: string,
  extra: Partial<ItemLive> = {},
): ItemLive {
  return {
    id,
    nome: id,
    tipo: 'live',
    inicio: inicioDe(fixoEm),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    inputSrt: input,
    limite: h(limite),
    reserva: null,
    ...extra,
  };
}

export function reserva(id: string, duracaoMin: number): Arquivo {
  return { caminho: `C:/videos/${id}.mp4`, duracaoMs: duracaoMin * 60_000 };
}

export function grade(itens: Item[], acoesGravacao: AcaoGravacao[] = [], data = DIA_PADRAO): GradeDoDia {
  return { data, itens, acoesGravacao };
}

export function sinal(input: string, presente: boolean, hora: string): Fato {
  return { tipo: 'sinal', input, presente, em: h(hora) };
}

export function falha(itemId: string, alvo: 'item' | 'reserva', hora: string): Fato {
  return { tipo: 'arquivoFalhou', itemId, alvo, em: h(hora) };
}
