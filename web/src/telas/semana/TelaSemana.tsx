import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { enviar, mensagensDoErro, statusDoErro } from '@/api/cliente';
import {
  chaves,
  continuarGrade,
  PRAZO_LONGO_MS,
  useGcs,
  useGrade,
  useGradesEntre,
  useModelos,
  usePlanoDaGrade,
} from '@/api/consultas';
import type {
  GradeDaTela,
  GradeSalva,
  GravacaoModelo,
  ItemDia,
  ItemModelo,
  PlanoPrevisto,
  ResultadoConferencia,
} from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { Confirmar } from '@/componentes/ui/confirmar';
import { DIAS, dataBr, dataCurta, dataDe, diaDaSemana, instante, somarDias } from '@/lib/tempo';
import { nomeDoCaminho } from '@/lib/texto';
import { DialogoItem } from '@/telas/itens/DialogoItem';
import { descer, incluir, subir, tirar, trocar } from '@/telas/itens/editar-lista';
import { inicioPadraoDoNovo } from '@/telas/itens/formulario';
import { GravacoesSoltas } from '@/telas/itens/GravacoesSoltas';
import { ListaDeItens } from '@/telas/itens/ListaDeItens';
import { CabecalhoDaData } from './CabecalhoDaData';
import { CaixaDoArmar, type AvisoDoArmar } from './CaixaDoArmar';
import { guardarConferencia, lerConferencia, type ConferenciaGuardada } from './conferencias';
import { BotaoDeContinuar, ContinuarGrade, fechando, naoTerminou } from './ContinuarGrade';
import { DIAS_A_FRENTE, proximasDatas } from './datas';
import { ListaDeDatas } from './ListaDeDatas';
import { ResultadoDaConferencia } from './ResultadoDaConferencia';

/** Outra pessoa pode gerar ou armar uma grade: as datas se atualizam a cada 30 s. */
const REPETIR = { refetchInterval: 30_000 };

/** De quanto em quanto a tela olha o relógio: o Desarmar e os itens que já foram ao ar mudam com ele. */
const TIQUE_MS = 10_000;

/** O runtime pega a grade (o preparo) 10 min antes do primeiro item; dali em diante a API não a desarma. */
const PREPARO_MS = 10 * 60_000;

/**
 * Enquanto a grade de hoje terminou mas ainda fecha, a tela pergunta de novo a cada 10 s: o Continuar a grade liga
 * quando ela fechar.
 */
const FECHANDO_MS = 10_000;

/**
 * Enquanto a grade armada de hoje ainda não terminou, a tela pergunta de novo a cada 30 s: o Continuar a grade aparece
 * quando ela terminar, mesmo com a tela aberta desde antes.
 */
const NAO_TERMINOU_MS = 30_000;

/** De quanto em quanto a tela relê a grade da data, pelo que a API disse da continuação; `false`: não relê. */
function repetirAGrade(lida: GradeDaTela | null | undefined): number | false {
  if (!lida) return false;
  if (fechando(lida.continuacao) !== null) return FECHANDO_MS;
  return naoTerminou(lida.continuacao) ? NAO_TERMINOU_MS : false;
}

/** Depois de um 404 ou 409, a grade da data não é mais a que a tela tem: relê. */
const RELER = new Set([404, 409]);

/** A conferência guardada da data, no cache do TanStack: quem conferir avisa a tela, mesmo que ela tenha mudado de data. */
const chaveDaConferencia = (data: string) => ['conferencia', data] as const;

/** O que o `PUT /api/grades/:data` leva: a grade inteira e a versão que a tela leu (o continuar, só o que é novo). */
interface Salvar {
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  versao: number;
}

/** O que o diálogo está editando: o item (pelo id, que não muda se a lista mudar) ou um item novo (`null`). */
type Editando = { item: ItemModelo | null };

/** `Date.now()`, olhado de novo a cada `TIQUE_MS`. */
function useAgora(): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const tique = setInterval(() => setAgora(Date.now()), TIQUE_MS);
    return () => clearInterval(tique);
  }, []);
  return agora;
}

/** Os itens como o PUT os leva: sem o `congelado` (a API guarda o do item que não mudou de origem e congela os outros). */
const semCongelado = (itens: readonly ItemModelo[]): ItemModelo[] =>
  itens.map((item) => {
    const { congelado: _congelado, ...resto } = item as ItemDia;
    return resto as ItemModelo;
  });

