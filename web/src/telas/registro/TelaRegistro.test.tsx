import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { GcPadrao, RegistroDoDia } from '@/api/tipos';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, falhaDeRede, instalarApiFalsa, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaRegistro } from './TelaRegistro';

const QUINTA = '2026-12-10';
const SABADO = '2026-12-05';

const GCS: GcPadrao[] = [
  { id: 'gc1', nome: 'Programa C', ativo: true },
  { id: 'gc2', nome: 'A seguir', ativo: true },
];

/**
 * O registro como `RegistroService.daData` o monta (`api/src/registro/registro.service.ts`, `registro.spec.ts`): um item por
 * desfecho que importa, o GC com o nome do item e o id do GC padrão, e os eventos em ordem.
 */
const DA_QUINTA: RegistroDoDia = {
  data: QUINTA,
  itens: [
    {
      itemId: 'missa',
      nome: 'Missa',
      tipo: 'gravado',
      previstoInicio: '10:00:00',
      previstoFim: '10:30:00',
      realInicio: '10:00:00',
      realFim: '10:30:00',
      noArDesde: '10:00:00',
      desfecho: 'ok',
      resultado: 'ok',
    },
    {
      itemId: 'jornal',
      nome: 'Jornal',
      tipo: 'live',
      previstoInicio: '11:00:00',
      previstoFim: '12:00:00',
      realInicio: '11:00:00',
      realFim: '12:00:00',
      noArDesde: '11:02:00',
      desfecho: 'limite',
      resultado: 'ok (limite)',
    },
    {
      itemId: 'doc',
      nome: 'Documentário',
      tipo: 'gravado',
      previstoInicio: '12:00:00',
      previstoFim: '12:15:00',
      realInicio: '12:00:00',
      realFim: '12:15:00',
      noArDesde: '12:00:00',
      desfecho: 'cortadoPorFixo',
      resultado: 'cortado pelo fixo',
    },
    {
      itemId: 'boletim',
      nome: 'Boletim',
      tipo: 'gravado',
      previstoInicio: '12:15:00',
      previstoFim: '12:30:00',
      realInicio: '12:15:00',
      realFim: '12:16:00',
      noArDesde: '12:15:00',
      desfecho: 'falhou',
      resultado: 'falhou',
    },
    {
      itemId: 'extra',
      nome: 'Extra',
      tipo: 'gravado',
      previstoInicio: '12:30:00',
      previstoFim: '12:40:00',
      realInicio: '12:30:00',
      realFim: '12:30:00',
      noArDesde: null,
      desfecho: 'pulado',
      resultado: 'pulado',
    },
    {
      itemId: 'ao-vivo',
      nome: 'Debate',
      tipo: 'live',
      previstoInicio: '13:00:00',
      previstoFim: '14:00:00',
      realInicio: '13:00:00',
      realFim: '13:40:00',
      noArDesde: '13:00:00',
      desfecho: 'encerrada',
      resultado: 'encerrada antes do limite',
    },
  ],
  gcs: [
    { itemId: 'jornal', item: 'Jornal', gc: 'gc1', previsto: '11:00:05', realInicio: '11:00:05', realFim: '11:00:13', resultado: 'ok' },
    { itemId: 'doc', item: 'Documentário', gc: 'gc2', previsto: '12:14:50', realInicio: null, realFim: null, resultado: 'não foi ao ar' },
    { itemId: 'boletim', item: 'Boletim', gc: 'gc-sumido', previsto: '12:15:05', realInicio: '12:15:05', realFim: '12:15:13', resultado: 'falhou' },
  ],
  eventos: [
    { em: '08:59:30', tipo: 'armar', texto: 'grade armada' },
    { em: '11:02:00', tipo: 'aviso', texto: '11h02 — live Jornal chegou → Jornal no ar' },
    { em: '12:16:00', tipo: 'aviso', texto: '12h16 — Boletim falhou → Documentário no ar' },
    { em: '12:20:00', tipo: 'manual', texto: '12h20 — operador assumiu o manual' },
    { em: '12:25:00', tipo: 'edicao', texto: 'item "Extra" tirado da grade' },
    { em: '12:26:00', tipo: 'conferencia', texto: 'conferência: sem problemas' },
  ],
};

