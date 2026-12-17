import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { falhaDaApi, falhaDeRede, instalarApiFalsa } from '@/testes/api-falsa';
import {
  chaves,
  useGcs,
  useGrade,
  useGradesEntre,
  useConfiguracao,
  useDatasDoRegistro,
  useInputsDoVmix,
  useInputsFixos,
  useModelo,
  useModelos,
  useNoAr,
  usePlanoDaGrade,
  usePlanoDoModelo,
  useRegistro,
  useServicos,
} from './consultas';

function comQuery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

describe('consultas compartilhadas', () => {
  it('cada gancho lê a sua rota', async () => {
    const falsa = instalarApiFalsa({
      'GET /servicos': () => ({
        vmix: { ok: true, motivo: null },
        ntvGc: { ok: true, motivo: null },
        avisos: { ok: null, texto: 'desligada', motivo: null },
      }),
      'GET /gcs': () => [{ id: 'gc-a', nome: 'GC A', ativo: true }],
      'GET /modelos': () => [{ diaSemana: 0, itens: [], gravacoes: [], versao: null }],
      'GET /grades': ({ params }) => [{ data: params.de, armada: false, itens: 0, primeiro: null }],
      'GET /vmix/inputs': () => [{ numero: 1, key: 'k1', titulo: 'Rede Minas', tipo: 'Capture' }],
    });
    const { wrapper } = comQuery();

    const servicos = renderHook(() => useServicos(), { wrapper });
    const gcs = renderHook(() => useGcs(), { wrapper });
    const modelos = renderHook(() => useModelos(), { wrapper });
    const grades = renderHook(() => useGradesEntre('2026-12-07', '2026-12-13'), { wrapper });
    const inputs = renderHook(() => useInputsDoVmix(), { wrapper });

    await waitFor(() => expect(servicos.result.current.data?.vmix.ok).toBe(true));
    expect(servicos.result.current.data?.avisos.texto).toBe('desligada');
    await waitFor(() => expect(gcs.result.current.data?.[0].id).toBe('gc-a'));
    await waitFor(() => expect(modelos.result.current.data).toHaveLength(1));
    await waitFor(() => expect(grades.result.current.data?.[0].data).toBe('2026-12-07'));
    await waitFor(() => expect(inputs.result.current.data?.[0].titulo).toBe('Rede Minas'));
    expect(falsa.chamadas.find((c) => c.url === '/grades')?.params).toEqual({ de: '2026-12-07', ate: '2026-12-13' });
  });

  it('as chaves das listas de grades começam todas por "grades"', () => {
    expect(chaves.gradesEntre('2026-12-07', '2026-12-13').slice(0, 1)).toEqual(chaves.grades);
  });

  it('erro da API chega ao gancho', async () => {
    instalarApiFalsa({
      'GET /vmix/inputs': () => {
        throw falhaDaApi(422, ['vMix não respondeu (tempo esgotado)']);
      },
    });
    const { wrapper } = comQuery();
    const inputs = renderHook(() => useInputsDoVmix(), { wrapper });
    await waitFor(() => expect(inputs.result.current.isError).toBe(true));
  });

  it('serviços são perguntados de novo a cada 5 s; os GCs valem 5 min', () => {
    instalarApiFalsa({ 'GET /servicos': () => ({}), 'GET /gcs': () => [] });
    const { client, wrapper } = comQuery();
    renderHook(() => useServicos(), { wrapper });
    renderHook(() => useGcs(), { wrapper });
    const consultas = client.getQueryCache().getAll();
    const servicos = consultas.find((c) => c.queryKey[0] === 'servicos')!;
    const gcs = consultas.find((c) => c.queryKey[0] === 'gcs')!;
    expect(servicos.observers[0].options.refetchInterval).toBe(5_000);
    expect(gcs.observers[0].options.staleTime).toBe(300_000);
  });

  it('No ar é perguntado a cada 500 ms, com prazo curto (só memória no serviço)', async () => {
    const falsa = instalarApiFalsa({ 'GET /no-ar': () => ({ fase: 'semGrade' }) });
    const { client, wrapper } = comQuery();
    const noAr = renderHook(() => useNoAr(), { wrapper });
    await waitFor(() => expect(noAr.result.current.data?.fase).toBe('semGrade'));
    const consulta = client.getQueryCache().find({ queryKey: chaves.noAr })!;
    expect(consulta.observers[0].options.refetchInterval).toBe(500);
    expect(falsa.chamadas[0]).toMatchObject({ metodo: 'GET', url: '/no-ar', timeout: 3_000 });
  });

  it('No ar não repete o pedido que falhou (a nova tentativa é a próxima pergunta): o erro chega depois de uma falha', async () => {
    let pedidos = 0;
    instalarApiFalsa({
      'GET /no-ar': () => {
        pedidos++;
        throw falhaDeRede();
      },
    });
    // Como o cliente do app (`main.tsx`), que repete uma vez a consulta que falhou, esperando 1 s.
    const client = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const noAr = renderHook(() => useNoAr(), { wrapper });
    await waitFor(() => expect(noAr.result.current.isError).toBe(true), { timeout: 400 });
    expect(noAr.result.current.failureCount).toBe(1);
    expect(pedidos).toBe(1);
    noAr.unmount();
    client.clear();
  });

  it('modelos e grades aceitam repetir a pergunta a cada tanto', () => {
    instalarApiFalsa({ 'GET /modelos': () => [], 'GET /grades': () => [] });
    const { client, wrapper } = comQuery();
    renderHook(() => useModelos({ refetchInterval: 30_000 }), { wrapper });
    renderHook(() => useGradesEntre('2026-12-09', '2026-12-23', { refetchInterval: 30_000 }), { wrapper });
    const modelos = client.getQueryCache().find({ queryKey: chaves.modelos })!;
    const grades = client.getQueryCache().find({ queryKey: chaves.gradesEntre('2026-12-09', '2026-12-23') })!;
    expect(modelos.observers[0].options.refetchInterval).toBe(30_000);
    expect(grades.observers[0].options.refetchInterval).toBe(30_000);
  });
  it('o modelo de um dia e o plano dele; as chaves ficam sob "modelos", para quem invalida os modelos', async () => {
    const plano = { data: '2026-12-12', itens: [], contingencias: [], conflitos: [], problemas: [] };
    const falsa = instalarApiFalsa({
      'GET /modelos/6': () => ({ diaSemana: 6, itens: [], gravacoes: [], versao: 77 }),
      'GET /modelos/6/plano': () => plano,
    });
    const { wrapper } = comQuery();
    const modelo = renderHook(() => useModelo(6), { wrapper });
    const doModelo = renderHook(() => usePlanoDoModelo(6, 77), { wrapper });
    await waitFor(() => expect(modelo.result.current.data?.versao).toBe(77));
    await waitFor(() => expect(doModelo.result.current.data).toEqual(plano));
    // O plano roda o ffprobe dos vídeos que ainda não estão no cache, um por vez: prazo maior que os 10 s de sempre.
    expect(falsa.chamadas.find((c) => c.url === '/modelos/6/plano')?.timeout).toBeGreaterThanOrEqual(60_000);
    expect(chaves.modelo(6).slice(0, 1)).toEqual(chaves.modelos);
    expect(chaves.planoDoModelo(6, 77).slice(0, 2)).toEqual(chaves.modelo(6));
  });

  it('o plano é por versão do modelo; sem versão (o dia sem modelo) não pergunta: a API responderia 404', async () => {
    const falsa = instalarApiFalsa({ 'GET /modelos/2/plano': () => ({}) });
    const { wrapper } = comQuery();
    const plano = renderHook(() => usePlanoDoModelo(2, null), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    expect(plano.result.current.fetchStatus).toBe('idle');
    expect(falsa.chamadas).toEqual([]);
    expect(chaves.planoDoModelo(2, 5)).not.toEqual(chaves.planoDoModelo(2, 6));
  });
  it('a grade de uma data com a prévia e as exceções; sem grade (404) é null, e não erro', async () => {
    const tela = {
      grade: { data: '2026-12-12', armada: false, armadaEm: null, itens: [], gravacoes: [], versao: 77 },
      previa: [],
      excecoes: { itens: {}, tirados: [] },
    };
    instalarApiFalsa({
      'GET /grades/2026-12-12': () => tela,
      'GET /grades/2026-12-19': () => {
        throw falhaDaApi(404, ['não há grade de sábado 19/12']);
      },
      'GET /grades/2026-12-26': () => {
        throw falhaDaApi(500, ['o banco não respondeu']);
      },
    });
    const { wrapper } = comQuery();
    const com = renderHook(() => useGrade('2026-12-12'), { wrapper });
    const sem = renderHook(() => useGrade('2026-12-19'), { wrapper });
    const falhou = renderHook(() => useGrade('2026-12-26'), { wrapper });
    await waitFor(() => expect(com.result.current.data).toEqual(tela));
    await waitFor(() => expect(sem.result.current.isSuccess).toBe(true));
    expect(sem.result.current.data).toBeNull();
    await waitFor(() => expect(falhou.result.current.isError).toBe(true));
  });

  it('o plano da grade é por versão, com prazo longo; sem versão (a data sem grade) não pergunta', async () => {
    const plano = { data: '2026-12-12', itens: [], contingencias: [], conflitos: [], problemas: [] };
    const falsa = instalarApiFalsa({ 'GET /grades/2026-12-12/plano': () => plano });
    const { wrapper } = comQuery();
    const daGrade = renderHook(() => usePlanoDaGrade('2026-12-12', 77), { wrapper });
    const semGrade = renderHook(() => usePlanoDaGrade('2026-12-19', null), { wrapper });
    await waitFor(() => expect(daGrade.result.current.data).toEqual(plano));
    expect(falsa.chamadas.find((c) => c.url === '/grades/2026-12-12/plano')?.timeout).toBeGreaterThanOrEqual(60_000);
    expect(semGrade.result.current.fetchStatus).toBe('idle');
    expect(falsa.chamadas.map((c) => c.url)).toEqual(['/grades/2026-12-12/plano']);
    expect(chaves.planoDaGrade('2026-12-12', 77)).not.toEqual(chaves.planoDaGrade('2026-12-12', 78));
    // O plano fica sob a grade da data; nenhum dos dois é uma lista de grades.
    expect(chaves.planoDaGrade('2026-12-12', 77).slice(0, 2)).toEqual(chaves.grade('2026-12-12'));
    expect(chaves.grade('2026-12-12')[0]).not.toEqual(chaves.grades[0]);
  });

  it('o registro: as datas, o registro de uma data (as duas sob "registro") e o que o serviço devolve', async () => {
    const registro = { data: '2026-12-10', itens: [], gcs: [], eventos: [] };
    const falsa = instalarApiFalsa({
      'GET /registro': () => ['2026-12-10', '2026-12-05'],
      'GET /registro/2026-12-10': () => registro,
    });
    const { client, wrapper } = comQuery();
    const datas = renderHook(() => useDatasDoRegistro(), { wrapper });
    const doDia = renderHook(() => useRegistro('2026-12-10'), { wrapper });
    await waitFor(() => expect(datas.result.current.data).toEqual(['2026-12-10', '2026-12-05']));
    await waitFor(() => expect(doDia.result.current.data).toEqual(registro));
    expect(falsa.chamadas.map((c) => c.url).sort()).toEqual(['/registro', '/registro/2026-12-10']);
    // O registro do dia em andamento muda a cada item que termina: a tela o lê de novo; a lista de datas, de vez em quando.
    expect(client.getQueryCache().find({ queryKey: chaves.registroDaData('2026-12-10') })!.observers[0].options.refetchInterval).toBe(10_000);
    expect(client.getQueryCache().find({ queryKey: chaves.registro, exact: true })!.observers[0].options.refetchInterval).toBe(60_000);
    expect(chaves.registroDaData('2026-12-10').slice(0, 1)).toEqual(chaves.registro);
    expect(chaves.registroDaData('2026-12-10')).not.toEqual(chaves.registroDaData('2026-12-05'));
  });

  it('os inputs fixos (lidos a cada 5 s; com o vMix fora, é erro) e a configuração (lida uma vez)', async () => {
    const fixos = [{ papel: 'redeMinas', ref: '2', numero: 2, titulo: 'Rede Minas', problema: null }];
    instalarApiFalsa({
      'GET /vmix/fixos': () => fixos,
      'GET /configuracao': () => ({ servico: { porta: 3200, banco: 'dados/playout.sqlite' } }),
    });
    const { client, wrapper } = comQuery();
    const doVmix = renderHook(() => useInputsFixos(), { wrapper });
    const config = renderHook(() => useConfiguracao(), { wrapper });
    await waitFor(() => expect(doVmix.result.current.data).toEqual(fixos));
    await waitFor(() => expect(config.result.current.data?.servico.porta).toBe(3200));
    expect(client.getQueryCache().find({ queryKey: chaves.inputsFixos })!.observers[0].options.refetchInterval).toBe(5_000);
    // A configuração só muda com o serviço reiniciado: uma leitura por abertura da tela, sem repetir o pedido à toa.
    expect(client.getQueryCache().find({ queryKey: chaves.configuracao })!.observers[0].options.refetchInterval).toBeFalsy();
  });

  it('vMix fora: os inputs fixos chegam como erro 422 ao gancho', async () => {
    instalarApiFalsa({
      'GET /vmix/fixos': () => {
        throw falhaDaApi(422, ['vMix não respondeu (tempo esgotado)']);
      },
    });
    const { wrapper } = comQuery();
    const fixos = renderHook(() => useInputsFixos(), { wrapper });
    await waitFor(() => expect(fixos.result.current.isError).toBe(true));
  });
});
