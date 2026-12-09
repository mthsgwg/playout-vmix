import { skipToken, useQuery } from '@tanstack/react-query';
import { ler, statusDoErro } from './cliente';
import type {
  ConteudoDePasta,
  EstadoDosServicos,
  GcPadrao,
  GradeDaTela,
  InputDoVmix,
  ModeloDoDia,
  Origem,
  PlanoPrevisto,
  PreviaDeOrigem,
  ResumoDaGrade,
  SituacaoNoAr,
} from './tipos';

/**
 * Consultas que mais de uma tela usa; as de uma tela só ficam com ela. As chaves ficam aqui para quem muda algo
 * (`invalidateQueries`) apontar para a mesma consulta que quem lê.
 */
export const chaves = {
  noAr: ['no-ar'] as const,
  servicos: ['servicos'] as const,
  gcs: ['gcs'] as const,
  modelos: ['modelos'] as const,
  /** O modelo de um dia: fica sob `modelos`, e invalidar os modelos o inclui. */
  modelo: (dia: number) => ['modelos', dia] as const,
  /** O plano de uma versão do modelo do dia (cada versão salva tem o seu). */
  planoDoModelo: (dia: number, versao: number | null) => ['modelos', dia, 'plano', versao] as const,
  /** Todas as listas de grades, de qualquer intervalo: para invalidar depois de gerar, armar, apagar. */
  grades: ['grades'] as const,
  gradesEntre: (de: string, ate: string) => ['grades', de, ate] as const,
  /** A grade de uma data, com a prévia e as exceções. Fora de `grades`: invalidar as listas não a lê de novo. */
  grade: (data: string) => ['grade', data] as const,
  /** O plano de uma versão da grade da data (cada versão salva tem o seu). */
  planoDaGrade: (data: string, versao: number | null) => ['grade', data, 'plano', versao] as const,
  inputsDoVmix: ['vmix', 'inputs'] as const,
  /** O que a pasta tem; `null`, as pastas liberadas. */
  pasta: (pasta: string | null) => ['arquivos', 'pasta', pasta] as const,
  previaDeOrigem: (origem: Origem, data: string) => ['arquivos', 'origem', origem.tipo, origem.caminho, data] as const,
};

/** Listar uma pasta grande na rede demora mais que os 10 s de sempre. */
const PRAZO_DA_PASTA_MS = 30_000;

/**
 * Ler a duração de um vídeo espera o ffprobe, que o serviço roda um por vez (até 15 s cada): o pedido pode esperar a vez
 * de outros.
 */
const PRAZO_DO_FFPROBE_MS = 60_000;

/**
 * O plano previsto roda o ffprobe de cada vídeo que ainda não está no cache de durações, um por vez (até 15 s cada): na
 * primeira vez, uma grade com muitos vídeos novos passa fácil dos 10 s de sempre.
 */
const PRAZO_DO_PLANO_MS = 120_000;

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

/** O modelo de um dia da semana (0 = domingo ... 6 = sábado), com a `versao` que o PUT leva de volta. */
export const useModelo = (dia: number) =>
  useQuery({
    queryKey: chaves.modelo(dia),
    queryFn: () => ler<ModeloDoDia>(`/modelos/${dia}`),
  });

/**
 * O plano do modelo do dia na próxima data dele: horários, contingências, conflitos e problemas com os vídeos que estão
 * hoje nas pastas. Um por `versao`: salvar o modelo muda a versão, e o plano é pedido de novo. Sem versão (o dia sem
 * modelo), não pergunta: a API responderia 404.
 */
export const usePlanoDoModelo = (dia: number, versao: number | null) =>
  useQuery({
    queryKey: chaves.planoDoModelo(dia, versao),
    queryFn:
      versao === null
        ? skipToken
        : () => ler<PlanoPrevisto>(`/modelos/${dia}/plano`, undefined, { timeoutMs: PRAZO_DO_PLANO_MS }),
  });