const DO_SABADO: RegistroDoDia = {
  data: SABADO,
  itens: [
    {
      itemId: 'novela',
      nome: 'Novela',
      tipo: 'gravado',
      previstoInicio: '09:00:00',
      previstoFim: '09:50:00',
      realInicio: '09:00:00',
      realFim: '09:50:00',
      noArDesde: '09:00:00',
      desfecho: 'ok',
      resultado: 'ok',
    },
  ],
  gcs: [],
  eventos: [],
};

/** A API do registro como o controller a responde (`registro.controller.ts`): as datas e o registro de cada uma. */
function abrir(rotas: Record<string, RotaFalsa> = {}, rota = '/registro') {
  const falsa = instalarApiFalsa({
    'GET /registro': () => [QUINTA, SABADO],
    [`GET /registro/${QUINTA}`]: () => DA_QUINTA,
    [`GET /registro/${SABADO}`]: () => DO_SABADO,
    'GET /gcs': () => GCS,
    ...rotas,
  });
  const user = userEvent.setup();
  renderizar(<TelaRegistro />, { rota });
  return { falsa, user };
}

const tabela = (nome: string) => screen.getByRole('table', { name: nome });
/** A linha da tabela que tem o texto. */
const linhaCom = (nome: string, texto: string): HTMLElement => within(tabela(nome)).getByText(texto).closest('tr')!;
const seletor = () => screen.findByRole('combobox', { name: 'Data do registro' });

