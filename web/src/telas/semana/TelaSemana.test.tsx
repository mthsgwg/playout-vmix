import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Congelado,
  EstadoDaContinuacao,
  Excecoes,
  GradeSalva,
  GravacaoModelo,
  InfoArquivo,
  ItemDia,
  ItemModelo,
  ModeloDoDia,
  PlanoPrevisto,
  Previa,
  PreviaDeOrigem,
  ResultadoConferencia,
  ResumoDaGrade,
} from '@/api/tipos';
import { dataDe, diaDaSemana, instante, somarDias } from '@/lib/tempo';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, instalarApiFalsa, type PedidoFalso, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaSemana } from './TelaSemana';

const QUINTA = '2026-12-10';
const SABADO = '2026-12-12';
const SABADO_19 = '2026-12-19';
const TERCA = '2026-12-15';
const MIN = 60_000;
const t = (horario: string, data = SABADO): number => instante(data, horario);

/** Como a API escreve a data nas mensagens (`textoDaData`, `api/src/grades/horarios.ts`): 'sábado 12/12'. */
const NOMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const textoDaData = (data: string) => `${NOMES[diaDaSemana(data)]} ${data.slice(8, 10)}/${data.slice(5, 7)}`;
/** `gradeMudou` (`api/src/grades/versao.ts`). */
const outraPessoa = (data: string) => `outra pessoa mudou a grade de ${textoDaData(data)}; recarregue a tela e refaça a mudança`;

