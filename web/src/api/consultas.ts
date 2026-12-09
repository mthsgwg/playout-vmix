import { useQuery } from '@tanstack/react-query';
import { ler } from './cliente';
import type { EstadoDosServicos, GcPadrao, InputDoVmix, ModeloDoDia, ResumoDaGrade, SituacaoNoAr } from './tipos';

/**
 * Consultas que mais de uma tela usa; as de uma tela só ficam com ela. As chaves ficam aqui para quem muda algo
 * (`invalidateQueries`) apontar para a mesma consulta que quem lê.
 */
export const chaves = {
  noAr: ['no-ar'] as const,
  servicos: ['servicos'] as const,
  gcs: ['gcs'] as const,
  modelos: ['modelos'] as const,
  /** Todas as listas de grades, de qualquer intervalo: para invalidar depois de gerar, armar, apagar. */
  grades: ['grades'] as const,
  gradesEntre: (de: string, ate: string) => ['grades', de, ate] as const,
  inputsDoVmix: ['vmix', 'inputs'] as const,
};

/** O que uma tela pode pedir a mais de uma consulta compartilhada: perguntar de novo a cada tanto (ms). */
interface Repetir {
  refetchInterval?: number;
}

/**
 * O que está no ar agora. A tela pergunta a cada 500 ms; o serviço responde da memória, então um pedido que passa de
 * 3 s já é serviço com problema: o prazo curto faz a tela avisar logo, em vez de mostrar o estado velho como o de agora.
 */
export const useNoAr = () =>
  useQuery({
    queryKey: chaves.noAr,
    queryFn: () => ler<SituacaoNoAr>('/no-ar', undefined, { timeoutMs: 3_000 }),
    refetchInterval: 500,
  });

/** O vMix, o NTV-GC e o Telegram respondem? Pergunta de novo a cada 5 s. */
export const useServicos = () =>
  useQuery({
    queryKey: chaves.servicos,
    queryFn: () => ler<EstadoDosServicos>('/servicos'),
    refetchInterval: 5_000,
  });

/** Os GCs padrão do NTV-GC: a lista quase não muda, vale 5 min. */
export const useGcs = () =>
  useQuery({
    queryKey: chaves.gcs,
    queryFn: () => ler<GcPadrao[]>('/gcs'),
    staleTime: 5 * 60_000,
  });

/** Os sete modelos de dia da semana (0 = domingo ... 6 = sábado). */
export const useModelos = (opcoes: Repetir = {}) =>
  useQuery({
    queryKey: chaves.modelos,
    queryFn: () => ler<ModeloDoDia[]>('/modelos'),
    ...opcoes,
  });

/** As grades de `de` a `ate`, as duas inclusive (a API aceita até 31 dias depois de `de`). */
export const useGradesEntre = (de: string, ate: string, opcoes: Repetir = {}) =>
  useQuery({
    queryKey: chaves.gradesEntre(de, ate),
    queryFn: () => ler<ResumoDaGrade[]>('/grades', { de, ate }),
    ...opcoes,
  });

/** Os inputs do vMix (sem os do playout), para escolher o de uma live. Com o vMix fora a API responde 422. */
export const useInputsDoVmix = () =>
  useQuery({
    queryKey: chaves.inputsDoVmix,
    queryFn: () => ler<InputDoVmix[]>('/vmix/inputs'),
  });