describe('Tela Registro', () => {
  it('abre na data mais nova, com as tabelas e o CSV', async () => {
    abrir();
    expect(await screen.findByRole('link', { name: 'Baixar CSV' })).toHaveAttribute('href', '/api/registro/2026-12-10/csv');
    expect(await screen.findByText('Missa')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'O que foi ao ar' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'GCs' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Eventos e avisos' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Registro' })).toBeInTheDocument();
  });

  it('o que foi ao ar: o tipo do item, o previsto e o real, com o resultado do serviço', async () => {
    abrir();
    await screen.findByText('Missa');
    expect(within(tabela('O que foi ao ar')).getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Item',
      'Previsto',
      'Real',
      'Resultado',
    ]);
    const missa = linhaCom('O que foi ao ar', 'Missa');
    expect(within(missa).getByText('(gravado)')).toBeInTheDocument();
    expect(within(missa).getAllByRole('cell')[1]).toHaveTextContent('10:00:00–10:30:00');
    expect(within(missa).getAllByRole('cell')[2]).toHaveTextContent('10:00:00–10:30:00');
    expect(within(missa).getByText('ok')).toBeInTheDocument();
    // O item de live: o real é o da janela; o "ok (limite)" é o texto do serviço, sem tradução da tela.
    const jornal = linhaCom('O que foi ao ar', 'Jornal');
    expect(within(jornal).getByText('(live)')).toBeInTheDocument();
    expect(within(jornal).getAllByRole('cell')[1]).toHaveTextContent('11:00:00–12:00:00');
    expect(within(jornal).getByText('ok (limite)')).toBeInTheDocument();
    expect(within(linhaCom('O que foi ao ar', 'Boletim')).getAllByRole('cell')[2]).toHaveTextContent('12:15:00–12:16:00');
  });

  it('o resultado em cor: ok verde, cortado ou encerrado âmbar, pulado e falhou vermelho', async () => {
    abrir();
    await screen.findByText('Missa');
    const cor = (nome: string, texto: string) => within(linhaCom('O que foi ao ar', nome)).getByText(texto).className;
    expect(cor('Missa', 'ok')).toContain('bg-green-100');
    expect(cor('Jornal', 'ok (limite)')).toContain('bg-green-100');
    expect(cor('Documentário', 'cortado pelo fixo')).toContain('bg-amber-100');
    expect(cor('Debate', 'encerrada antes do limite')).toContain('bg-amber-100');
    expect(cor('Boletim', 'falhou')).toContain('bg-red-100');
    expect(cor('Extra', 'pulado')).toContain('bg-red-100');
  });

  it('GCs: o item, o nome do GC (o id se o NTV-GC não o conhece), o previsto, o real e o resultado em cor', async () => {
    abrir();
    expect(await screen.findByText('Programa C')).toBeInTheDocument();
    expect(within(tabela('GCs')).getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Item',
      'GC',
      'Previsto',
      'Real',
      'Resultado',
    ]);
    const [, jornal, doc, boletim] = within(tabela('GCs')).getAllByRole('row');
    expect(within(jornal).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Jornal',
      'Programa C',
      '11:00:05',
      '11:00:05–11:00:13',
      'ok',
    ]);
    expect(within(jornal).getByText('ok').className).toContain('bg-green-100');
    // O GC que não chegou a entrar no ar não tem real.
    expect(within(doc).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Documentário',
      'A seguir',
      '12:14:50',
      '—',
      'não foi ao ar',
    ]);
    expect(within(doc).getByText('não foi ao ar').className).toContain('bg-amber-100');
    // O NTV-GC não conhece "gc-sumido": o id aparece, e o aviso de falha vale mesmo com o GC no ar.
    expect(within(boletim).getAllByRole('cell')[1]).toHaveTextContent('gc-sumido');
    expect(within(boletim).getByText('falhou').className).toContain('bg-red-100');
  });

  it('sem os nomes dos GCs (NTV-GC fora), a tabela sai com os ids', async () => {
    abrir({
      'GET /gcs': () => {
        throw falhaDaApi(502, ['o NTV-GC não respondeu']);
      },
    });
    await screen.findByText('Missa');
    expect(await within(tabela('GCs')).findByText('gc1')).toBeInTheDocument();
    expect(within(tabela('GCs')).getByText('gc2')).toBeInTheDocument();
  });

  it('eventos e avisos: a hora, o tipo e o texto, na ordem que o serviço mandou', async () => {
    abrir();
    await screen.findByText('Missa');
    const linhas = within(tabela('Eventos e avisos')).getAllByRole('row').slice(1);
    expect(linhas.map((l) => within(l).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['08:59:30', 'armar', 'grade armada'],
      ['11:02:00', 'aviso', '11h02 — live Jornal chegou → Jornal no ar'],
      ['12:16:00', 'aviso', '12h16 — Boletim falhou → Documentário no ar'],
      ['12:20:00', 'manual', '12h20 — operador assumiu o manual'],
      // Os tipos do serviço não têm acento; a tela os escreve como se fala.
      ['12:25:00', 'edição', 'item "Extra" tirado da grade'],
      ['12:26:00', 'conferência', 'conferência: sem problemas'],
    ]);
  });

  it('o seletor lista as datas da mais nova para a mais velha, com o dia da semana', async () => {
    abrir();
    const lista = await seletor();
    expect(within(lista).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Quinta 10/12/2026',
      'Sábado 05/12/2026',
    ]);
    expect(lista).toHaveValue(QUINTA);
  });

  it('escolher outra data lê o registro dela e leva o CSV para ela', async () => {
    const { falsa, user } = abrir();
    await screen.findByText('Missa');
    await user.selectOptions(await seletor(), SABADO);
    expect(await screen.findByText('Novela')).toBeInTheDocument();
    expect(screen.queryByText('Missa')).toBeNull();
    expect(screen.getByRole('link', { name: 'Baixar CSV' })).toHaveAttribute('href', '/api/registro/2026-12-05/csv');
    expect(await seletor()).toHaveValue(SABADO);
    expect(falsa.chamadas.filter((c) => c.url.startsWith('/registro/')).map((c) => c.url)).toEqual([
      `/registro/${QUINTA}`,
      `/registro/${SABADO}`,
    ]);
  });

  it('abre na data do endereço (?data=), sem ler a mais nova', async () => {
    const { falsa } = abrir({}, `/registro?data=${SABADO}`);
    expect(await screen.findByText('Novela')).toBeInTheDocument();
    expect(await seletor()).toHaveValue(SABADO);
    expect(screen.getByRole('link', { name: 'Baixar CSV' })).toHaveAttribute('href', '/api/registro/2026-12-05/csv');
    expect(falsa.chamadas.map((c) => c.url)).not.toContain(`/registro/${QUINTA}`);
  });

  it('a data do endereço que não tem registro cai na mais nova', async () => {
    abrir({}, '/registro?data=2026-11-01');
    expect(await screen.findByText('Missa')).toBeInTheDocument();
    expect(await seletor()).toHaveValue(QUINTA);
  });

  it('sem datas: "Nenhuma grade armada ainda", sem seletor nem CSV', async () => {
    abrir({ 'GET /registro': () => [] });
    expect(await screen.findByText('Nenhuma grade armada ainda')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Baixar CSV' })).toBeNull();
  });

  it('o dia que ainda não terminou nada: cada tabela diz que está vazia', async () => {
    abrir({ [`GET /registro/${QUINTA}`]: () => ({ data: QUINTA, itens: [], gcs: [], eventos: [] }) });
    expect(await screen.findByText('Nenhum item terminou ainda.')).toBeInTheDocument();
    expect(screen.getByText('Nenhum GC terminou ainda.')).toBeInTheDocument();
    expect(screen.getByText('Nenhum evento registrado.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'Baixar CSV' })).toBeInTheDocument();
  });

  it('não deu para ler as datas: o motivo que a API deu, sem seletor', async () => {
    abrir({
      'GET /registro': () => {
        throw falhaDaApi(500, ['erro interno do serviço']);
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Não deu para ler as datas do registro: erro interno do serviço');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('serviço fora: "o serviço do playout não respondeu"', async () => {
    abrir({
      'GET /registro': () => {
        throw falhaDeRede();
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('o serviço do playout não respondeu');
  });

  it('a data que a API diz não ter grade armada (404): a mensagem dela, e o seletor continua', async () => {
    abrir({
      [`GET /registro/${QUINTA}`]: () => {
        throw falhaDaApi(404, ['a grade de 10/12 não foi armada']);
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não deu para ler o registro de 10/12/2026: a grade de 10/12 não foi armada',
    );
    expect(await seletor()).toHaveValue(QUINTA);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('enquanto lê: "Lendo as datas…" e depois "Lendo o registro de 10/12/2026…"', async () => {
    let liberar!: (registro: RegistroDoDia) => void;
    const presa = new Promise<RegistroDoDia>((resolver) => {
      liberar = resolver;
    });
    abrir({ [`GET /registro/${QUINTA}`]: () => presa });
    expect(screen.getByText('Lendo as datas…')).toBeInTheDocument();
    expect(await screen.findByText('Lendo o registro de 10/12/2026…')).toBeInTheDocument();
    liberar(DA_QUINTA);
    await waitFor(() => expect(screen.queryByText(/^Lendo/)).toBeNull());
    expect(await screen.findByText('Missa')).toBeInTheDocument();
  });

  it('a rota /registro?data= (o link da tela No ar) abre esta tela, com a aba Registro marcada', async () => {
    instalarApiFalsa({
      'GET /registro': () => [QUINTA, SABADO],
      [`GET /registro/${SABADO}`]: () => DO_SABADO,
      'GET /gcs': () => GCS,
    });
    renderizar(<RotasDoApp />, { rota: `/registro?data=${SABADO}` });
    expect(await screen.findByText('Novela')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Registro' })).toHaveAttribute('aria-current', 'page');
  });
});
