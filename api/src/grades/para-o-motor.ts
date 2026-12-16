import { AcaoGc, Arquivo, GradeDoDia, Inicio, Item, Transicao } from '../motor';
import { instante } from './horarios';
import { Congelado, Cortes, GradeSalva, GravacaoModelo, ItemDia, ItemModelo } from './tipos';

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

const arquivoDoMotor = (episodio: { caminho: string; duracaoMs: number }): Arquivo => ({
  caminho: episodio.caminho,
  duracaoMs: episodio.duracaoMs,
});

/**
 * O arquivo do gravado no motor, com os `cortes` do item: a duração **no ar** (a do episódio menos os dois cortes) e,
 * só com corte no começo, onde ele entra (`inicioMs`). Cortes que não deixam nada do vídeo dão duração 0, sem
 * `inicioMs` (o item não ocupa tempo, como o gravado sem arquivo): o plano os mostra como problema, e o armar e a
 * edição da armada os recusam antes (`problemaDosCortes`). A reserva da live nunca tem cortes.
 */
function arquivoCortado(episodio: { caminho: string; duracaoMs: number }, cortes: Cortes | undefined): Arquivo {
  if (cortes === undefined) return arquivoDoMotor(episodio);
  const duracaoMs = episodio.duracaoMs - cortes.inicioMs - cortes.fimMs;
  if (duracaoMs <= 0) return { caminho: episodio.caminho, duracaoMs: 0 };
  if (cortes.inicioMs === 0) return { caminho: episodio.caminho, duracaoMs };
  return { caminho: episodio.caminho, duracaoMs, inicioMs: cortes.inicioMs };
}

/** O que um item tem de igual nas duas grades do motor (a armada e a prevista): tudo, menos o arquivo e o input. */
function baseDoMotor(item: ItemModelo, data: string) {
  const inicio: Inicio =
    item.inicio.tipo === 'fixo'
      ? { tipo: 'fixo', horario: instante(data, item.inicio.horario) }
      : { tipo: 'emSeguida' };
  return {
    id: item.id,
    nome: item.nome,
    inicio,
    transicao: transicaoDoMotor(item.transicao),
    gravar: item.gravar,
    gcs: item.gcs.map(gcDoMotor),
  };
}

const acoesDoMotor = (gravacoes: readonly GravacaoModelo[], data: string) =>
  gravacoes.map((g) => ({ horario: instante(data, g.horario), comando: g.comando }));

function itemDoMotor(item: ItemDia, data: string): Item {
  const congelado: Congelado | null = item.congelado;
  if (congelado === null) throw new Error(`o item "${item.nome}" não está congelado (a grade precisa estar armada)`);

  const base = baseDoMotor(item, data);
  if (item.tipo === 'gravado') {
    if (congelado.tipo !== 'gravado') {
      throw new Error(`o item "${item.nome}" tem um congelado que não é de um item gravado`);
    }
    return { ...base, tipo: 'gravado', arquivo: arquivoCortado(congelado.arquivo, item.cortes) };
  }
  if (item.tipo === 'rede') {
    if (congelado.tipo !== 'rede') {
      throw new Error(`o item "${item.nome}" tem um congelado que não é de um item Rede Minas`);
    }
    return { ...base, tipo: 'rede' };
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
 * A grade da data como o motor a lê: horários em instantes (−03:00), o arquivo (com os cortes do item) e o input do que
 * foi congelado, as gravações como ações. Lança se algum item não tem `congelado`: só a grade armada vai para o motor.
 * A versão e os trechos não vão ao motor (a linha do banco, sem `versao`, também serve): quem quer só o trecho atual
 * passa por `trechoAtual` antes.
 */
export function paraGradeDoMotor(grade: Omit<GradeSalva, 'versao' | 'trechos'>): GradeDoDia {
  return {
    data: grade.data,
    itens: grade.itens.map((item) => itemDoMotor(item, grade.data)),
    acoesGravacao: acoesDoMotor(grade.gravacoes, grade.data),
  };
}

/** O arquivo que o plano previsto escolheu para um item: o do gravado (`item`) ou a reserva da live (`reserva`). */
export type Escolhido = { item: Arquivo | null; reserva: Arquivo | null };

/**
 * A grade da data como o motor a lê, antes de armar: o mesmo desenho de `paraGradeDoMotor`, mas o arquivo vem de
 * `escolhidos` (por id de item) em vez do congelado, com os cortes do item. O gravado sem arquivo (pasta vazia, arquivo
 * que sumiu, duração que o ffprobe não leu) entra com `{ caminho: '', duracaoMs: 0 }`, que não ocupa tempo; a live usa
 * o input do item como `inputSrt` (o plano não procura a key no vMix) e a reserva escolhida, ou `null`.
 */
export function gradeDoMotorPrevista(
  data: string,
  itens: readonly ItemModelo[],
  gravacoes: readonly GravacaoModelo[],
  escolhidos: ReadonlyMap<string, Escolhido>,
): GradeDoDia {
  const doMotor = (item: ItemModelo): Item => {
    const base = baseDoMotor(item, data);
    const escolhido = escolhidos.get(item.id);
    if (item.tipo === 'gravado') {
      const arquivo = arquivoCortado(escolhido?.item ?? { caminho: '', duracaoMs: 0 }, item.cortes);
      return { ...base, tipo: 'gravado', arquivo };
    }
    if (item.tipo === 'rede') return { ...base, tipo: 'rede' };
    const reserva = escolhido?.reserva ?? null;
    return {
      ...base,
      tipo: 'live',
      inputSrt: item.input,
      limite: instante(data, item.limite),
      reserva: reserva === null ? null : arquivoDoMotor(reserva),
    };
  };
  return { data, itens: itens.map(doMotor), acoesGravacao: acoesDoMotor(gravacoes, data) };
}
