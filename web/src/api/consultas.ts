import { useQuery } from '@tanstack/react-query';
import { ler } from './cliente';
import type { EstadoDosServicos, GcPadrao, InputDoVmix, ModeloDoDia, ResumoDaGrade } from './tipos';

/**
 * Consultas que mais de uma tela usa; as de uma tela só ficam com ela. As chaves ficam aqui para quem muda algo
 * (`invalidateQueries`) apontar para a mesma consulta que quem lê.
 */
export const chaves = {
  servicos: ['servicos'] as const,
  gcs: ['gcs'] as const,
  modelos: ['modelos'] as const,
  /** Todas as listas de grades, de qualquer intervalo: para invalidar depois de gerar, armar, apagar. */
  grades: ['grades'] as const,
  gradesEntre: (de: string, ate: string) => ['grades', de, ate] as const,
  inputsDoVmix: ['vmix', 'inputs'] as const,
};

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
export const useModelos = () =>
  useQuery({
    queryKey: chaves.modelos,
    queryFn: () => ler<ModeloDoDia[]>('/modelos'),
  });

/** As grades de `de` a `ate`, as duas inclusive (a API aceita até 31 dias depois de `de`). */
export const useGradesEntre = (de: string, ate: string) =>
  useQuery({
    queryKey: chaves.gradesEntre(de, ate),
    queryFn: () => ler<ResumoDaGrade[]>('/grades', { de, ate }),
  });

/** Os inputs do vMix (sem os do playout), para escolher o de uma live. Com o vMix fora a API responde 422. */
export const useInputsDoVmix = () =>
  useQuery({
    queryKey: chaves.inputsDoVmix,
    queryFn: () => ler<InputDoVmix[]>('/vmix/inputs'),
  });
