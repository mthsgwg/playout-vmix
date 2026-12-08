import { AcaoGc, GradeDoDia, Inicio, Item, Transicao } from '../motor';
import { instante } from './horarios';
import { Congelado, GradeSalva, ItemDia } from './tipos';

/**
 * Cada objeto do motor é montado campo a campo, só com as chaves do tipo dele (nunca um `...` de um episódio, que traz
 * `tamanho` e `modificadoEm`, nem uma chave opcional com `undefined`): a grade armada e a grade editada são comparadas
 * com `isDeepStrictEqual`, e uma chave a mais faria duas grades iguais parecerem diferentes.
 */

function transicaoDoMotor(transicao: Transicao): Transicao {
  switch (transicao.tipo) {
    case 'corte':
      return { tipo: 'corte' };
    case 'fade':
      return { tipo: 'fade', duracaoMs: transicao.duracaoMs };
    case 'stinger':
      return { tipo: 'stinger', numero: transicao.numero };
  }
}

const gcDoMotor = (gc: AcaoGc): AcaoGc => ({
  gcPadraoId: gc.gcPadraoId,
  referencia: gc.referencia,
  deslocamentoMs: gc.deslocamentoMs,
  duracaoMs: gc.duracaoMs,
});

const arquivoDoMotor = (episodio: { caminho: string; duracaoMs: number }) => ({
  caminho: episodio.caminho,
  duracaoMs: episodio.duracaoMs,
});

function itemDoMotor(item: ItemDia, data: string): Item {
  const congelado: Congelado | null = item.congelado;
  if (congelado === null) throw new Error(`o item "${item.nome}" não está congelado (a grade precisa estar armada)`);

  const inicio: Inicio =
    item.inicio.tipo === 'fixo'
      ? { tipo: 'fixo', horario: instante(data, item.inicio.horario) }
      : { tipo: 'emSeguida' };
  const base = {
    id: item.id,
    nome: item.nome,
    inicio,
    transicao: transicaoDoMotor(item.transicao),
    gravar: item.gravar,
    gcs: item.gcs.map(gcDoMotor),
  };

  if (item.tipo === 'gravado') {
    if (congelado.tipo !== 'gravado') {
      throw new Error(`o item "${item.nome}" tem um congelado que não é de um item gravado`);
    }
    return { ...base, tipo: 'gravado', arquivo: arquivoDoMotor(congelado.arquivo) };
  }
  if (congelado.tipo !== 'live') throw new Error(`o item "${item.nome}" tem um congelado que não é de um item live`);
  return {
    ...base,
    tipo: 'live',
    inputSrt: congelado.inputKey,
    limite: instante(data, item.limite),
    reserva: congelado.reserva === null ? null : arquivoDoMotor(congelado.reserva),
  };
}

/**
 * A grade da data como o motor a lê: horários em instantes (−03:00), o arquivo e o input do que foi congelado, as
 * gravações como ações. Lança se algum item não tem `congelado`: só a grade armada vai para o motor.
 */
export function paraGradeDoMotor(grade: GradeSalva): GradeDoDia {
  return {
    data: grade.data,
    itens: grade.itens.map((item) => itemDoMotor(item, grade.data)),
    acoesGravacao: grade.gravacoes.map((g) => ({ horario: instante(grade.data, g.horario), comando: g.comando })),
  };
}
