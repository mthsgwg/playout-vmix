import { useState } from 'react';
import type {
  AcaoGc,
  Cortes,
  Excecoes,
  GcPadrao,
  InfoArquivo,
  ItemModelo,
  ItemPrevisto,
  PlanoPrevisto,
  Previa,
  PreviaDoArquivo,
} from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Confirmar } from '@/componentes/ui/confirmar';
import { Selo } from '@/componentes/ui/selo';
import { duracaoTexto, horaSegDe, msParaHms, quando, restante } from '@/lib/tempo';
import { descreverTransicao, nomeDoCaminho } from '@/lib/texto';
import { cn } from '@/lib/utils';
import { selosDoItem } from './selos';
import { nomeDoTipo } from './tipo-do-item';

type Modo = 'modelo' | 'data';

/** Uma linha da lista: um item, ou a contingência entre dois itens. */
type Linha =
  | { tipo: 'item'; item: ItemModelo; indice: number; previsto: ItemPrevisto | undefined }
  | { tipo: 'contingencia'; inicio: number; fim: number };

const NENHUM: ReadonlySet<string> = new Set();

/** 'HH:MM' de um horário 'HH:MM:SS'; com os segundos, se não são zero. */
export const horarioCurto = (horario: string): string => (horario.endsWith(':00') ? horario.slice(0, 5) : horario);

/**
 * Os itens na ordem, cada um com o que o plano previu para ele (pelo id), e cada contingência do plano logo antes do
 * primeiro item que começa depois dela.
 */
function montarLinhas(itens: readonly ItemModelo[], plano: PlanoPrevisto | undefined): Linha[] {
  const previstos = new Map(plano?.itens.map((p) => [p.itemId, p]));
  const contingencias = [...(plano?.contingencias ?? [])];
  const linhas: Linha[] = [];
  itens.forEach((item, indice) => {
    const previsto = previstos.get(item.id);
    while (previsto !== undefined && contingencias.length > 0 && contingencias[0].fim <= previsto.inicio) {
      linhas.push({ tipo: 'contingencia', ...contingencias.shift()! });
    }
    linhas.push({ tipo: 'item', item, indice, previsto });
  });
  for (const c of contingencias) linhas.push({ tipo: 'contingencia', ...c });
  return linhas;
}

/** O episódio que a pasta escolheria agora, se não é o congelado: o do gravado, ou o da reserva da live. */
interface OutroEpisodio {
  arquivo: InfoArquivo;
  reserva: boolean;
  /** É mais velho que o congelado: o congelado saiu da pasta (ou foi trocado por um mais velho). */
  maisVelho: boolean;
}

function outroEpisodio(previa: Previa | undefined): OutroEpisodio | null {
  const de = ({ arquivo, maisNovo }: PreviaDoArquivo, reserva: boolean): OutroEpisodio | null =>
    maisNovo === null
      ? null
      : { arquivo: maisNovo, reserva, maisVelho: arquivo !== null && maisNovo.modificadoEm < arquivo.modificadoEm };
  if (previa === undefined) return null;
  return de(previa, false) ?? (previa.reserva === null ? null : de(previa.reserva, true));
}

function textoDoOutroEpisodio({ reserva, maisVelho }: OutroEpisodio): string {
  const texto = maisVelho
    ? 'o episódio congelado não está mais na pasta; o playout escolheria:'
    : 'chegou episódio mais novo:';
  return reserva ? `Reserva: ${texto}` : texto[0].toUpperCase() + texto.slice(1);
}

/** `+00:00:05 GC "Programa C" por 8 s`: depois do início (+) ou antes do fim (−). */
function textoDoGc(gc: AcaoGc, gcs: readonly GcPadrao[]): string {
  const nome = gcs.find((g) => g.id === gc.gcPadraoId)?.nome ?? gc.gcPadraoId;
  const sinal = gc.referencia === 'inicio' ? '+' : '−';
  const segundos = String(gc.duracaoMs / 1000).replace('.', ',');
  return `${sinal}${msParaHms(gc.deslocamentoMs)} GC "${nome}" por ${segundos} s`;
}