/**
 * Os ids dos itens que já começaram (início ≤ `agora`): pelo início do plano; sem ele, pelo horário fixo, e o "em
 * seguida" conta como começado se o item de antes começou (o lado seguro: não mexer no que talvez já esteja no ar).
 */
function jaComecaram(
  itens: readonly ItemModelo[],
  plano: PlanoPrevisto | undefined,
  data: string,
  agora: number,
): Set<string> {
  const inicios = new Map(plano?.itens.map((p) => [p.itemId, p.inicio]));
  const comecados = new Set<string>();
  let anteriorComecou = false;
  for (const item of itens) {
    const inicio = inicios.get(item.id) ?? (item.inicio.tipo === 'fixo' ? instante(data, item.inicio.horario) : undefined);
    const comecou: boolean = inicio === undefined ? anteriorComecou : inicio <= agora;
    if (comecou) comecados.add(item.id);
    anteriorComecou = comecou;
  }
  return comecados;
}

/**
 * "Missa: trocado para ep3.mp4": o vídeo que o reescolher congelou (o do gravado, ou a reserva da live; a Rede Minas não
 * tem arquivo).
 */
function textoDaTroca(item: ItemModelo, salva: GradeSalva): string {
  const congelado = salva.itens.find((x) => x.id === item.id)?.congelado ?? null;
  const arquivo =
    congelado?.tipo === 'gravado' ? congelado.arquivo : congelado?.tipo === 'live' ? congelado.reserva : null;
  return arquivo === null ? `${item.nome}: episódio escolhido de novo` : `${item.nome}: trocado para ${nomeDoCaminho(arquivo.caminho)}`;
}

/**
 * A data escolhida: o cabeçalho com o estado e as ações, a última conferência, a lista dos itens e as gravações soltas.
 * Uma por data (`key`): nada do que está a meio caminho (o diálogo, uma gravação sem horário, a caixa do Armar) passa
 * para outra data. Cada mudança manda a grade inteira na hora (`PUT /grades/:data` com a versão lida); a grade na tela
 * é sempre a do servidor.
 */