const MISSA: ItemModelo = {
  id: 'missa',
  nome: 'Missa',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '10:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [],
};
const NOVELA: ItemModelo = {
  id: 'novela',
  nome: 'Novela',
  tipo: 'gravado',
  inicio: { tipo: 'emSeguida' },
  transicao: { tipo: 'fade', duracaoMs: 1000 },
  gravar: false,
  origem: { tipo: 'arquivo', caminho: 'D:\\P\\novela.mp4' },
  gcs: [],
};
const JORNAL: ItemModelo = {
  id: 'jornal',
  nome: 'Jornal',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '11:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  input: 'SRT-1',
  limite: '12:00:00',
  reserva: { tipo: 'pasta', caminho: 'E:\\Reservas\\Jornal' },
  gcs: [],
};
const DO_MODELO = [MISSA, NOVELA, JORNAL];
const REDE_DA_TARDE: ItemModelo = {
  id: 'rede-tarde',
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: { tipo: 'fixo', horario: '13:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
};

const EP2: InfoArquivo = { caminho: 'D:\\P\\Missa\\ep2.mp4', modificadoEm: t('08:00', '2026-12-09'), tamanho: 1000 };
const EP3: InfoArquivo = { caminho: 'D:\\P\\Missa\\ep3.mp4', modificadoEm: t('09:00', '2026-12-11'), tamanho: 2000 };
const NOVELA_MP4: InfoArquivo = { caminho: 'D:\\P\\novela.mp4', modificadoEm: t('09:00', '2026-12-08'), tamanho: 1000 };
const RESERVA_R1: InfoArquivo = { caminho: 'E:\\Reservas\\Jornal\\r1.mp4', modificadoEm: t('07:00', '2026-12-09'), tamanho: 3000 };

/** O que o armar congela de cada item (`api/src/grades/resolucao.ts`): o vídeo com a duração; da live, a key e a reserva. */
const CONGELADOS: Record<string, Congelado> = {
  missa: { tipo: 'gravado', arquivo: { ...EP2, duracaoMs: 30 * MIN } },
  novela: { tipo: 'gravado', arquivo: { ...NOVELA_MP4, duracaoMs: 20 * MIN } },
  jornal: { tipo: 'live', inputKey: 'KEY-SRT-1', reserva: { ...RESERVA_R1, duracaoMs: 60 * MIN } },
};

/** O congelado de um item que a tela incluiu: o que o `congelar` leria (aqui, um arquivo qualquer da origem). */
function congelar(item: ItemModelo): Congelado {
  if (item.tipo === 'rede') return { tipo: 'rede' };
  if (item.tipo === 'live') return { tipo: 'live', inputKey: `KEY-${item.input}`, reserva: null };
  const caminho = item.origem.tipo === 'arquivo' ? item.origem.caminho : `${item.origem.caminho}\\novo.mp4`;
  return { tipo: 'gravado', arquivo: { caminho, modificadoEm: t('08:00', '2026-12-09'), tamanho: 500, duracaoMs: 10 * MIN } };
}

/** O plano de uma grade com Missa 10:00–10:30, Novela até 10:50, contingência e Jornal 11:00–12:00 (`api/src/grades/plano.ts`). */
const planoDe = (data: string): PlanoPrevisto => ({
  data,
  itens: [
    { itemId: 'missa', inicio: t('10:00', data), fim: t('10:30', data), desfecho: 'ok', arquivo: { ...EP2, duracaoMs: 30 * MIN, antigo: false }, reserva: null },
    { itemId: 'novela', inicio: t('10:30', data), fim: t('10:50', data), desfecho: 'ok', arquivo: { ...NOVELA_MP4, duracaoMs: 20 * MIN, antigo: false }, reserva: null },
    { itemId: 'jornal', inicio: t('11:00', data), fim: t('12:00', data), desfecho: 'ok', arquivo: null, reserva: { ...RESERVA_R1, duracaoMs: 60 * MIN, antigo: false } },
  ],
  contingencias: [{ inicio: t('10:50', data), fim: t('11:00', data) }],
  conflitos: [],
  problemas: [],
});

const PREVIA_DE_ORIGEM: PreviaDeOrigem = { arquivo: EP2, duracaoMs: 30 * MIN, antigo: false, erro: null };

const semModelo = (diaSemana: number): ModeloDoDia => ({ diaSemana, itens: [], gravacoes: [], versao: null });
const MODELO_DO_SABADO: ModeloDoDia = { diaSemana: 6, itens: DO_MODELO, gravacoes: [], versao: 5 };

/**
 * Uma grade guardada na API falsa: a grade, os itens do modelo de onde ela veio, o episódio mais novo de cada pasta e,
 * se o teste quer, se ela pode ser continuada (sem isso, `continuacaoDe` responde como a API, pela grade e pela data).
 */
interface NaApi {
  grade: GradeSalva;
  modelo: ItemModelo[] | null;
  maisNovo: Record<string, InfoArquivo>;
  continuacao?: EstadoDaContinuacao;
}

const comCongelado = (itens: ItemModelo[], armada: boolean): ItemDia[] =>
  itens.map((item) => ({ ...item, congelado: armada ? (CONGELADOS[item.id] ?? congelar(item)) : null }));

function naoArmada(data: string, itens: ItemModelo[] = DO_MODELO, extra: Partial<GradeSalva> = {}): NaApi {
  return {
    grade: { data, armada: false, armadaEm: null, itens: comCongelado(itens, false), gravacoes: [], trechos: [], versao: 77, ...extra },
    modelo: DO_MODELO,
    maisNovo: {},
  };
}

function armada(data: string, itens: ItemModelo[] = DO_MODELO, extra: Partial<GradeSalva> = {}): NaApi {
  return {
    grade: { data, armada: true, armadaEm: t('11:20', '2026-12-09'), itens: comCongelado(itens, true), gravacoes: [], trechos: [], versao: 88, ...extra },
    modelo: DO_MODELO,
    maisNovo: {},
  };
}

/** JSON com as chaves em ordem: a comparação do `isDeepStrictEqual` da API não liga para a ordem das chaves. */
const estavel = (valor: unknown): string =>
  JSON.stringify(valor, (_chave, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
  );

function semCongeladoNaApi(item: ItemModelo): object {
  const { congelado: _congelado, ...resto } = item as ItemDia;
  return resto;
}

/** `excecoesDaData` (`api/src/grades/excecoes.ts`). */
function excecoesDe({ grade, modelo }: NaApi): Excecoes {
  if (modelo === null) return { itens: {}, tirados: [] };
  const doModelo = new Map(modelo.map((item) => [item.id, item]));
  const itens: Excecoes['itens'] = {};
  for (const item of grade.itens) {
    const original = doModelo.get(item.id);
    if (original === undefined) itens[item.id] = 'incluido';
    else if (estavel(semCongeladoNaApi(item)) !== estavel(semCongeladoNaApi(original))) itens[item.id] = 'alterado';
  }
  const daGrade = new Set(grade.itens.map((item) => item.id));
  return { itens, tirados: modelo.filter((item) => !daGrade.has(item.id)).map((item) => item.nome) };
}

const infoDe = ({ caminho, modificadoEm, tamanho }: InfoArquivo): InfoArquivo => ({ caminho, modificadoEm, tamanho });

/**
 * `ArmadaService.estadoDaContinuacao` (`api/src/grades/armada.service.ts` e `continuacao.ts`): a não armada e a de outra
 * data não continuam; a armada de hoje, só a que o teste diz que terminou (`continuacao`).
 */
function continuacaoDe({ grade, continuacao }: NaApi): EstadoDaContinuacao {
  if (continuacao !== undefined) return continuacao;
  if (!grade.armada) return { pode: false, motivo: `a grade de ${textoDaData(grade.data)} não está armada` };
  if (grade.data !== dataDe(Date.now())) return { pode: false, motivo: 'só a grade de hoje pode ser continuada' };
  const motivo = `a grade de ${textoDaData(grade.data)} ainda não terminou; edite os itens que não começaram`;
  return { pode: false, motivo };
}

/** `GradesService.previa`: a armada mostra o congelado e, nas pastas, o episódio mais novo; o rascunho, o disco. */
function previaDe({ grade, maisNovo }: NaApi): Previa[] {
  return grade.itens.map((item) => {
    const vazio = { arquivo: null, antigo: false, erro: null, maisNovo: null };
    if (item.tipo === 'rede') return { itemId: item.id, ...vazio, reserva: null };
    if (item.tipo === 'live') {
      return { itemId: item.id, ...vazio, reserva: item.reserva === null ? null : { ...vazio } };
    }
    const congelado = item.congelado?.tipo === 'gravado' ? infoDe(item.congelado.arquivo) : null;
    return {
      itemId: item.id,
      ...vazio,
      arquivo: congelado,
      maisNovo: grade.armada && item.origem.tipo === 'pasta' ? (maisNovo[item.id] ?? null) : null,
      reserva: null,
    };
  });
}

const resumo = (g: GradeSalva): ResumoDaGrade => ({
  data: g.data,
  armada: g.armada,
  itens: g.itens.length,
  primeiro: g.itens[0]?.inicio.tipo === 'fixo' ? g.itens[0].inicio.horario : null,
});

interface CorpoDoPut {
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  versao: number | null;
}

/** O que o `congelar` lê do item: a origem do gravado; o input e a reserva da live; nada na Rede Minas (`armada.service.ts`). */
const oQueCongelaLe = (item: ItemModelo): string =>
  estavel(
    item.tipo === 'gravado'
      ? { origem: item.origem }
      : item.tipo === 'live'
        ? { input: item.input, reserva: item.reserva }
        : {},
  );

/**
 * A API das grades como os controllers a respondem (`grades.controller.ts`, `grades.service.ts`, `armada.service.ts`,
 * `conferencia.controller.ts`), para as datas de 09/12 a 29/12. Cada mudança passa a versão adiante.
 */
function servidor({
  modelos = { 6: MODELO_DO_SABADO },
  grades = [],
  conflitos = [],
  conferencia = { problemas: [], observacoes: [] },
}: {
  modelos?: Partial<Record<number, ModeloDoDia>>;
  grades?: NaApi[];
  conflitos?: string[];
  conferencia?: Pick<ResultadoConferencia, 'problemas' | 'observacoes'>;
} = {}) {
  const listaDeModelos = [0, 1, 2, 3, 4, 5, 6].map((dia) => modelos[dia] ?? semModelo(dia));
  const guardadas = new Map(grades.map((g) => [g.grade.data, g]));
  let versao = 2000;
  const semGrade = (data: string) => falhaDaApi(404, [`não há grade de ${textoDaData(data)}`]);
  const naoEstaArmada = (data: string) => falhaDaApi(409, [`a grade de ${textoDaData(data)} não está armada`]);
  const guardada = (data: string): NaApi => {
    const g = guardadas.get(data);
    if (g === undefined) throw semGrade(data);
    return g;
  };

  const rotas: Record<string, RotaFalsa> = {
    'GET /modelos': () => listaDeModelos,
    'GET /grades': ({ params }) =>
      [...guardadas.values()]
        .map((g) => g.grade)
        .filter((g) => g.data >= params.de && g.data <= params.ate)
        .sort((a, b) => a.data.localeCompare(b.data))
        .map(resumo),
    'POST /conferencia': ({ corpo }) => ({ data: (corpo as { data: string }).data, em: Date.now(), ...conferencia }),
    'GET /gcs': () => [],
    'GET /vmix/inputs': () => [{ numero: 5, key: 'KEY-SRT-1', titulo: 'SRT-1', tipo: 'SRT' }],
    'GET /arquivos/origem': () => PREVIA_DE_ORIGEM,
  };

  for (let i = 0; i <= 20; i++) {
    const data = somarDias('2026-12-09', i);
    rotas[`GET /grades/${data}`] = () => {
      const g = guardada(data);
      return { grade: g.grade, previa: previaDe(g), excecoes: excecoesDe(g), continuacao: continuacaoDe(g) };
    };
    rotas[`GET /grades/${data}/plano`] = () => {
      const { grade } = guardada(data);
      const plano = planoDe(data);
      return { ...plano, itens: plano.itens.filter((p) => grade.itens.some((item) => item.id === p.itemId)) };
    };
    rotas[`POST /grades/${data}/gerar`] = ({ corpo }) => {
      const { substituir = false } = corpo as { substituir?: boolean };
      const dia = diaDaSemana(data);
      const modelo = listaDeModelos[dia];
      if (modelo.itens.length === 0) throw falhaDaApi(404, [`não há modelo para ${NOMES[dia]}`]);
      const existente = guardadas.get(data);
      if (existente?.grade.armada) throw falhaDaApi(409, [`a grade de ${textoDaData(data)} está armada: desarme para gerar de novo`]);
      if (existente && !substituir) throw falhaDaApi(409, [`já existe grade de ${textoDaData(data)}: mande substituir para trocar`]);
      const grade: GradeSalva = {
        data,
        armada: false,
        armadaEm: null,
        itens: comCongelado(modelo.itens, false),
        gravacoes: modelo.gravacoes,
        trechos: [],
        versao: versao++,
      };
      guardadas.set(data, { grade, modelo: modelo.itens, maisNovo: {} });
      return grade;
    };
    rotas[`PUT /grades/${data}`] = ({ corpo }) => {
      const { itens, gravacoes, versao: lida } = corpo as CorpoDoPut;
      if (lida === null) throw falhaDaApi(400, ['versao: deve ser o número que veio com a grade, não null']);
      const g = guardada(data);
      if (lida !== g.grade.versao) throw falhaDaApi(409, [outraPessoa(data)]);
      const guardados = new Map(g.grade.itens.map((item) => [item.id, item]));
      const congeladoDe = (item: ItemModelo): Congelado | null => {
        if (!g.grade.armada) return null;
        const antes = guardados.get(item.id);
        return antes?.congelado && oQueCongelaLe(antes) === oQueCongelaLe(item) ? antes.congelado : congelar(item);
      };
      g.grade = {
        ...g.grade,
        itens: itens.map((item) => ({ ...item, congelado: congeladoDe(item) })),
        gravacoes,
        versao: versao++,
      };
      return g.grade;
    };
    // Só os itens e as gravações novos, com a versão; a grade continuada ainda não terminou (`continuacaoDe`).
    rotas[`POST /grades/${data}/continuar`] = ({ corpo }) => {
      const { itens, gravacoes, versao: lida } = corpo as CorpoDoPut;
      const g = guardada(data);
      if (lida !== g.grade.versao) throw falhaDaApi(409, [outraPessoa(data)]);
      const estado = continuacaoDe(g);
      if (!estado.pode) throw falhaDaApi(409, [estado.motivo]);
      g.grade = {
        ...g.grade,
        itens: [...g.grade.itens, ...comCongelado(itens, true)],
        gravacoes: [...g.grade.gravacoes, ...gravacoes],
        trechos: [...g.grade.trechos, { primeiroItemId: itens[0].id, abertoEm: Date.now() }],
        versao: versao++,
      };
      g.continuacao = undefined;
      return g.grade;
    };
    rotas[`POST /grades/${data}/armar`] = () => {
      const g = guardada(data);
      if (g.grade.armada) throw falhaDaApi(409, ['a grade já está armada']);
      if (g.grade.itens.length === 0) throw falhaDaApi(400, ['a grade não tem itens para armar']);
      g.grade = { ...g.grade, armada: true, armadaEm: Date.now(), itens: comCongelado(g.grade.itens, true), versao: versao++ };
      return { grade: g.grade, conflitos };
    };
    rotas[`POST /grades/${data}/desarmar`] = () => {
      const g = guardada(data);
      if (!g.grade.armada) throw naoEstaArmada(data);
      g.grade = {
        ...g.grade,
        armada: false,
        armadaEm: null,
        itens: g.grade.itens.map((item) => ({ ...item, congelado: null })),
        versao: versao++,
      };
      return g.grade;
    };
    for (const id of ['missa', 'novela', 'jornal']) {
      rotas[`POST /grades/${data}/itens/${id}/reescolher`] = () => {
        const g = guardada(data);
        if (!g.grade.armada) throw naoEstaArmada(data);
        const alvo = g.grade.itens.find((item) => item.id === id);
        if (alvo === undefined) throw falhaDaApi(404, [`a grade de ${textoDaData(data)} não tem o item "${id}"`]);
        if (alvo.tipo !== 'gravado' || alvo.origem.tipo !== 'pasta') throw falhaDaApi(400, ['o item não vem de uma pasta']);
        const novo = g.maisNovo[id] ?? EP2;
        delete g.maisNovo[id];
        g.grade = {
          ...g.grade,
          itens: g.grade.itens.map((item) =>
            item.id === id ? { ...item, congelado: { tipo: 'gravado', arquivo: { ...novo, duracaoMs: 25 * MIN } } } : item,
          ),
          versao: versao++,
        };
        return g.grade;
      };
    }
  }
  return { guardadas, rotas };
}

type Servidor = ReturnType<typeof servidor>;

function abrir({
  rota = '/fim-de-semana',
  rotas = {},
  ...opcoes
}: Parameters<typeof servidor>[0] & {
  rota?: string;
  rotas?: Record<string, RotaFalsa> | ((s: Servidor) => Record<string, RotaFalsa>);
} = {}) {
  const s = servidor(opcoes);
  const falsa = instalarApiFalsa({ ...s.rotas, ...(typeof rotas === 'function' ? rotas(s) : rotas) });
  const user = userEvent.setup();
  const tela = renderizar(
    <>
      <TelaSemana />
      <Toaster />
    </>,
    { rota },
  );
  const chamadas = (rota: string) => falsa.chamadas.filter((c) => `${c.metodo} ${c.url}` === rota);
  return { user, servidor: s, falsa, chamadas, tela };
}

const titulo = (texto: string) => screen.findByRole('heading', { level: 3, name: texto });
const linha = (nome: string) => screen.getByRole('listitem', { name: nome });
const achar = (nome: string) => screen.findByRole('listitem', { name: nome });
const datas = () => within(screen.getByRole('navigation', { name: 'Próximas datas' }));
const botaoDaData = (nome: RegExp) => datas().getByRole('button', { name: nome });

/** Os nomes dos itens da lista, na ordem (a linha de contingência não tem nome). */
const nomesNaLista = () =>
  within(screen.getByRole('list', { name: 'Itens' }))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))
    .filter((nome) => nome !== null);

