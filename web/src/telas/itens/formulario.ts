import type { AcaoGc, ItemModelo, Origem, Transicao } from '@/api/tipos';
import { hmsParaMs, lerHorario, msParaHms } from '@/lib/tempo';
import { novoId } from '@/lib/texto';

/** Um GC do item como o diálogo o edita: deslocamento e duração em texto, como o operador digita. */
export interface GcFormulario {
  /** Só da tela (a `key` da linha); não vai para a API. */
  chave: string;
  /** '' até o operador escolher. */
  gcPadraoId: string;
  referencia: AcaoGc['referencia'];
  /** 'HH:MM:SS'. */
  deslocamento: string;
  /** Segundos. */
  duracao: string;
}

/**
 * O estado do diálogo do item: tudo o que o operador digita fica em texto até salvar. Guarda os campos do gravado e os
 * da live ao mesmo tempo, para trocar de tipo (e voltar) sem perder o que já foi preenchido; `paraItem` leva só os do
 * tipo escolhido.
 */
export interface ItemFormulario {
  /** `null`: item novo, que ganha um id ao salvar. */
  id: string | null;
  nome: string;
  tipo: ItemModelo['tipo'];
  inicio: ItemModelo['inicio']['tipo'];
  /** O horário fixo como digitado: 'HH:MM' ou 'HH:MM:SS'. */
  horario: string;
  transicao: Transicao['tipo'];
  /** Segundos de fade. */
  fade: string;
  stinger: 1 | 2 | 3 | 4;
  /** De onde vem o vídeo do gravado. */
  origem: Origem;
  /** A live: o input do vMix (pelo título). */
  input: string;
  /** A live: o horário limite como digitado. */
  limite: string;
  /** A live: o programa reserva; `null`, sem reserva. */
  reserva: Origem | null;
  gravar: boolean;
  gcs: GcFormulario[];
}

/** '1', '1.5' ou '1,5' segundos em ms (inteiro maior que zero, como a API pede); `null` se não é isso. */
export function segundosParaMs(texto: string): number | null {
  const limpo = texto.trim().replace(',', '.');
  if (limpo === '') return null;
  const segundos = Number(limpo);
  if (!Number.isFinite(segundos)) return null;
  const ms = Math.round(segundos * 1000);
  return ms > 0 ? ms : null;
}

/** ms em segundos para o campo: 1500 → '1.5'. */
const msParaSegundos = (ms: number): string => String(ms / 1000);

/** O GC que "+ GC" põe: depois do início, +00:00:05, por 8 s, ainda sem o GC escolhido. */
export const novoGc = (): GcFormulario => ({
  chave: novoId(),
  gcPadraoId: '',
  referencia: 'inicio',
  deslocamento: '00:00:05',
  duracao: '8',
});

/**
 * O form de um item que existe; sem item (`null`), o de um item novo: gravado, `inicioPadrao` (em seguida, se não vier;
 * horário fixo para o primeiro do dia, que precisa de um), corte, pasta vazia, sem GC. O item que existe fica com o
 * início dele.
 */
export function doItem(item: ItemModelo | null, inicioPadrao: ItemFormulario['inicio'] = 'emSeguida'): ItemFormulario {
  const novo: ItemFormulario = {
    id: null,
    nome: '',
    tipo: 'gravado',
    inicio: inicioPadrao,
    horario: '',
    transicao: 'corte',
    fade: '1',
    stinger: 1,
    origem: { tipo: 'pasta', caminho: '' },
    input: '',
    limite: '',
    reserva: null,
    gravar: false,
    gcs: [],
  };
  if (item === null) return novo;

  const t = item.transicao;
  return {
    ...novo,
    id: item.id,
    nome: item.nome,
    tipo: item.tipo,
    inicio: item.inicio.tipo,
    horario: item.inicio.tipo === 'fixo' ? item.inicio.horario : '',
    transicao: t.tipo,
    fade: t.tipo === 'fade' ? msParaSegundos(t.duracaoMs) : novo.fade,
    stinger: t.tipo === 'stinger' ? t.numero : novo.stinger,
    ...(item.tipo === 'gravado'
      ? { origem: { ...item.origem } }
      : { input: item.input, limite: item.limite, reserva: item.reserva && { ...item.reserva } }),
    gravar: item.gravar,
    gcs: item.gcs.map((gc) => ({
      chave: novoId(),
      gcPadraoId: gc.gcPadraoId,
      referencia: gc.referencia,
      deslocamento: msParaHms(gc.deslocamentoMs),
      duracao: msParaSegundos(gc.duracaoMs),
    })),
  };
}

const limparOrigem = (origem: Origem): Origem => ({ tipo: origem.tipo, caminho: origem.caminho.trim() });

/**
 * O item que vai para a API. Supõe o form já validado (`validarItem`): horários como 'HH:MM:SS', fade e GC em ms, textos
 * sem espaço nas pontas; item novo ganha um id (`novoId`).
 */
export function paraItem(f: ItemFormulario): ItemModelo {
  const transicao: Transicao =
    f.transicao === 'fade'
      ? { tipo: 'fade', duracaoMs: segundosParaMs(f.fade) ?? 0 }
      : f.transicao === 'stinger'
        ? { tipo: 'stinger', numero: f.stinger }
        : { tipo: 'corte' };
  const base = {
    id: f.id ?? novoId(),
    nome: f.nome.trim(),
    inicio: f.inicio === 'fixo' ? { tipo: 'fixo' as const, horario: lerHorario(f.horario) ?? f.horario } : { tipo: 'emSeguida' as const },
    transicao,
    gravar: f.gravar,
    gcs: f.gcs.map(
      (gc): AcaoGc => ({
        gcPadraoId: gc.gcPadraoId,
        referencia: gc.referencia,
        deslocamentoMs: hmsParaMs(gc.deslocamento) ?? 0,
        duracaoMs: segundosParaMs(gc.duracao) ?? 0,
      }),
    ),
  };
  if (f.tipo === 'gravado') return { ...base, tipo: 'gravado', origem: limparOrigem(f.origem) };
  return {
    ...base,
    tipo: 'live',
    input: f.input.trim(),
    limite: lerHorario(f.limite) ?? f.limite,
    reserva: f.reserva && limparOrigem(f.reserva),
  };
}