function DataEscolhida({ data, agora }: { data: string; agora: number }) {
  const queryClient = useQueryClient();
  const consulta = useGrade(data, repetirAGrade);
  const tela = consulta.data;
  const grade = tela?.grade ?? null;
  const plano = usePlanoDaGrade(data, grade?.versao ?? null);
  const gcs = useGcs();
  const conferencia = useQuery({
    queryKey: chaveDaConferencia(data),
    queryFn: () => lerConferencia(data),
    staleTime: Infinity,
  });
  const [aviso, setAviso] = useState<AvisoDoArmar | null>(null);
  const [editando, setEditando] = useState<Editando | null>(null);
  const [perguntando, setPerguntando] = useState<'desarmar' | 'regerar' | null>(null);
  // O painel de continuar a grade, aberto.
  const [continuando, setContinuando] = useState(false);
  const nomeDoDia = DIAS[diaDaSemana(data)].toLowerCase();

  /** A grade da data (com a prévia e as exceções) e as listas de grades (o estado de cada data), de novo. */
  const reler = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: chaves.grade(data), exact: true }),
      queryClient.invalidateQueries({ queryKey: chaves.grades }),
    ]);
  /** Até a grade nova chegar, a ação continua "a caminho" e a tela fica ocupada: nada sai com a versão velha. */
  const relerSePrecisa = async (erro: unknown): Promise<void> => {
    const status = statusDoErro(erro);
    if (status !== null && RELER.has(status)) await reler();
  };
  const avisarErro = async (erro: unknown): Promise<void> => {
    toast.error(mensagensDoErro(erro).join('; '));
    await relerSePrecisa(erro);
  };
  const limparAviso = () => setAviso(null);

  const gerar = useMutation({
    mutationFn: (substituir: boolean) =>
      enviar<GradeSalva>('post', `/grades/${data}/gerar`, substituir ? { substituir: true } : {}),
    onMutate: limparAviso,
    onSuccess: async () => {
      await reler();
      toast.success(`Grade de ${dataCurta(data)} gerada do modelo`);
    },
    onError: avisarErro,
  });

  const armar = useMutation({
    mutationFn: () =>
      enviar<{ grade: GradeSalva; conflitos: string[] }>('post', `/grades/${data}/armar`, {}, { timeoutMs: PRAZO_LONGO_MS }),
    onMutate: limparAviso,
    onSuccess: async ({ conflitos }) => {
      await reler();
      if (conflitos.length > 0) setAviso({ tipo: 'conflitos', textos: conflitos });
      else toast.success('Grade armada: os vídeos foram fixados');
    },
    onError: async (erro) => {
      setAviso({ tipo: 'recusa', textos: mensagensDoErro(erro) });
      await relerSePrecisa(erro);
    },
  });

  const desarmar = useMutation({
    mutationFn: () => enviar<GradeSalva>('post', `/grades/${data}/desarmar`, {}),
    onMutate: limparAviso,
    onSuccess: async () => {
      await reler();
      toast.success('Grade desarmada');
    },
    onError: avisarErro,
  });

  const reescolher = useMutation({
    mutationFn: (item: ItemModelo) =>
      enviar<GradeSalva>('post', `/grades/${data}/itens/${encodeURIComponent(item.id)}/reescolher`, {}, {
        timeoutMs: PRAZO_LONGO_MS,
      }),
    onMutate: limparAviso,
    onSuccess: async (salva, item) => {
      await reler();
      toast.success(textoDaTroca(item, salva));
    },
    onError: avisarErro,
  });

  const conferir = useMutation({
    mutationFn: () => enviar<ResultadoConferencia>('post', '/conferencia', { data }, { timeoutMs: PRAZO_LONGO_MS }),
    onSuccess: (resultado) => {
      guardarConferencia(data, resultado, resultado.em);
      queryClient.setQueryData<ConferenciaGuardada | null>(chaveDaConferencia(data), { resultado, em: resultado.em });
    },
    onError: (erro) => {
      toast.error(`Não deu para conferir: ${mensagensDoErro(erro).join('; ')}`);
    },
  });

  const salvar = useMutation({
    mutationFn: (corpo: Salvar) => enviar<GradeSalva>('put', `/grades/${data}`, corpo, { timeoutMs: PRAZO_LONGO_MS }),
    onMutate: async () => {
      limparAviso();
      // Uma leitura que saiu antes desta mudança não pode pôr a versão velha de volta depois dela.
      await queryClient.cancelQueries({ queryKey: chaves.grade(data), exact: true });
    },
    onSuccess: async (salva) => {
      // E nem uma que saiu durante ela (a janela voltou ao foco, por exemplo).
      await queryClient.cancelQueries({ queryKey: chaves.grade(data), exact: true });
      queryClient.setQueryData<GradeDaTela | null>(chaves.grade(data), (antes) => (antes ? { ...antes, grade: salva } : antes));
      // A prévia e as exceções são do servidor: relê, sem prender a tela (a versão na tela já é a nova).
      void reler();
    },
    onError: relerSePrecisa,
  });

  // A recusa fica no painel (`ContinuarGrade`), que rejeita de novo depois da releitura.
  const continuar = useMutation({
    mutationFn: (corpo: Salvar) => continuarGrade(data, corpo),
    onMutate: limparAviso,
    onSuccess: async () => {
      await reler();
      setContinuando(false);
      toast.success('Grade continuada: os vídeos novos foram fixados');
    },
    onError: relerSePrecisa,
  });

  const ocupado = [gerar, armar, desarmar, reescolher, salvar, continuar].some((m) => m.isPending);

  /** A grade inteira com a mudança, na versão lida. Rejeita com o erro da API (a grade na tela fica a do servidor). */
  const gravar = async (mudanca: { itens?: readonly ItemModelo[]; gravacoes?: GravacaoModelo[] }): Promise<void> => {
    if (grade === null) return;
    await salvar.mutateAsync({
      itens: semCongelado(mudanca.itens ?? grade.itens),
      gravacoes: mudanca.gravacoes ?? grade.gravacoes,
      versao: grade.versao,
    });
  };

  const feito = grade?.armada ? 'Grade armada alterada: o plano foi recalculado' : 'Grade salva';

  /** Uma ação da lista ou das gravações: o resultado vira aviso; rejeita de novo, para quem quiser saber. */
  const avisar = (mudanca: Parameters<typeof gravar>[0]): Promise<void> =>
    gravar(mudanca).then(
      () => {
        toast.success(feito);
      },
      (erro: unknown) => {
        toast.error(mensagensDoErro(erro).join('; '));
        throw erro;
      },
    );
  const agir = (mudanca: Parameters<typeof gravar>[0]) => void avisar(mudanca).catch(() => {});

  /** O diálogo: troca o item pelo id na grade de agora (outra pessoa pode tê-la mudado) ou inclui o novo no fim. */
  const salvarDoDialogo = async (anterior: ItemModelo | null, item: ItemModelo): Promise<void> => {
    if (grade === null) return;
    let itens: ItemModelo[];
    if (anterior === null) {
      itens = incluir<ItemModelo>(grade.itens, item);
    } else {
      const indice = grade.itens.findIndex((x) => x.id === anterior.id);
      if (indice < 0) throw new Error(`"${anterior.nome}" não está mais na grade de ${dataBr(data)}: outra pessoa o tirou`);
      itens = trocar<ItemModelo>(grade.itens, indice, item);
    }
    await gravar({ itens });
    toast.success(feito);
  };

  const primeiro = grade?.itens[0]?.inicio;
  const desarmarBloqueado = primeiro?.tipo === 'fixo' && agora >= instante(data, primeiro.horario) - PREPARO_MS;
  // Na grade armada, o que já começou não se mexe mais (a API recusaria). Só a de hoje tem: a lista vai de hoje em diante.
  const semAcoes = grade?.armada ? jaComecaram(grade.itens, plano.data, data, agora) : undefined;

  let conteudo: ReactNode;
  if (tela === undefined) {
    conteudo = consulta.isError ? (
      <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
        {`Não deu para ler a grade de ${dataBr(data)}: ${mensagensDoErro(consulta.error).join('; ')}`}
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Lendo a grade de {dataBr(data)}…</p>
    );
  } else if (tela === null) {
    conteudo = (
      <Cartao>
        <div className="mb-3 text-sm">Esta data ainda não tem grade.</div>
        <Button disabled={ocupado} onClick={() => gerar.mutate(false)}>
          Gerar do modelo de {nomeDoDia}
        </Button>
      </Cartao>
    );
  } else {
    const { grade: g, continuacao } = tela;
    // A de hoje que terminou (ou que fecha) não recebe mais nada pela lista nem pelas gravações (o PUT seria 409): o
    // caminho é o painel de continuar.
    const terminou = continuacao.pode || fechando(continuacao) !== null;
    conteudo = (
      <>
        {conferencia.data && <ResultadoDaConferencia conferencia={conferencia.data} />}
        {plano.isError && (
          <div role="alert" className="mb-4 rounded bg-amber-100 px-3 py-2 text-sm text-amber-900">
            {`Não deu para calcular os horários e os avisos: ${mensagensDoErro(plano.error).join('; ')}`}
          </div>
        )}
        <Cartao
          titulo="Itens"
          acoes={
            <>
              {!continuando && (
                <BotaoDeContinuar estado={continuacao} ocupado={ocupado} onAbrir={() => setContinuando(true)} />
              )}
              {!terminou && (
                <Button variant="outline" size="sm" disabled={ocupado} onClick={() => setEditando({ item: null })}>
                  + Incluir item nesta data
                </Button>
              )}
            </>
          }
        >
          <div className="mb-3 text-xs text-muted-foreground">
            Mudanças aqui são exceções só de {dataBr(data)}: o modelo não muda.
            {g.armada && ' Numa grade armada, só dá para mexer nos itens que ainda não foram ao ar.'}
          </div>
          <ListaDeItens
            itens={g.itens}
            plano={plano.data}
            modo="data"
            dia={dataBr(data)}
            excecoes={tela.excecoes}
            previa={tela.previa}
            armada={g.armada}
            semAcoes={semAcoes}
            ocupado={ocupado}
            gcs={gcs.data ?? []}
            onSubir={(i) => agir({ itens: subir(g.itens, i) })}
            onDescer={(i) => agir({ itens: descer(g.itens, i) })}
            onEditar={(i) => setEditando({ item: g.itens[i] })}
            onTirar={(i) => agir({ itens: tirar(g.itens, i) })}
            onTrocarEpisodio={(i) => reescolher.mutate(g.itens[i])}
          />
        </Cartao>
        {continuando && (
          <ContinuarGrade
            data={data}
            estado={continuacao}
            ocupado={ocupado}
            continuando={continuar.isPending}
            onContinuar={(novos) => continuar.mutateAsync({ ...novos, versao: g.versao })}
            onCancelar={() => setContinuando(false)}
          />
        )}
        {!terminou && (
          <GravacoesSoltas
            gravacoes={g.gravacoes}
            conflitos={plano.data?.conflitos.filter((c) => c.itemId === null).map((c) => c.texto)}
            ocupado={ocupado}
            onMudar={(gravacoes) => avisar({ gravacoes })}
          />
        )}
      </>
    );
  }

  return (
    <>
      <CabecalhoDaData
        data={data}
        grade={grade}
        ocupado={ocupado}
        conferindo={conferir.isPending}
        armando={armar.isPending}
        terminouEm={tela?.continuacao.pode ? tela.continuacao.terminouEm : null}
        desarmarBloqueado={desarmarBloqueado}
        onConferir={() => conferir.mutate()}
        onArmar={() => armar.mutate()}
        onDesarmar={() => setPerguntando('desarmar')}
        onGerarDeNovo={() => setPerguntando('regerar')}
      />
      {aviso !== null && <CaixaDoArmar aviso={aviso} onFechar={limparAviso} />}
      {conteudo}

      {editando !== null && grade !== null && (
        <DialogoItem
          titulo={
            editando.item === null
              ? `Incluir item em ${dataBr(data)}`
              : `Editar "${editando.item.nome}" em ${dataBr(data)}`
          }
          inicial={editando.item}
          // O primeiro item da grade precisa de horário fixo, e o que vem depois de uma Rede Minas também.
          inicioPadrao={inicioPadraoDoNovo(grade.itens)}
          data={data}
          onSalvar={(item) => salvarDoDialogo(editando.item, item)}
          onFechar={() => setEditando(null)}
        />
      )}
      {/* Cada pergunta só fica aberta enquanto a ação dela ainda vale (outra pessoa pode ter armado ou desarmado). */}
      {perguntando === 'desarmar' && grade?.armada && !desarmarBloqueado && (
        <Confirmar
          titulo="Desarmar a grade?"
          texto={'O playout deixa de agir nesta data.\nOs vídeos fixados ao armar são soltos: ao armar de novo, ele escolhe outra vez.'}
          botao="Desarmar"
          perigo
          onNao={() => setPerguntando(null)}
          onSim={() => {
            setPerguntando(null);
            desarmar.mutate();
          }}
        />
      )}
      {perguntando === 'regerar' && grade !== null && !grade.armada && (
        <Confirmar
          titulo="Gerar de novo do modelo?"
          texto="As exceções desta data (itens alterados, incluídos ou tirados) se perdem."
          botao="Gerar de novo"
          perigo
          onNao={() => setPerguntando(null)}
          onSim={() => {
            setPerguntando(null);
            gerar.mutate(true);
          }}
        />
      )}
    </>
  );
}