/**
 * A duração do arquivo gravado (`duracaoTexto`, ao minuto); com cortes que deixam algo no ar, as duas em `mm:ss` (como
 * na janela do item, `restante`), `29:45 no ar (arquivo 30:00)`: ao minuto, um corte de segundos não apareceria. Cortes
 * que não deixam nada ficam de fora: o plano já mostra esse problema no item, e aqui vale a duração do arquivo.
 */
function duracaoDoGravado(duracaoMs: number, cortes: Cortes | undefined): string {
  const tirado = (cortes?.inicioMs ?? 0) + (cortes?.fimMs ?? 0);
  if (tirado <= 0 || tirado >= duracaoMs) return duracaoTexto(duracaoMs);
  return `${restante(duracaoMs - tirado)} no ar (arquivo ${restante(duracaoMs)})`;
}

/**
 * A coluna da esquerda, sempre com os segundos: no modelo, FIXO e o horário ou EM SEGUIDA e o início previsto; na data,
 * o previsto inteiro. O em seguida mostra o segundo que o plano calculou, mesmo que ele não entre exatamente nele.
 */
function Horario({ item, previsto, modo }: { item: ItemModelo; previsto: ItemPrevisto | undefined; modo: Modo }) {
  const fixo = item.inicio.tipo === 'fixo';
  if (modo === 'data') {
    return (
      <>
        <div className="font-semibold">
          {previsto === undefined ? '…' : `${horaSegDe(previsto.inicio)}–${horaSegDe(previsto.fim)}`}
        </div>
        <div className="mt-0.5">{fixo ? <Selo cor="azul">FIXO</Selo> : <Selo>EM SEGUIDA</Selo>}</div>
      </>
    );
  }
  if (item.inicio.tipo === 'fixo') {
    return (
      <>
        <Selo cor="azul">FIXO</Selo> <span className="font-semibold">{item.inicio.horario}</span>
      </>
    );
  }
  return (
    <>
      <Selo>EM SEGUIDA</Selo>
      <div className="mt-0.5 text-xs text-muted-foreground">{previsto === undefined ? '…' : horaSegDe(previsto.inicio)}</div>
    </>
  );
}

/**
 * De onde vem o vídeo. A Rede Minas: nenhum, só diz até quando fica. A live: input, limite e reserva (na data, o arquivo
 * da reserva). O gravado: a pasta ou o arquivo e o vídeo do plano ("hoje seria" no modelo; "vai entrar" na data; o selo
 * "congelado" na data armada).
 */
function Fonte({
  item,
  previsto,
  modo,
  armada,
}: {
  item: ItemModelo;
  previsto: ItemPrevisto | undefined;
  modo: Modo;
  armada: boolean;
}) {
  if (item.tipo === 'rede') {
    return <div className="text-sm">Rede Minas até o próximo horário fixo</div>;
  }
  if (item.tipo === 'live') {
    const reserva = previsto?.reserva ?? null;
    return (
      <div className="text-sm">
        <div>
          Input <b>{item.input}</b> · limite {horarioCurto(item.limite)}
        </div>
        <div className="text-xs text-muted-foreground">
          Reserva:{' '}
          {item.reserva === null ? (
            'nenhuma'
          ) : (
            <>
              {item.reserva.tipo === 'pasta' ? 'pasta' : 'arquivo'}{' '}
              <span className="font-mono">{nomeDoCaminho(item.reserva.caminho)}</span>
              {modo === 'data' && reserva !== null && (
                <>
                  {' '}
                  → {nomeDoCaminho(reserva.caminho)} ({quando(reserva.modificadoEm)})
                </>
              )}
            </>
          )}
        </div>
      </div>
    );
  }
  const arquivo = previsto?.arquivo ?? null;
  const duracao = arquivo?.duracaoMs == null ? null : duracaoDoGravado(arquivo.duracaoMs, item.cortes);
  const detalhes = [duracao, arquivo && quando(arquivo.modificadoEm)].filter((d) => d !== null).join(' · ');
  return (
    <div className="text-sm">
      <div className="font-mono text-xs">
        {item.origem.tipo === 'pasta' ? '📁 ' : '🎞 '}
        {item.origem.caminho}
      </div>
      {arquivo !== null && (
        <div className="mt-0.5 text-xs">
          {modo === 'data' && armada ? (
            <Selo cor="azul" title="Escolhido quando a grade foi armada">
              congelado
            </Selo>
          ) : (
            <span className="text-muted-foreground">{modo === 'modelo' ? 'hoje seria' : 'vai entrar'}</span>
          )}{' '}
          <b>{nomeDoCaminho(arquivo.caminho)}</b> <span className="text-muted-foreground">{`· ${detalhes}`}</span>
        </div>
      )}
    </div>
  );
}