/** Um pedido que só responde quando o teste solta. */
function segurar(rota: RotaFalsa) {
  let soltar!: () => void;
  const solto = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const segurada = async (pedido: PedidoFalso) => {
    await solto;
    return rota(pedido);
  };
  return { segurada, soltar };
}

beforeEach(() => {
  // Hoje é quinta, 10/12, meio-dia: as próximas datas vão até 24/12.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(t('12:00:00', QUINTA));
});

afterEach(() => {
  vi.useRealTimers();
  // O sonner guarda os avisos num lugar só e o `Toaster` do teste seguinte os mostraria de novo.
  toast.dismiss();
  localStorage.clear();
});

describe('Tela Fim de semana — as datas', () => {
  it('as próximas datas com modelo ou grade, com o estado; abre na primeira', async () => {
    abrir({ grades: [armada(SABADO), naoArmada(TERCA, [MISSA])] });
    expect(await titulo('Sábado, 12/12/2026')).toBeInTheDocument();
    const botoes = datas().getAllByRole('button');
    expect(botoes).toHaveLength(3);
    expect(within(botoes[0]).getByText('Sábado 12/12')).toBeInTheDocument();
    expect(within(botoes[0]).getByText('armada')).toBeInTheDocument();
    expect(within(botoes[1]).getByText('Terça 15/12')).toBeInTheDocument();
    expect(within(botoes[1]).getByText('não armada')).toBeInTheDocument();
    expect(within(botoes[2]).getByText('Sábado 19/12')).toBeInTheDocument();
    expect(within(botoes[2]).getByText('não gerada')).toBeInTheDocument();
    expect(botoes[0]).toHaveAttribute('aria-pressed', 'true');
    expect(botoes[2]).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByText('Aparecem as datas cujo dia da semana tem modelo. As que já passaram estão no Registro.'),
    ).toBeInTheDocument();
  });

  it('?data= abre a data pedida (o link do No ar)', async () => {
    const { chamadas } = abrir({ rota: `/fim-de-semana?data=${SABADO_19}`, grades: [armada(SABADO)] });
    expect(await titulo('Sábado, 19/12/2026')).toBeInTheDocument();
    expect(botaoDaData(/Sábado 19\/12/)).toHaveAttribute('aria-pressed', 'true');
    expect(chamadas(`GET /grades/${SABADO}`)).toHaveLength(0);
  });

  it('?data= de uma data fora da lista abre a primeira', async () => {
    abrir({ rota: '/fim-de-semana?data=2026-12-01', grades: [armada(SABADO)] });
    expect(await titulo('Sábado, 12/12/2026')).toBeInTheDocument();
  });

  it('clicar numa data a abre', async () => {
    const { user, chamadas } = abrir({ grades: [armada(SABADO)] });
    await titulo('Sábado, 12/12/2026');
    await user.click(botaoDaData(/Sábado 19\/12/));
    expect(await titulo('Sábado, 19/12/2026')).toBeInTheDocument();
    expect(botaoDaData(/Sábado 19\/12/)).toHaveAttribute('aria-pressed', 'true');
    expect(botaoDaData(/Sábado 12\/12/)).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(chamadas(`GET /grades/${SABADO_19}`)).toHaveLength(1));
  });

  it('nenhum dia com modelo e nenhuma grade', async () => {
    abrir({ modelos: {} });
    expect(await screen.findByText('Nenhum dia com modelo. Monte a grade modelo primeiro.')).toBeInTheDocument();
  });

  it('a rota /fim-de-semana abre a tela', async () => {
    instalarApiFalsa(servidor({ grades: [armada(SABADO)] }).rotas);
    renderizar(<RotasDoApp />, { rota: '/fim-de-semana' });
    expect(screen.getByRole('heading', { level: 2, name: 'Fim de semana' })).toBeInTheDocument();
    expect(await achar('Missa')).toBeInTheDocument();
  });
});

