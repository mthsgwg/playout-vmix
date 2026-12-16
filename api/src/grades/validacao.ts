import { GradeDoDia, Item, validarGrade } from '../motor';
import { descreverProblema } from '../runtime/textos-da-grade';
import { instante } from './horarios';
import { GravacaoModelo, ItemModelo } from './tipos';

/**
 * O modelo não tem data nem duração de vídeo: a conferência usa uma data qualquer e uma duração qualquer (> 0). Os
 * cortes do gravado não entram: sem a duração do vídeo, não há o que conferir neles (quem confere é o plano, e o armar
 * recusa).
 */
const DATA_PROVISORIA = '2000-01-01';
const DURACAO_PROVISORIA_MS = 60_000;

function paraOMotor(item: ItemModelo): Item {
  const base = {
    id: item.id,
    nome: item.nome,
    inicio:
      item.inicio.tipo === 'fixo'
        ? { tipo: 'fixo' as const, horario: instante(DATA_PROVISORIA, item.inicio.horario) }
        : { tipo: 'emSeguida' as const },
    transicao: item.transicao,
    gravar: item.gravar,
    gcs: item.gcs,
  };
  if (item.tipo === 'gravado') {
    return { ...base, tipo: 'gravado', arquivo: { caminho: item.origem.caminho, duracaoMs: DURACAO_PROVISORIA_MS } };
  }
  if (item.tipo === 'rede') return { ...base, tipo: 'rede' };
  return {
    ...base,
    tipo: 'live',
    inputSrt: item.input,
    limite: instante(DATA_PROVISORIA, item.limite),
    reserva: item.reserva && { caminho: item.reserva.caminho, duracaoMs: DURACAO_PROVISORIA_MS },
  };
}

/**
 * O que está errado nos itens de uma grade (modelo ou rascunho de uma data), em português, uma linha por problema e
 * sem repetir: monta uma `GradeDoDia` provisória e deixa o `validarGrade` do motor conferir ids, ordem dos horários
 * fixos e o resto. Sem itens, nada a dizer: o modelo sem itens é o dia sem modelo.
 */
export function problemasDosItens(itens: ItemModelo[], gravacoes: GravacaoModelo[]): string[] {
  if (itens.length === 0) return [];
  const grade: GradeDoDia = {
    data: DATA_PROVISORIA,
    itens: itens.map(paraOMotor),
    acoesGravacao: gravacoes.map((g) => ({ horario: instante(DATA_PROVISORIA, g.horario), comando: g.comando })),
  };
  return [...new Set(validarGrade(grade).map(descreverProblema))];
}