/**
 * A lista dos itens de um dia, como no protótipo, para a Grade modelo (`modo` 'modelo') e para a grade de uma data
 * (`modo` 'data', com as `excecoes`, a `previa` e, armada, o selo "congelado" e o episódio que a pasta escolheria agora,
 * do gravado ou da reserva da live, quando não é o congelado: o mais novo, ou o que sobrou se o congelado saiu). Os
 * horários, os vídeos, as contingências, os conflitos e os problemas vêm do `plano` (sem ele, "…"). As ações dizem o
 * índice do item; tirar pergunta antes. Os itens em `semAcoes` (os que já foram ao ar) ficam esmaecidos, sem ações e
 * sem o aviso do episódio; `ocupado` (salvando) desliga todas. `dia` é o que o texto de tirar diz: no modelo, o nome do dia ('sábado'); na data, a data
 * ('12/12/2026'). `gravacoesSoltas` é quantas o dia tem: no modelo, tirar o último item leva as gravações junto (a API
 * apaga o modelo do dia que fica sem itens) e a pergunta avisa; a grade de uma data continua existindo sem itens, com
 * as gravações, e no modo data nada muda.
 */
export function ListaDeItens({
  itens,
  plano,
  modo,
  dia,
  excecoes,
  previa,
  armada = false,
  semAcoes = NENHUM,
  ocupado = false,
  gravacoesSoltas = 0,
  gcs,
  onSubir,
  onDescer,
  onEditar,
  onTirar,
  onTrocarEpisodio,
}: {
  itens: readonly ItemModelo[];
  plano: PlanoPrevisto | undefined;
  modo: Modo;
  dia: string;
  excecoes?: Excecoes;
  previa?: readonly Previa[];
  armada?: boolean;
  semAcoes?: ReadonlySet<string>;
  ocupado?: boolean;
  gravacoesSoltas?: number;
  gcs: readonly GcPadrao[];
  onSubir: (indice: number) => void;
  onDescer: (indice: number) => void;
  onEditar: (indice: number) => void;
  onTirar: (indice: number) => void;
  onTrocarEpisodio?: (indice: number) => void;
}) {
  // O id, e não o índice: se a lista mudar com a pergunta aberta, tira o item certo (ou nenhum).
  const [tirando, setTirando] = useState<string | null>(null);
  const aTirar = itens.find((item) => item.id === tirando);

  const textoDeTirar = (nome: string): string => {
    if (modo === 'data') return `"${nome}" sai só de ${dia}. O modelo não muda.`;
    const texto = `"${nome}" sai do modelo de ${dia}. As grades já geradas não mudam.`;
    return itens.length === 1 && gravacoesSoltas > 0
      ? `${texto} As gravações soltas de ${dia} também saem, porque o dia fica sem modelo.`
      : texto;
  };

  return (
    <div>
      {itens.length === 0 && (
        <div className="text-sm text-muted-foreground">
          {modo === 'modelo' ? 'Sem itens: neste dia o playout não age.' : 'Grade vazia.'}
        </div>
      )}
      <ul aria-label="Itens" className="divide-y divide-border">
        {montarLinhas(itens, plano).map((linha) => {
          if (linha.tipo === 'contingencia') {
            return (
              <li
                key={`contingencia-${linha.inicio}`}
                className="flex gap-4 bg-muted/60 px-1 py-1.5 text-xs italic text-muted-foreground"
              >
                <span className="w-36 shrink-0 tabular-nums">{`${horaSegDe(linha.inicio)}–${horaSegDe(linha.fim)}`}</span>
                <span>contingência · {duracaoTexto(linha.fim - linha.inicio)}</span>
              </li>
            );
          }
          const { item, indice, previsto } = linha;
          const semAcao = semAcoes.has(item.id);
          const anterior = itens[indice - 1];
          const outro = armada && !semAcao ? outroEpisodio(previa?.find((p) => p.itemId === item.id)) : null;
          const selos = selosDoItem({
            item,
            previsto,
            problemas: plano?.problemas.filter((p) => p.itemId === item.id).map((p) => p.texto) ?? [],
            conflito: plano?.conflitos.find((c) => c.itemId === item.id)?.texto ?? null,
            excecao: excecoes?.itens[item.id],
          });
          return (
            <li key={item.id} aria-label={item.nome} className={cn('flex gap-4 px-1 py-2', semAcao && 'opacity-50')}>
              <div className="w-36 shrink-0 text-sm tabular-nums">
                <Horario item={item} previsto={previsto} modo={modo} />
              </div>
              <div className="min-w-0 flex-1">
                <div>
                  <span className="font-semibold">{item.nome}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    {`· ${nomeDoTipo(item.tipo)} · ${descreverTransicao(item.transicao)}`}
                  </span>
                </div>
                <Fonte item={item} previsto={previsto} modo={modo} armada={armada} />
                {item.gcs.length > 0 && (
                  <div className="mt-1 space-y-0.5">
                    {item.gcs.map((gc, i) => (
                      <div key={i} className="text-xs tabular-nums text-muted-foreground">
                        {textoDoGc(gc, gcs)}
                      </div>
                    ))}
                  </div>
                )}
                {selos.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {selos.map((selo, i) => (
                      <Selo key={i} cor={selo.cor}>
                        {selo.texto}
                      </Selo>
                    ))}
                  </div>
                )}
                {outro !== null && (
                  <div className="mt-1 flex items-center gap-2 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs">
                    <span>
                      {textoDoOutroEpisodio(outro)} <b>{nomeDoCaminho(outro.arquivo.caminho)}</b>{' '}
                      {`(${quando(outro.arquivo.modificadoEm)})`}
                    </span>
                    {onTrocarEpisodio && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="ml-auto h-6"
                        disabled={ocupado}
                        onClick={() => onTrocarEpisodio(indice)}
                      >
                        Trocar para este
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-start gap-1">
                {semAcao ? (
                  <span className="text-xs text-muted-foreground">já foi ao ar</span>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Subir"
                      title="Subir"
                      // O item de cima já foi ao ar: não dá para passar à frente dele.
                      disabled={ocupado || anterior === undefined || semAcoes.has(anterior.id)}
                      onClick={() => onSubir(indice)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Descer"
                      title="Descer"
                      disabled={ocupado || indice === itens.length - 1}
                      onClick={() => onDescer(indice)}
                    >
                      ↓
                    </Button>
                    <Button variant="outline" size="sm" disabled={ocupado} onClick={() => onEditar(indice)}>
                      Editar
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Tirar"
                      title="Tirar"
                      disabled={ocupado}
                      onClick={() => setTirando(item.id)}
                    >
                      ✕
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {excecoes !== undefined && excecoes.tirados.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">Tirados só nesta data: {excecoes.tirados.join(', ')}</p>
      )}
      {aTirar !== undefined && (
        <Confirmar
          titulo={modo === 'modelo' ? 'Tirar o item do modelo?' : 'Tirar o item desta data?'}
          texto={textoDeTirar(aTirar.nome)}
          botao="Tirar"
          perigo
          onNao={() => setTirando(null)}
          onSim={() => {
            setTirando(null);
            onTirar(itens.indexOf(aTirar));
          }}
        />
      )}
    </div>
  );
}
