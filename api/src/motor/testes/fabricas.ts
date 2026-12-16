import { AcaoGravacao, Arquivo, Fato, GradeDoDia, Item, ItemGravado, ItemLive, ItemRede } from '../tipos';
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

/**
 * O programa G das specs (o "G da Tarefa 5"): gravado de 45 min fixo às 12:00, com gc1 (início +5 s, por 8 s)
 * e gc2 (fim −120 s, por 10 s).
 */
export function programaG(): ItemGravado {
  return gravado('G', 45, '12:00', {
    gcs: [
      { gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5_000, duracaoMs: 8_000 },
      { gcPadraoId: 'gc2', referencia: 'fim', deslocamentoMs: 120_000, duracaoMs: 10_000 },
    ],
  });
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

/** O item Rede Minas: no ar do início dele até o próximo FIXO (`fixoEm` é o início dele; sem ele, entra em seguida). */
export function rede(id: string, fixoEm?: string, extra: Partial<ItemRede> = {}): ItemRede {
  return {
    id,
    nome: id,
    tipo: 'rede',
    inicio: inicioDe(fixoEm),
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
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

/** O vídeo da vez da contingência: começou em `inicio`, acaba em `fim` e foi lido em `em` (horas no formato de `h()`). */
export function video(inicio: string, fim: string, em: string): Fato {
  return { tipo: 'videoDaContingencia', inicio: h(inicio), fim: h(fim), em: h(em) };
}

/** Falha do arquivo `caminho` do item (o padrão é o arquivo de `gravado(itemId)`; o da reserva vem explícito). */
export function falha(itemId: string, alvo: 'item' | 'reserva', hora: string, caminho = `C:/videos/${itemId}.mp4`): Fato {
  return { tipo: 'arquivoFalhou', itemId, alvo, caminho, em: h(hora) };
}