describe('Tela Fim de semana — a data sem grade', () => {
  it('gerar do modelo do dia: a grade aparece, não armada', async () => {
    const { user, chamadas } = abrir();
    expect(await screen.findByText('Esta data ainda não tem grade.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conferir' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Gerar do modelo de sábado' }));

    expect(await achar('Missa')).toBeInTheDocument();
    expect(chamadas(`POST /grades/${SABADO}/gerar`)).toHaveLength(1);
    expect(chamadas(`POST /grades/${SABADO}/gerar`)[0].corpo).toEqual({});
    expect(chamadas(`POST /grades/${SABADO}/gerar`)[0].headers['Content-Type']).toBe('application/json');
    expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal']);
    expect(await screen.findByText('Grade de 12/12 gerada do modelo')).toBeInTheDocument();
    expect(screen.getByText('não armada: o playout não vai agir neste dia')).toBeInTheDocument();
    // A lista das datas também é lida de novo.
    await waitFor(() => expect(within(botaoDaData(/Sábado 12\/12/)).getByText('não armada')).toBeInTheDocument());
  });

  it('gerar recusado: a mensagem da API aparece', async () => {
    const { user } = abrir({
      rotas: {
        [`POST /grades/${SABADO}/gerar`]: () => {
          throw falhaDaApi(404, ['não há modelo para sábado']);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Gerar do modelo de sábado' }));
    expect(await screen.findByText('não há modelo para sábado')).toBeInTheDocument();
    expect(screen.getByText('Esta data ainda não tem grade.')).toBeInTheDocument();
  });
});

describe('Tela Fim de semana — o cabeçalho', () => {
  it('não armada: selo âmbar; Conferir, Armar e Gerar de novo; sem Desarmar', async () => {
    abrir({ grades: [naoArmada(SABADO)] });
    expect(await screen.findByText('não armada: o playout não vai agir neste dia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conferir' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Armar' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Gerar de novo do modelo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Desarmar' })).toBeNull();
  });

  it('armada: "armada em DD/MM HH:MM"; Conferir e Desarmar; sem Armar nem Gerar de novo', async () => {
    abrir({ grades: [armada(SABADO)] });
    expect(await screen.findByText('armada em 09/12 11:20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conferir' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Desarmar' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Armar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Gerar de novo do modelo' })).toBeNull();
  });

  it('armar: a grade fica armada, com os vídeos congelados', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO)] });
    await user.click(await screen.findByRole('button', { name: 'Armar' }));
    expect(await screen.findByText('Grade armada: os vídeos foram fixados')).toBeInTheDocument();
    expect(chamadas(`POST /grades/${SABADO}/armar`)[0].corpo).toEqual({});
    expect(chamadas(`POST /grades/${SABADO}/armar`)[0].headers['Content-Type']).toBe('application/json');
    // O armar congela pelo ffprobe, um vídeo por vez: prazo maior que os 10 s de sempre.
    expect(chamadas(`POST /grades/${SABADO}/armar`)[0].timeout).toBeGreaterThanOrEqual(60_000);
    expect(await screen.findByText('armada em 10/12 12:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desarmar' })).toBeInTheDocument();
    expect(await within(linha('Missa')).findByText('congelado')).toBeInTheDocument();
    await waitFor(() => expect(within(botaoDaData(/Sábado 12\/12/)).getByText('armada')).toBeInTheDocument());
  });

  it('armar com conflitos: a caixa âmbar mostra cada um', async () => {
    const conflitos = ['"Novela" passa das 11h00 em 10 min', 'gravação das 12h55: iniciada e nunca parada'];
    const { user } = abrir({ grades: [naoArmada(SABADO)], conflitos });
    await user.click(await screen.findByRole('button', { name: 'Armar' }));
    expect(await screen.findByText('Grade armada, com avisos')).toBeInTheDocument();
    expect(screen.getByText(conflitos[0])).toBeInTheDocument();
    expect(screen.getByText(conflitos[1])).toBeInTheDocument();
    expect(await screen.findByText('armada em 10/12 12:00')).toBeInTheDocument();
  });

  it('armar recusado mostra os problemas', async () => {
    const problemas = ['"Missa": a pasta "D:\\P\\Missa" não tem nenhum vídeo', '"Jornal": não achei o input "SRT-1" no vMix'];
    const { user } = abrir({
      grades: [naoArmada(SABADO)],
      rotas: {
        [`POST /grades/${SABADO}/armar`]: () => {
          throw falhaDaApi(422, problemas);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Armar' }));
    expect(await screen.findByText('"Missa": a pasta "D:\\P\\Missa" não tem nenhum vídeo')).toBeInTheDocument();
    expect(screen.getByText('"Jornal": não achei o input "SRT-1" no vMix')).toBeInTheDocument();
    expect(screen.getByText('Não dá para armar')).toBeInTheDocument();
    expect(screen.getByText('não armada: o playout não vai agir neste dia')).toBeInTheDocument();
    // Fechar a caixa.
    await user.click(screen.getByRole('button', { name: 'Fechar o aviso' }));
    expect(screen.queryByText('Não dá para armar')).toBeNull();
  });

  it('desarmar pede confirmação e solta a grade', async () => {
    const { user, chamadas } = abrir({ grades: [armada(SABADO)] });
    await user.click(await screen.findByRole('button', { name: 'Desarmar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Desarmar a grade?' });
    expect(
      within(dialogo).getByText(
        'O playout deixa de agir nesta data. Os vídeos fixados ao armar são soltos: ao armar de novo, ele escolhe outra vez.',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(chamadas(`POST /grades/${SABADO}/desarmar`)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Desarmar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Desarmar' }));
    expect(await screen.findByText('Grade desarmada')).toBeInTheDocument();
    expect(chamadas(`POST /grades/${SABADO}/desarmar`)).toHaveLength(1);
    expect(chamadas(`POST /grades/${SABADO}/desarmar`)[0].corpo).toEqual({});
    expect(await screen.findByText('não armada: o playout não vai agir neste dia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Armar' })).toBeInTheDocument();
  });

  it('desarmar desabilitado a partir de 10 min antes do primeiro item', async () => {
    // 09:49:59 do sábado, primeiro item às 10:00: ainda dá.
    vi.setSystemTime(t('09:49:59'));
    const antes = abrir({ grades: [armada(SABADO)] });
    expect(await screen.findByRole('button', { name: 'Desarmar' })).toBeEnabled();
    antes.tela.unmount();

    // 09:50: o playout já está no preparo; a API recusaria.
    vi.setSystemTime(t('09:50:00'));
    abrir({ grades: [armada(SABADO)] });
    const desarmar = await screen.findByRole('button', { name: 'Desarmar' });
    expect(desarmar).toBeDisabled();
    expect(desarmar).toHaveAttribute('title', 'A grade já começou ou começa em menos de 10 min: use Assumir manual');
  });

  it('desarmar recusado: a mensagem da API aparece e a tela relê a grade', async () => {
    const recusa = 'a grade de sábado 12/12 já começou; desarmar apagaria o registro dela';
    const { user, chamadas } = abrir({
      grades: [armada(SABADO)],
      rotas: {
        [`POST /grades/${SABADO}/desarmar`]: () => {
          throw falhaDaApi(409, [recusa]);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Desarmar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Desarmar' }));
    expect(await screen.findByText(recusa)).toBeInTheDocument();
    await waitFor(() => expect(chamadas(`GET /grades/${SABADO}`)).toHaveLength(2));
  });

  it('gerar de novo pede confirmação e manda substituir', async () => {
    const { user, chamadas, servidor: s } = abrir({ grades: [naoArmada(SABADO, [MISSA])] });
    await user.click(await screen.findByRole('button', { name: 'Gerar de novo do modelo' }));
    const dialogo = screen.getByRole('dialog', { name: 'Gerar de novo do modelo?' });
    expect(within(dialogo).getByText('As exceções desta data (itens alterados, incluídos ou tirados) se perdem.')).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(chamadas(`POST /grades/${SABADO}/gerar`)).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Gerar de novo do modelo' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Gerar de novo' }));
    expect(await screen.findByText('Grade de 12/12 gerada do modelo')).toBeInTheDocument();
    expect(chamadas(`POST /grades/${SABADO}/gerar`)[0].corpo).toEqual({ substituir: true });
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal']));
    expect(s.guardadas.get(SABADO)?.grade.itens).toHaveLength(3);
  });
});

describe('Tela Fim de semana — a conferência', () => {
  const PROBLEMAS = ['a grade não está armada', 'live "Jornal": o input SRT-1 não existe no vMix'];
  const OBSERVACOES = ['"Missa": o episódio ep2.mp4 é de 09/12 e pode ser repetido'];

  it('conferir mostra o resultado: problemas em vermelho, observações em âmbar, com a hora', async () => {
    const { user, chamadas } = abrir({
      grades: [naoArmada(SABADO)],
      conferencia: { problemas: PROBLEMAS, observacoes: OBSERVACOES },
    });
    await user.click(await screen.findByRole('button', { name: 'Conferir' }));
    expect(await screen.findByText('Conferência: 2 problema(s)')).toBeInTheDocument();
    expect(chamadas('POST /conferencia')[0].corpo).toEqual({ data: SABADO });
    // A conferência lê o vMix, o NTV-GC e roda o ffprobe: prazo maior que os 10 s de sempre.
    expect(chamadas('POST /conferencia')[0].timeout).toBeGreaterThanOrEqual(60_000);
    expect(screen.getByText('✕ a grade não está armada')).toHaveClass('text-red-700');
    expect(screen.getByText('✕ live "Jornal": o input SRT-1 não existe no vMix')).toHaveClass('text-red-700');
    expect(screen.getByText('⚠ "Missa": o episódio ep2.mp4 é de 09/12 e pode ser repetido')).toHaveClass('text-amber-800');
    expect(screen.getByText('em 10/12 12:00')).toBeInTheDocument();
  });

  it('sem problemas: "Conferência: OK"', async () => {
    const { user } = abrir({ grades: [armada(SABADO)], conferencia: { problemas: [], observacoes: OBSERVACOES } });
    await user.click(await screen.findByRole('button', { name: 'Conferir' }));
    expect(await screen.findByText('Conferência: OK')).toBeInTheDocument();
    expect(screen.getByText('⚠ "Missa": o episódio ep2.mp4 é de 09/12 e pode ser repetido')).toBeInTheDocument();
  });

  it('a conferência guardada da data reaparece ao voltar', async () => {
    const opcoes = {
      grades: [naoArmada(SABADO), naoArmada(SABADO_19)],
      conferencia: { problemas: PROBLEMAS, observacoes: [] },
    };
    const { user, chamadas, tela } = abrir(opcoes);
    await user.click(await screen.findByRole('button', { name: 'Conferir' }));
    expect(await screen.findByText('Conferência: 2 problema(s)')).toBeInTheDocument();

    // Outra data: a conferência é de 12/12, não aparece em 19/12.
    await user.click(botaoDaData(/Sábado 19\/12/));
    await titulo('Sábado, 19/12/2026');
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.queryByText(/^Conferência/)).toBeNull();

    // De volta a 12/12: a mesma conferência, sem pedir de novo.
    await user.click(botaoDaData(/Sábado 12\/12/));
    expect(await screen.findByText('Conferência: 2 problema(s)')).toBeInTheDocument();
    expect(screen.getByText('em 10/12 12:00')).toBeInTheDocument();
    expect(chamadas('POST /conferencia')).toHaveLength(1);

    // Fechou a tela e abriu de novo (outra aba, outro dia): vem do navegador.
    tela.unmount();
    abrir(opcoes);
    expect(await screen.findByText('Conferência: 2 problema(s)')).toBeInTheDocument();
    expect(screen.getByText('✕ a grade não está armada')).toBeInTheDocument();
  });

  it('conferir falhou: a mensagem aparece', async () => {
    const { user } = abrir({
      grades: [naoArmada(SABADO)],
      rotas: {
        'POST /conferencia': () => {
          throw falhaDaApi(500, ['o banco não respondeu']);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Conferir' }));
    expect(await screen.findByText('Não deu para conferir: o banco não respondeu')).toBeInTheDocument();
  });
});

describe('Tela Fim de semana — os itens', () => {
  it('a lista: horário previsto, exceções da data e "Tirados só nesta data"', async () => {
    const EXTRA: ItemModelo = { ...NOVELA, id: 'extra', nome: 'Extra', origem: { tipo: 'arquivo', caminho: 'D:\\P\\extra.mp4' } };
    abrir({ grades: [naoArmada(SABADO, [{ ...MISSA, nome: 'Missa solene' }, EXTRA, JORNAL])] });
    expect(await achar('Missa solene')).toBeInTheDocument();
    expect(within(linha('Missa solene')).getByText('alterado só nesta data')).toBeInTheDocument();
    expect(within(linha('Extra')).getByText('incluído só nesta data')).toBeInTheDocument();
    expect(within(linha('Jornal')).queryByText(/só nesta data/)).toBeNull();
    expect(screen.getByText('Tirados só nesta data: Novela')).toBeInTheDocument();
    expect(await within(linha('Missa solene')).findByText('10:00:00–10:30:00')).toBeInTheDocument();
    expect(screen.getByText('Mudanças aqui são exceções só de 12/12/2026: o modelo não muda.')).toBeInTheDocument();
  });

  it('na grade armada, o texto diz que só os itens que ainda não foram ao ar mudam', async () => {
    abrir({ grades: [armada(SABADO)] });
    expect(
      await screen.findByText(
        'Mudanças aqui são exceções só de 12/12/2026: o modelo não muda. Numa grade armada, só dá para mexer nos itens que ainda não foram ao ar.',
      ),
    ).toBeInTheDocument();
  });

  it('cada ação salva a grade inteira na hora, sem o congelado, com a versão', async () => {
    const { user, chamadas } = abrir({ grades: [armada(SABADO, DO_MODELO, { gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }] })] });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Descer' }));
    expect(await screen.findByText('Grade armada alterada: o plano foi recalculado')).toBeInTheDocument();
    const put = chamadas(`PUT /grades/${SABADO}`)[0];
    expect(put.corpo).toEqual({
      itens: [MISSA, JORNAL, NOVELA],
      gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }],
      versao: 88,
    });
    expect(put.headers['Content-Type']).toBe('application/json');
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Jornal', 'Novela']));
  });

  it('a mudança seguinte vai com a versão nova; na grade não armada, "Grade salva"', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO)] });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Descer' }));
    expect(await screen.findByText('Grade salva')).toBeInTheDocument();
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Jornal', 'Novela']));
    await waitFor(() => expect(within(linha('Novela')).getByRole('button', { name: 'Subir' })).toBeEnabled());
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(2));
    expect(chamadas(`PUT /grades/${SABADO}`)[1].corpo).toEqual({ itens: DO_MODELO, gravacoes: [], versao: 2000 });
  });

  it('outra pessoa mudou: 409, a mensagem, a tela relê e a mudança seguinte vai com a versão dela', async () => {
    const { user, chamadas, servidor: s } = abrir({ grades: [naoArmada(SABADO)] });
    await achar('Novela');
    // Outra pessoa tirou a Novela depois que esta tela leu.
    s.guardadas.set(SABADO, naoArmada(SABADO, [MISSA, JORNAL], { versao: 90 }));
    await user.click(within(linha('Missa')).getByRole('button', { name: 'Descer' }));
    expect(await screen.findByText(outraPessoa(SABADO))).toBeInTheDocument();
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Jornal']));
    expect(screen.getByText('Tirados só nesta data: Novela')).toBeInTheDocument();

    await user.click(within(linha('Jornal')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(2));
    expect(chamadas(`PUT /grades/${SABADO}`)[1].corpo).toEqual({ itens: [JORNAL, MISSA], gravacoes: [], versao: 90 });
  });

  it('409: a tela fica ocupada até a grade nova chegar', async () => {
    const leitura = segurar(() => {
      const relida = naoArmada(SABADO, [MISSA, JORNAL], { versao: 90 });
      return { grade: relida.grade, previa: [], excecoes: { itens: {}, tirados: [] }, continuacao: continuacaoDe(relida) };
    });
    let releu = false;
    const { user, chamadas } = abrir({
      grades: [naoArmada(SABADO)],
      rotas: (s) => ({
        [`PUT /grades/${SABADO}`]: () => {
          releu = true;
          throw falhaDaApi(409, [outraPessoa(SABADO)]);
        },
        // A primeira leitura responde na hora; a de depois do 409 espera o teste.
        [`GET /grades/${SABADO}`]: (pedido) => (releu ? leitura.segurada(pedido) : s.rotas[`GET /grades/${SABADO}`](pedido)),
      }),
    });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Descer' }));
    // O 409 já chegou e a tela já pediu a grade de novo...
    await waitFor(() => expect(chamadas(`GET /grades/${SABADO}`)).toHaveLength(2));
    // ...mas, enquanto a grade nova não chega, nada de mandar outra mudança com a versão velha.
    expect(within(linha('Missa')).getByRole('button', { name: 'Descer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Armar' })).toBeDisabled();
    leitura.soltar();
    expect(await screen.findByText(outraPessoa(SABADO))).toBeInTheDocument();
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Jornal']));
    expect(within(linha('Missa')).getByRole('button', { name: 'Descer' })).toBeEnabled();
  });

  it('enquanto salva, as ações ficam desligadas', async () => {
    let soltar = () => {};
    const { user } = abrir({
      grades: [naoArmada(SABADO)],
      rotas: (s) => {
        const pedido = segurar(s.rotas[`PUT /grades/${SABADO}`]);
        soltar = pedido.soltar;
        return { [`PUT /grades/${SABADO}`]: pedido.segurada };
      },
    });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Descer' }));
    expect(within(linha('Missa')).getByRole('button', { name: 'Editar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Incluir item nesta data' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Armar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gerar de novo do modelo' })).toBeDisabled();
    soltar();
    expect(await screen.findByText('Grade salva')).toBeInTheDocument();
    await waitFor(() => expect(within(linha('Missa')).getByRole('button', { name: 'Editar' })).toBeEnabled());
  });

  it('a API recusa: a mensagem aparece e a lista fica a do servidor', async () => {
    const recusa = 'item "jornal": horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)';
    const { user } = abrir({
      grades: [naoArmada(SABADO)],
      rotas: {
        [`PUT /grades/${SABADO}`]: () => {
          throw falhaDaApi(400, [recusa]);
        },
      },
    });
    await user.click(within(await achar('Jornal')).getByRole('button', { name: 'Subir' }));
    expect(await screen.findByText(recusa)).toBeInTheDocument();
    expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal']);
  });

  it('tirar pergunta com o texto da data; tirar o último deixa a grade vazia, com as gravações', async () => {
    const gravacoes: GravacaoModelo[] = [{ horario: '06:00:00', comando: 'iniciar' }];
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO, [MISSA], { gravacoes })] });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Tirar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Tirar o item desta data?' });
    // A grade da data continua existindo sem itens, com as gravações: nada de aviso de que elas saem.
    expect(within(dialogo).getByText('"Missa" sai só de 12/12/2026. O modelo não muda.')).toBeInTheDocument();
    expect(within(dialogo).queryByText(/gravações/)).toBeNull();
    await user.click(within(dialogo).getByRole('button', { name: 'Tirar' }));
    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(1));
    expect(chamadas(`PUT /grades/${SABADO}`)[0].corpo).toEqual({ itens: [], gravacoes, versao: 77 });
    expect(await screen.findByText('Grade vazia.')).toBeInTheDocument();
    expect(screen.getByLabelText('Horário da gravação')).toHaveValue('06:00:00');
    expect(await screen.findByText('Tirados só nesta data: Missa, Novela, Jornal')).toBeInTheDocument();
  });

  it('+ Incluir item nesta data: o diálogo inclui no fim', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO)] });
    await achar('Missa');
    await user.click(screen.getByRole('button', { name: '+ Incluir item nesta data' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    await user.type(within(dialogo).getByLabelText('Nome'), 'Extra');
    await user.type(within(dialogo).getByLabelText('Vídeo'), 'D:\\P\\Extra');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const { itens } = chamadas(`PUT /grades/${SABADO}`)[0].corpo as CorpoDoPut;
    expect(itens.slice(0, 3)).toEqual(DO_MODELO);
    expect(itens[3]).toMatchObject({ nome: 'Extra', inicio: { tipo: 'emSeguida' }, origem: { tipo: 'pasta', caminho: 'D:\\P\\Extra' } });
    expect(await within(await achar('Extra')).findByText('incluído só nesta data')).toBeInTheDocument();
  });

  it('+ Incluir item depois de um item Rede Minas: o novo já vem com horário fixo (a Rede Minas fica no ar até ele)', async () => {
    const { user } = abrir({ grades: [naoArmada(SABADO, [MISSA, REDE_DA_TARDE])] });
    await achar('Rede Minas');
    await user.click(screen.getByRole('button', { name: '+ Incluir item nesta data' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    expect(within(dialogo).getByLabelText('Horário fixo')).toBeChecked();
    expect(within(dialogo).getByLabelText('Em seguida')).not.toBeChecked();
  });

  it('+ Incluir item numa grade sem itens: o primeiro já vem com horário fixo', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO, [])] });
    await screen.findByText('Grade vazia.');
    await user.click(screen.getByRole('button', { name: '+ Incluir item nesta data' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    expect(within(dialogo).getByLabelText('Horário fixo')).toBeChecked();
    await user.type(within(dialogo).getByLabelText('Nome'), 'Abertura');
    await user.type(within(dialogo).getByLabelText('Horário de início'), '06:00');
    await user.type(within(dialogo).getByLabelText('Vídeo'), 'D:\\P\\Abertura');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(1));
    const { itens } = chamadas(`PUT /grades/${SABADO}`)[0].corpo as CorpoDoPut;
    expect(itens).toEqual([expect.objectContaining({ nome: 'Abertura', inicio: { tipo: 'fixo', horario: '06:00:00' } })]);
  });

  it('editar: o diálogo da data troca o item e a lista marca "alterado só nesta data"', async () => {
    const { user, chamadas } = abrir({ grades: [armada(SABADO)] });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar "Missa" em 12/12/2026' });
    await user.clear(within(dialogo).getByLabelText('Nome'));
    await user.type(within(dialogo).getByLabelText('Nome'), 'Missa solene');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(chamadas(`PUT /grades/${SABADO}`)[0].corpo).toEqual({
      itens: [{ ...MISSA, nome: 'Missa solene' }, NOVELA, JORNAL],
      gravacoes: [],
      versao: 88,
    });
    expect(await within(await achar('Missa solene')).findByText('alterado só nesta data')).toBeInTheDocument();
  });

  it('a recusa da API fica no diálogo, que não fecha', async () => {
    const recusa = '"Missa": a pasta "D:\\P\\Nova" não tem nenhum vídeo';
    const { user } = abrir({
      grades: [armada(SABADO)],
      rotas: {
        [`PUT /grades/${SABADO}`]: () => {
          throw falhaDaApi(422, [recusa]);
        },
      },
    });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog');
    await user.clear(within(dialogo).getByLabelText('Vídeo'));
    await user.type(within(dialogo).getByLabelText('Vídeo'), 'D:\\P\\Nova');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent(recusa);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('as gravações soltas da data: incluir salva a grade com ela', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO)] });
    await achar('Missa');
    await user.click(screen.getByRole('button', { name: '+ Gravação' }));
    await user.type(screen.getByLabelText('Horário da gravação'), '06:00{Enter}');
    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(1));
    expect(chamadas(`PUT /grades/${SABADO}`)[0].corpo).toEqual({
      itens: DO_MODELO,
      gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }],
      versao: 77,
    });
    expect(await screen.findByText('Grade salva')).toBeInTheDocument();
  });

  it('a gravação ainda sem horário fica na data dela: trocar de data não a leva junto', async () => {
    const { user, chamadas } = abrir({ grades: [naoArmada(SABADO), naoArmada(SABADO_19)] });
    // 19/12 já foi aberta: a grade dela está no cache e aparece na hora, sem "Lendo…" no meio.
    await achar('Missa');
    await user.click(botaoDaData(/Sábado 19\/12/));
    await titulo('Sábado, 19/12/2026');
    await achar('Missa');
    await user.click(botaoDaData(/Sábado 12\/12/));
    await titulo('Sábado, 12/12/2026');
    await user.click(screen.getByRole('button', { name: '+ Gravação' }));
    await user.type(screen.getByLabelText('Horário da gravação'), '06:0');
    await user.click(botaoDaData(/Sábado 19\/12/));
    await titulo('Sábado, 19/12/2026');
    expect(linha('Missa')).toBeInTheDocument();
    expect(screen.queryByLabelText('Horário da gravação')).toBeNull();
    expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(0);
    expect(chamadas(`PUT /grades/${SABADO_19}`)).toHaveLength(0);
  });

  it('trocar para o episódio mais novo chama reescolher', async () => {
    const grade = armada(SABADO);
    grade.maisNovo.missa = EP3;
    const { user, chamadas } = abrir({ grades: [grade] });
    const missa = await achar('Missa');
    expect(await within(missa).findByText('ep3.mp4')).toBeInTheDocument();
    await user.click(within(missa).getByRole('button', { name: 'Trocar para este' }));

    expect(await screen.findByText('Missa: trocado para ep3.mp4')).toBeInTheDocument();
    const pedido = chamadas(`POST /grades/${SABADO}/itens/missa/reescolher`);
    expect(pedido).toHaveLength(1);
    expect(pedido[0].corpo).toEqual({});
    expect(pedido[0].headers['Content-Type']).toBe('application/json');
    expect(pedido[0].timeout).toBeGreaterThanOrEqual(60_000);
    // A tela relê a grade: o episódio novo é o congelado, e o aviso some.
    await waitFor(() => expect(within(linha('Missa')).queryByRole('button', { name: 'Trocar para este' })).toBeNull());
    expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(0);
  });

  it('item que já foi ao ar fica sem ações', async () => {
    // Sábado, 10:40, grade de hoje armada: a Missa (10:00) e a Novela (10:30, em seguida) já começaram.
    vi.setSystemTime(t('10:40:00'));
    abrir({ grades: [armada(SABADO)] });
    const missa = await achar('Missa');
    await waitFor(() => expect(within(missa).getByText('já foi ao ar')).toBeInTheDocument());
    expect(within(missa).queryByRole('button', { name: 'Editar' })).toBeNull();
    expect(within(linha('Novela')).getByText('já foi ao ar')).toBeInTheDocument();
    expect(within(linha('Novela')).queryByRole('button', { name: 'Tirar' })).toBeNull();
    expect(within(linha('Jornal')).getByRole('button', { name: 'Editar' })).toBeEnabled();
    // O Jornal não passa à frente da Novela, que já foi ao ar.
    expect(within(linha('Jornal')).getByRole('button', { name: 'Subir' })).toBeDisabled();
  });

  it('sem o plano ainda, o em seguida depois de um item que já começou também fica sem ações', async () => {
    vi.setSystemTime(t('10:05:00'));
    const plano = segurar(() => planoDe(SABADO));
    abrir({ grades: [armada(SABADO)], rotas: { [`GET /grades/${SABADO}/plano`]: plano.segurada } });
    const novela = await achar('Novela');
    expect(within(linha('Missa')).getByText('já foi ao ar')).toBeInTheDocument();
    // Sem o plano não se sabe quando a Novela começa: o lado seguro é não mexer nela.
    expect(within(novela).getByText('já foi ao ar')).toBeInTheDocument();
    expect(within(linha('Jornal')).getByRole('button', { name: 'Editar' })).toBeEnabled();
    // Com o plano: a Novela só começa às 10:30.
    plano.soltar();
    await waitFor(() => expect(within(linha('Novela')).getByRole('button', { name: 'Editar' })).toBeEnabled());
    expect(within(linha('Missa')).getByText('já foi ao ar')).toBeInTheDocument();
  });

  it('a grade de hoje não armada, ou a armada de outro dia: todos os itens com ações', async () => {
    vi.setSystemTime(t('10:40:00'));
    const { user } = abrir({ grades: [naoArmada(SABADO), armada(SABADO_19)] });
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.queryByText('já foi ao ar')).toBeNull();
    await user.click(botaoDaData(/Sábado 19\/12/));
    await titulo('Sábado, 19/12/2026');
    expect(await achar('Missa')).toBeInTheDocument();
    expect(await screen.findByText('armada em 09/12 11:20')).toBeInTheDocument();
    expect(screen.queryByText('já foi ao ar')).toBeNull();
  });
});

