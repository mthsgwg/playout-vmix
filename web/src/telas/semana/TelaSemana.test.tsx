import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Congelado,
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
import { diaDaSemana, instante, somarDias } from '@/lib/tempo';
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

/** Uma grade guardada na API falsa: a grade, os itens do modelo de onde ela veio e o episódio mais novo de cada pasta. */
interface NaApi {
  grade: GradeSalva;
  modelo: ItemModelo[] | null;
  maisNovo: Record<string, InfoArquivo>;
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

/** `GradesService.previa`: a armada mostra o congelado e, nas pastas, o episódio mais novo; o rascunho, o disco. */
function previaDe({ grade, maisNovo }: NaApi): Previa[] {
  return grade.itens.map((item) => {
    const vazio = { arquivo: null, antigo: false, erro: null, maisNovo: null };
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

/** O que o `congelar` lê do item: a origem do gravado; o input e a reserva da live (`armada.service.ts`). */
const oQueCongelaLe = (item: ItemModelo): string =>
  estavel(item.tipo === 'gravado' ? { origem: item.origem } : { input: item.input, reserva: item.reserva });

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
    'GET /vmix/inputs': () => [],
    'GET /arquivos/origem': () => PREVIA_DE_ORIGEM,
  };

  for (let i = 0; i <= 20; i++) {
    const data = somarDias('2026-12-09', i);
    rotas[`GET /grades/${data}`] = () => {
      const g = guardada(data);
      return { grade: g.grade, previa: previaDe(g), excecoes: excecoesDe(g) };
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
    expect(await within(linha('Missa solene')).findByText('10:00–10:30')).toBeInTheDocument();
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
    const leitura = segurar(() => ({ grade: naoArmada(SABADO, [MISSA, JORNAL], { versao: 90 }).grade, previa: [], excecoes: { itens: {}, tirados: [] } }));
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