/**
 * A tela "Fim de semana" (`/fim-de-semana?data=AAAA-MM-DD`): à esquerda as próximas datas (de hoje a 14 dias) com
 * modelo ou grade e o estado de cada uma; à direita a data escolhida (a do endereço, se está na lista; senão a
 * primeira), onde se gera a grade do modelo, se mexe nas exceções da data, se confere, arma e desarma.
 */
export function TelaSemana() {
  const agora = useAgora();
  const hoje = dataDe(agora);
  const [parametros, setParametros] = useSearchParams();
  const modelos = useModelos(REPETIR);
  const grades = useGradesEntre(hoje, somarDias(hoje, DIAS_A_FRENTE), REPETIR);
  const datas =
    modelos.data !== undefined && grades.data !== undefined ? proximasDatas(hoje, modelos.data, grades.data) : undefined;
  const pedida = parametros.get('data');
  const data = datas?.find((d) => d.data === pedida)?.data ?? datas?.[0]?.data;
  const erro = modelos.error ?? grades.error;

  return (
    <div className="flex gap-6">
      <h2 className="sr-only">Fim de semana</h2>
      <div className="w-56 shrink-0">
        {datas !== undefined ? (
          <ListaDeDatas
            datas={datas}
            escolhida={data}
            onEscolher={(escolhida) => setParametros({ data: escolhida }, { replace: true })}
          />
        ) : erro !== null ? (
          <div role="alert" className="text-sm text-red-800">
            {`Não deu para ler as próximas datas: ${mensagensDoErro(erro).join('; ')}`}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lendo as próximas datas…</p>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {datas !== undefined && data === undefined && (
          <div className="text-sm text-muted-foreground">Nenhum dia com modelo. Monte a grade modelo primeiro.</div>
        )}
        {data !== undefined && <DataEscolhida key={data} data={data} agora={agora} />}
      </div>
    </div>
  );
}