describe('Tela Fim de semana — continuar a grade', () => {
  // Sábado, 15:20: a grade de hoje (Missa, Novela e Jornal) terminou às 12:00.
  const AGORA = t('15:20:00');
  const TERMINOU: EstadoDaContinuacao = { pode: true, fechaOManual: false, minimo: AGORA, terminouEm: t('12:00:00') };
  /** O cartão das gravações soltas (`GravacoesSoltas`): o da grade e o do painel têm o mesmo título. */
  const GRAVACOES = 'Gravações soltas (iniciar/parar num horário, fora de um item)';
  /** `estadoDoTrecho` (`api/src/grades/continuacao.ts`): terminou, mas o motor ainda não fechou, fora do manual. */
  const FECHANDO =
    'a grade de sábado 12/12 ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); ' +
    'tente de novo até 12h30, ou assuma o manual para fechar agora';
  const IDS_DE_ANTES = DO_MODELO.map((item) => item.id);

  /** A armada de hoje, terminada: pode continuar (ou o motivo de não poder). */
  const terminada = (continuacao: EstadoDaContinuacao = TERMINOU, extra: Partial<GradeSalva> = {}): NaApi => ({
    ...armada(SABADO, DO_MODELO, extra),
    continuacao,
  });
  const botaoContinuar = () => screen.findByRole('button', { name: 'Continuar a grade' });
  const painel = () => within(screen.getByRole('region', { name: 'Continuar a grade' }));
  const itensNovos = () =>
    within(painel().getByRole('list', { name: 'Itens novos' }))
      .queryAllByRole('listitem')
      .map((li) => li.getAttribute('aria-label'));

  /** "+ Incluir item" do painel: o diálogo de sempre, com o nome, o vídeo e, se vier, o horário fixo. */
  async function incluirNovo(user: ReturnType<typeof userEvent.setup>, nome: string, horario?: string) {
    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    await user.type(within(dialogo).getByLabelText('Nome'), nome);
    if (horario !== undefined) await user.type(within(dialogo).getByLabelText('Horário de início'), horario);
    await user.type(within(dialogo).getByLabelText('Vídeo'), `D:\\P\\${nome}`);
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  beforeEach(() => {
    vi.setSystemTime(AGORA);
  });

  it('mostra Continuar a grade só na armada de hoje que pode continuar', async () => {
    const { user, chamadas } = abrir({ grades: [terminada()] });
    const botao = await botaoContinuar();
    expect(botao).toBeEnabled();
    await user.click(botao);

    expect(
      painel().getByText(
        'A Rede Minas fica no ar até o primeiro programa novo. O primeiro precisa de horário fixo, a partir das 15h20.',
      ),
    ).toBeInTheDocument();
    expect(painel().queryByText(/manual/)).toBeNull();
    // Começa vazio: nada a mandar ainda.
    expect(itensNovos()).toEqual([]);
    expect(painel().getByText('Nenhum item novo.')).toBeInTheDocument();
    expect(painel().getByRole('button', { name: 'Continuar' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();

    // Cancelar fecha sem mandar nada.
    await incluirNovo(user, 'Tarde', '16:00');
    await user.click(painel().getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('region', { name: 'Continuar a grade' })).toBeNull();
    expect(await botaoContinuar()).toBeEnabled();
    expect(chamadas(`POST /grades/${SABADO}/continuar`)).toHaveLength(0);
    expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(0);
  });

  it('continuar: o item novo depois de um item Rede Minas novo já vem com horário fixo', async () => {
    const { user } = abrir({ grades: [terminada()] });
    await user.click(await botaoContinuar());
    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    await user.click(within(dialogo).getByLabelText('Rede Minas'));
    await user.type(within(dialogo).getByLabelText('Horário de início'), '16:00');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(itensNovos()).toEqual(['Rede Minas']);

    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Horário fixo')).toBeChecked();
    expect(within(screen.getByRole('dialog')).getByLabelText('Em seguida')).not.toBeChecked();
  });

  it('um item novo ao vivo aparece como "Ao vivo" no painel', async () => {
    const { user } = abrir({ grades: [terminada()] });
    await user.click(await botaoContinuar());
    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Incluir item em 12/12/2026' });
    await user.type(within(dialogo).getByLabelText('Nome'), 'Jornal da tarde');
    await user.click(within(dialogo).getByLabelText('Ao vivo'));
    await user.type(within(dialogo).getByLabelText('Horário de início'), '16:00');
    const entrada = within(dialogo).getByLabelText('Entrada do vMix');
    await waitFor(() => expect(within(entrada).getByRole('option', { name: 'SRT-1 (SRT)' })).toBeInTheDocument());
    await user.selectOptions(entrada, 'SRT-1');
    await user.type(within(dialogo).getByLabelText('Horário limite'), '17:00');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(itensNovos()).toEqual(['Jornal da tarde']);
    expect(within(painel().getByRole('list', { name: 'Itens novos' })).getByRole('listitem')).toHaveTextContent(
      'Jornal da tarde (novo) · Ao vivo',
    );
    expect(within(painel().getByRole('list', { name: 'Itens novos' })).getByRole('listitem')).toHaveTextContent(
      'FIXO 16:00:00',
    );
  });

  it('fora disso, o botão não aparece', async () => {
    // A grade de hoje, não armada.
    const rascunho = abrir({ grades: [naoArmada(SABADO)] });
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();
    rascunho.tela.unmount();

    // A armada de outra data.
    const outra = abrir({ rota: `/fim-de-semana?data=${SABADO_19}`, grades: [armada(SABADO_19)] });
    expect(await titulo('Sábado, 19/12/2026')).toBeInTheDocument();
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();
    outra.tela.unmount();

    // A armada de hoje que ainda não terminou: o motivo não fala em "fechando".
    abrir({ grades: [armada(SABADO)] });
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();
    expect(screen.queryByText(/^terminou às/)).toBeNull();
  });

  it('terminada: o cabeçalho diz quando ela terminou', async () => {
    abrir({ grades: [terminada()] });
    expect(await screen.findByText('terminou às 12h00')).toBeInTheDocument();
    expect(screen.getByText('armada em 09/12 11:20')).toBeInTheDocument();
  });

  it('terminada ou fechando: nem + Incluir item nesta data nem as gravações da grade; o painel é o caminho', async () => {
    // A de hoje que não terminou: os dois, como sempre.
    const noAr = abrir({ grades: [armada(SABADO)] });
    expect(await achar('Missa')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Incluir item nesta data' })).toBeInTheDocument();
    expect(screen.getByText(GRAVACOES)).toBeInTheDocument();
    noAr.tela.unmount();

    const gravacoes: GravacaoModelo[] = [{ horario: '06:00:00', comando: 'iniciar' }];
    const { user, tela } = abrir({ grades: [terminada(TERMINOU, { gravacoes })] });
    const botao = await botaoContinuar();
    expect(screen.queryByRole('button', { name: '+ Incluir item nesta data' })).toBeNull();
    expect(screen.queryByText(GRAVACOES)).toBeNull();
    // As do painel, sim: só elas.
    await user.click(botao);
    expect(screen.getAllByText(GRAVACOES)).toHaveLength(1);
    expect(painel().getByText(GRAVACOES)).toBeInTheDocument();
    expect(painel().getByRole('button', { name: '+ Incluir item' })).toBeInTheDocument();
    tela.unmount();

    abrir({ grades: [terminada({ pode: false, motivo: FECHANDO })] });
    expect(await botaoContinuar()).toBeDisabled();
    expect(screen.queryByRole('button', { name: '+ Incluir item nesta data' })).toBeNull();
    expect(screen.queryByText(GRAVACOES)).toBeNull();
  });

  it('ainda não terminou: a tela pergunta de novo a cada 30 s, e para quando ela termina', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(AGORA);
    const grade = armada(SABADO);
    const { chamadas } = abrir({ grades: [grade] });
    expect(await achar('Missa')).toBeInTheDocument();
    const lidas = () => chamadas(`GET /grades/${SABADO}`).length;
    const antes = lidas();

    // Não a cada 10 s, como enquanto fecha: a cada 30 s.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(lidas()).toBe(antes);
    await vi.advanceTimersByTimeAsync(20_000);
    await waitFor(() => expect(lidas()).toBe(antes + 1));

    // A grade terminou: o botão aparece, e a tela para de perguntar.
    grade.continuacao = TERMINOU;
    await vi.advanceTimersByTimeAsync(30_000);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar a grade' })).toBeEnabled());
    expect(screen.getByText('terminou às 12h00')).toBeInTheDocument();
    const depois = lidas();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(lidas()).toBe(depois);
  });

  it('ainda não terminou: fora da tela, ela não pergunta mais', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(AGORA);
    const { chamadas, tela } = abrir({ grades: [armada(SABADO)] });
    expect(await achar('Missa')).toBeInTheDocument();
    const lidas = () => chamadas(`GET /grades/${SABADO}`).length;
    tela.unmount();
    const antes = lidas();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(lidas()).toBe(antes);
  });

  it('fechando: o botão aparece desligado com o motivo', async () => {
    abrir({ grades: [terminada({ pode: false, motivo: FECHANDO })] });
    const botao = await botaoContinuar();
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute('title', FECHANDO);
  });

  it('fechando: a tela pergunta de novo e o botão liga quando a grade fecha', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(AGORA);
    const grade = terminada({ pode: false, motivo: FECHANDO });
    const { chamadas } = abrir({ grades: [grade] });
    expect(await botaoContinuar()).toBeDisabled();
    const lidas = chamadas(`GET /grades/${SABADO}`).length;

    // O motor do trecho fechou.
    grade.continuacao = { ...TERMINOU, minimo: t('15:20:10') };
    await vi.advanceTimersByTimeAsync(10_000);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continuar a grade' })).toBeEnabled());
    expect(chamadas(`GET /grades/${SABADO}`).length).toBeGreaterThan(lidas);
  });

  it('continuar manda só os itens e as gravações novos, com a versão', async () => {
    const gravacoes: GravacaoModelo[] = [
      { horario: '06:00:00', comando: 'iniciar' },
      { horario: '12:00:00', comando: 'parar' },
    ];
    const { user, chamadas } = abrir({ grades: [terminada(TERMINOU, { gravacoes })] });
    await user.click(await botaoContinuar());

    // O primeiro item novo precisa de horário fixo: já vem com ele; o seguinte, em seguida.
    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Horário fixo')).toBeChecked();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await incluirNovo(user, 'Tarde', '16:00');
    await user.click(painel().getByRole('button', { name: '+ Incluir item' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Em seguida')).toBeChecked();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await incluirNovo(user, 'Noite');
    await incluirNovo(user, 'Extra');
    expect(itensNovos()).toEqual(['Tarde', 'Noite', 'Extra']);

    // Editar e tirar mexem só no que vai ser mandado.
    const noite = within(painel().getByRole('listitem', { name: 'Noite' }));
    await user.click(noite.getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar "Noite" em 12/12/2026' });
    await user.clear(within(dialogo).getByLabelText('Nome'));
    await user.type(within(dialogo).getByLabelText('Nome'), 'Noite feliz');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(within(painel().getByRole('listitem', { name: 'Extra' })).getByRole('button', { name: 'Tirar' }));
    expect(itensNovos()).toEqual(['Tarde', 'Noite feliz']);

    // Uma gravação nova, no painel.
    await user.click(painel().getByRole('button', { name: '+ Gravação' }));
    await user.type(painel().getByLabelText('Horário da gravação'), '15:58{Enter}');
    await waitFor(() => expect(painel().getByLabelText('Horário da gravação')).toHaveValue('15:58:00'));
    expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(0);
    expect(chamadas(`POST /grades/${SABADO}/continuar`)).toHaveLength(0);

    await user.click(painel().getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByText('Grade continuada: os vídeos novos foram fixados')).toBeInTheDocument();
    const pedidos = chamadas(`POST /grades/${SABADO}/continuar`);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].corpo).toEqual({
      itens: [
        expect.objectContaining({
          nome: 'Tarde',
          tipo: 'gravado',
          inicio: { tipo: 'fixo', horario: '16:00:00' },
          origem: { tipo: 'pasta', caminho: 'D:\\P\\Tarde' },
        }),
        expect.objectContaining({ nome: 'Noite feliz', inicio: { tipo: 'emSeguida' } }),
      ],
      gravacoes: [{ horario: '15:58:00', comando: 'iniciar' }],
      versao: 88,
    });
    const { itens } = pedidos[0].corpo as CorpoDoPut;
    expect(itens.every((item) => !IDS_DE_ANTES.includes(item.id) && !('congelado' in item))).toBe(true);
    expect(pedidos[0].headers['Content-Type']).toBe('application/json');
    // Congela os vídeos novos pelo ffprobe, como o armar: prazo maior que os 10 s de sempre.
    expect(pedidos[0].timeout).toBeGreaterThanOrEqual(60_000);

    // A tela relê a grade: os itens novos na lista, o painel fechado.
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal', 'Tarde', 'Noite feliz']));
    expect(screen.queryByRole('region', { name: 'Continuar a grade' })).toBeNull();
  });

  it('uma recusa mostra Não dá para continuar e as mensagens', async () => {
    const recusa = 'o primeiro item novo ("Tarde") começa às 15h00; ele precisa começar depois das 15h20';
    const { user, chamadas } = abrir({
      grades: [terminada()],
      rotas: {
        [`POST /grades/${SABADO}/continuar`]: () => {
          throw falhaDaApi(409, [recusa]);
        },
      },
    });
    await user.click(await botaoContinuar());
    await incluirNovo(user, 'Tarde', '15:00');
    await user.click(painel().getByRole('button', { name: 'Continuar' }));

    expect(await painel().findByText('Não dá para continuar')).toBeInTheDocument();
    expect(painel().getByText('Resolva antes:')).toBeInTheDocument();
    expect(painel().getByText(recusa)).toBeInTheDocument();
    // 409: a tela relê a grade; o painel fica com o que foi preenchido, para corrigir.
    await waitFor(() => expect(chamadas(`GET /grades/${SABADO}`)).toHaveLength(2));
    expect(itensNovos()).toEqual(['Tarde']);
    expect(painel().getByRole('button', { name: 'Continuar' })).toBeEnabled();
    // Fechar a caixa.
    await user.click(painel().getByRole('button', { name: 'Fechar o aviso' }));
    expect(screen.queryByText('Não dá para continuar')).toBeNull();
  });

  it('outra pessoa continuou antes: a recusa e o motivo ficam no painel, e o Continuar desliga', async () => {
    const { user } = abrir({
      grades: [terminada()],
      rotas: ({ guardadas }) => ({
        [`POST /grades/${SABADO}/continuar`]: () => {
          // A outra continuação já entrou: a grade relida ainda não terminou.
          const g = guardadas.get(SABADO)!;
          const outro = comCongelado([{ ...JORNAL, id: 'outro', nome: 'Outro' }], true);
          g.grade = { ...g.grade, itens: [...g.grade.itens, ...outro], versao: 95 };
          g.continuacao = undefined;
          throw falhaDaApi(409, [outraPessoa(SABADO)]);
        },
      }),
    });
    await user.click(await botaoContinuar());
    await incluirNovo(user, 'Tarde', '16:00');
    await user.click(painel().getByRole('button', { name: 'Continuar' }));

    expect(await painel().findByText(outraPessoa(SABADO))).toBeInTheDocument();
    expect(
      painel().getByText('a grade de sábado 12/12 ainda não terminou; edite os itens que não começaram'),
    ).toBeInTheDocument();
    expect(painel().getByRole('button', { name: 'Continuar' })).toBeDisabled();
    expect(itensNovos()).toEqual(['Tarde']);
    expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal', 'Outro']);
    await user.click(painel().getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('region', { name: 'Continuar a grade' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();
  });

  it('em manual, o painel avisa que continuar fecha a grade agora', async () => {
    const { user } = abrir({
      grades: [terminada({ pode: true, fechaOManual: true, minimo: t('12:00:00'), terminouEm: t('12:00:00') })],
    });
    await user.click(await botaoContinuar());
    expect(
      painel().getByText(
        'A Rede Minas fica no ar até o primeiro programa novo. O primeiro precisa de horário fixo, a partir das 12h00.',
      ),
    ).toBeInTheDocument();
    expect(painel().getByText('A grade está em manual: continuar fecha a grade agora.')).toBeInTheDocument();
  });

  it('depois de continuar, os itens que já foram ao ar ficam só leitura e os novos se editam', async () => {
    const { user, chamadas } = abrir({ grades: [terminada()] });
    await user.click(await botaoContinuar());
    await incluirNovo(user, 'Tarde', '16:00');
    await user.click(painel().getByRole('button', { name: 'Continuar' }));
    await waitFor(() => expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal', 'Tarde']));

    for (const nome of ['Missa', 'Novela', 'Jornal']) {
      expect(within(linha(nome)).getByText('já foi ao ar')).toBeInTheDocument();
      expect(within(linha(nome)).queryByRole('button', { name: 'Editar' })).toBeNull();
    }
    // A grade continuada ainda não terminou: nada de continuar de novo.
    expect(screen.queryByRole('button', { name: 'Continuar a grade' })).toBeNull();

    // O item novo se edita como os da armada em andamento: o PUT de sempre, com a grade inteira e a versão nova.
    await user.click(within(linha('Tarde')).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar "Tarde" em 12/12/2026' });
    await user.clear(within(dialogo).getByLabelText('Nome'));
    await user.type(within(dialogo).getByLabelText('Nome'), 'Tarde de sábado');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(chamadas(`PUT /grades/${SABADO}`)).toHaveLength(1));
    const { itens, versao } = chamadas(`PUT /grades/${SABADO}`)[0].corpo as CorpoDoPut;
    expect(itens.slice(0, 3)).toEqual(DO_MODELO);
    expect(itens[3]).toMatchObject({ nome: 'Tarde de sábado', inicio: { tipo: 'fixo', horario: '16:00:00' } });
    expect(versao).toBe(2000);
    expect(await achar('Tarde de sábado')).toBeInTheDocument();
  });
});
