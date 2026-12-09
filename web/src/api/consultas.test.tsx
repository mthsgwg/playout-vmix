import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { falhaDaApi, instalarApiFalsa } from '@/testes/api-falsa';
import { chaves, useGcs, useGradesEntre, useInputsDoVmix, useModelos, useNoAr, useServicos } from './consultas';

function comQuery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

describe('consultas compartilhadas', () => {
  it('cada gancho lê a sua rota', async () => {
    const falsa = instalarApiFalsa({
      'GET /servicos': () => ({ vmix: { ok: true, motivo: null }, ntvGc: { ok: true, motivo: null }, telegram: null }),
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
});