/** As grades de `de` a `ate`, as duas inclusive (a API aceita até 31 dias depois de `de`). */
export const useGradesEntre = (de: string, ate: string, opcoes: Repetir = {}) =>
  useQuery({
    queryKey: chaves.gradesEntre(de, ate),
    queryFn: () => ler<ResumoDaGrade[]>('/grades', { de, ate }),
    ...opcoes,
  });

/**
 * A grade da data (`GET /api/grades/:data`): a grade com a `versao` que o PUT leva de volta, a prévia de cada item (na
 * armada, com o episódio mais novo de cada pasta) e as exceções. Sem grade a API responde 404: aqui é `null`, um estado
 * da data, e não um erro (nem se repete o pedido). A prévia lista a pasta de cada item: prazo de pasta.
 */
export const useGrade = (data: string) =>
  useQuery({
    queryKey: chaves.grade(data),
    queryFn: async (): Promise<GradeDaTela | null> => {
      try {
        return await ler<GradeDaTela>(`/grades/${data}`, undefined, { timeoutMs: PRAZO_DA_PASTA_MS });
      } catch (erro) {
        if (statusDoErro(erro) === 404) return null;
        throw erro;
      }
    },
  });

/**
 * O plano da grade da data: horários, contingências, conflitos e problemas (a armada, pelo congelado; as outras, pelos
 * vídeos que estão hoje nas pastas). Um por `versao`: cada mudança salva muda a versão, e o plano é pedido de novo. Sem
 * versão (a data sem grade), não pergunta: a API responderia 404.
 */
export const usePlanoDaGrade = (data: string, versao: number | null) =>
  useQuery({
    queryKey: chaves.planoDaGrade(data, versao),
    queryFn:
      versao === null
        ? skipToken
        : () => ler<PlanoPrevisto>(`/grades/${data}/plano`, undefined, { timeoutMs: PRAZO_DO_PLANO_MS }),
  });

/** Os inputs do vMix (sem os do playout), para escolher o de uma live. Com o vMix fora a API responde 422. */
export const useInputsDoVmix = () =>
  useQuery({
    queryKey: chaves.inputsDoVmix,
    queryFn: () => ler<InputDoVmix[]>('/vmix/inputs'),
  });

/**
 * O que a pasta tem (subpastas e vídeos, o mais novo primeiro); `null`, as pastas liberadas (`midia.pastas`). Sem repetir
 * o pedido que falhou: 403 e 404 não mudam repetindo, e quem escolhe vê a falha na hora.
 */
export const useConteudoDePasta = (pasta: string | null) =>
  useQuery({
    queryKey: chaves.pasta(pasta),
    queryFn: () => ler<ConteudoDePasta>('/arquivos', pasta === null ? undefined : { pasta }, { timeoutMs: PRAZO_DA_PASTA_MS }),
    retry: false,
  });

/** O que a origem tocaria na `data`: o arquivo, a duração, se é antigo, ou o erro. Sem origem (ou sem caminho), nada. */
export const usePreviaDeOrigem = (origem: Origem | null, data: string) => {
  const caminho = origem?.caminho.trim() ?? '';
  const pedida: Origem | null = origem === null || caminho === '' ? null : { tipo: origem.tipo, caminho };
  return useQuery({
    queryKey: chaves.previaDeOrigem(pedida ?? { tipo: 'pasta', caminho: '' }, data),
    queryFn:
      pedida === null
        ? skipToken
        : () =>
            ler<PreviaDeOrigem>(
              '/arquivos/origem',
              { tipo: pedida.tipo, caminho: pedida.caminho, data },
              { timeoutMs: PRAZO_DO_FFPROBE_MS },
            ),
  });
};

/**
 * A duração de um vídeo das pastas liberadas (o serviço roda o ffprobe e guarda). Não é consulta: o Escolher… pede uma
 * por vez, na ordem da lista, e para quando a pasta muda.
 */
export const lerDuracaoDoVideo = (caminho: string): Promise<{ duracaoMs: number }> =>
  ler<{ duracaoMs: number }>('/arquivos/duracao', { caminho }, { timeoutMs: PRAZO_DO_FFPROBE_MS });
