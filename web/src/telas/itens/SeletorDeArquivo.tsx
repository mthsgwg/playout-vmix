import { useEffect, useRef, useState, type ReactNode } from 'react';
import { mensagensDoErro, statusDoErro } from '@/api/cliente';
import { lerDuracaoDoVideo, useConteudoDePasta } from '@/api/consultas';
import type { ConteudoDePasta, VideoDaPasta } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/componentes/ui/dialog';
import { Selo } from '@/componentes/ui/selo';
import { duracaoTexto, msParaHms, quando } from '@/lib/tempo';
import { pastaDoCaminho, tamanhoTexto } from '@/lib/texto';
import { cn } from '@/lib/utils';

type Modo = 'pasta' | 'arquivo';

/** A duração que a tela leu: em ms, ou o motivo de não ter lido. */
type Duracao = { ms: number } | { erro: string };

/** 403 (fora das pastas liberadas) e 404 (não existe): a pasta não abre, e o Escolher… volta às raízes. */
const NAO_ABRE = new Set([403, 404]);

const LINHA = 'flex w-full items-center gap-2 px-3 py-2 text-left text-sm';

/** Por onde começar: a pasta do caminho (modo pasta) ou a de cima do arquivo; sem caminho, as pastas liberadas. */
function pastaInicial(modo: Modo, inicial: string): string | null {
  const caminho = inicial.trim();
  if (caminho === '') return null;
  const pasta = modo === 'pasta' ? caminho : pastaDoCaminho(caminho);
  return pasta === '' ? null : pasta;
}

/** `nome` dentro de `pasta`, com a barra que a pasta usa ('D:\' já termina nela). */
function dentroDe(pasta: string, nome: string): string {
  if (pasta.endsWith('\\') || pasta.endsWith('/')) return `${pasta}${nome}`;
  return `${pasta}${pasta.includes('\\') ? '\\' : '/'}${nome}`;
}

/**
 * As durações que a listagem não trouxe, pedidas **uma por vez**, na ordem da lista: a próxima só sai quando a anterior
 * chega (ou falha). Quem usa fica numa pasta só: trocar de pasta ou fechar desmonta, e aí o que chegar atrasado é
 * ignorado e nada mais é pedido.
 */
function useDuracoesUmaPorVez(videos: readonly VideoDaPasta[]): ReadonlyMap<string, Duracao> {
  const [lidas, setLidas] = useState<ReadonlyMap<string, Duracao>>(() => new Map());
  const proximo = videos.find((video) => video.duracaoMs === null && !lidas.has(video.caminho))?.caminho ?? null;
  // O pedido que já saiu: se o efeito roda de novo para o mesmo vídeo (o StrictMode faz isso), espera o mesmo pedido.
  const pedido = useRef<{ caminho: string; leitura: Promise<Duracao> } | null>(null);

  useEffect(() => {
    if (proximo === null) return;
    if (pedido.current?.caminho !== proximo) {
      pedido.current = {
        caminho: proximo,
        leitura: lerDuracaoDoVideo(proximo).then(
          ({ duracaoMs }): Duracao => ({ ms: duracaoMs }),
          (erro: unknown): Duracao => ({ erro: mensagensDoErro(erro).join('; ') }),
        ),
      };
    }
    let ativo = true;
    void pedido.current.leitura.then((duracao) => {
      if (ativo) setLidas((antes) => new Map(antes).set(proximo, duracao));
    });
    return () => {
      ativo = false;
    };
  }, [proximo]);

  return lidas;
}

/** "45 min" (o `title` com HH:MM:SS); "…" enquanto não chega; "—" se falhou, com o motivo no `title`. */
function TextoDaDuracao({ video, lida }: { video: VideoDaPasta; lida: Duracao | undefined }) {
  const ms = video.duracaoMs ?? (lida !== undefined && 'ms' in lida ? lida.ms : null);
  if (ms !== null) return <span title={msParaHms(ms)}>{duracaoTexto(ms)}</span>;
  if (lida !== undefined && 'erro' in lida) return <span title={lida.erro}>—</span>;
  return <span title="lendo a duração">…</span>;
}

/** O que a pasta tem: as raízes (na lista de raízes), as subpastas e os vídeos com data, tamanho e duração. */
function ListaDaPasta({
  conteudo,
  modo,
  onEntrar,
  onEscolher,
}: {
  conteudo: ConteudoDePasta;
  modo: Modo;
  onEntrar: (pasta: string) => void;
  onEscolher: (caminho: string) => void;
}) {
  const lidas = useDuracoesUmaPorVez(conteudo.videos);
  const pasta = conteudo.pasta;

  if (pasta === null && conteudo.pastas.length === 0) {
    return (
      <li className="px-3 py-2 text-sm text-muted-foreground">
        Nenhuma pasta liberada. Peça para configurar midia.pastas, ou digite o caminho no campo.
      </li>
    );
  }
  if (pasta !== null && conteudo.pastas.length === 0 && conteudo.videos.length === 0) {
    return <li className="px-3 py-2 text-sm text-muted-foreground">Pasta vazia</li>;
  }

  const pastaDaLista = (nome: string): ReactNode => (
    <li key={nome}>
      <button type="button" className={cn(LINHA, 'hover:bg-muted')} onClick={() => onEntrar(pasta === null ? nome : dentroDe(pasta, nome))}>
        <span aria-hidden="true">📁</span> {nome}
      </button>
    </li>
  );

  return (
    <>
      {conteudo.pastas.map(pastaDaLista)}
      {conteudo.videos.map((video) => {
        const dentro = (
          <>
            <span aria-hidden="true">🎞</span>
            <span className="truncate">{video.nome}</span>
            {modo === 'pasta' && video.maisNovo && <Selo cor="azul">o playout escolhe este</Selo>}
            <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
              {quando(video.modificadoEm)} · {tamanhoTexto(video.tamanho)} ·{' '}
              <TextoDaDuracao video={video} lida={lidas.get(video.caminho)} />
            </span>
          </>
        );
        return (
          <li key={video.caminho}>
            {modo === 'arquivo' ? (
              <button type="button" className={cn(LINHA, 'hover:bg-blue-50')} onClick={() => onEscolher(video.caminho)}>
                {dentro}
              </button>
            ) : (
              <div className={cn(LINHA, 'text-muted-foreground')}>{dentro}</div>
            )}
          </li>
        );
      })}
    </>
  );
}

/**
 * **Escolher…** pasta ou arquivo navegando pelas pastas da máquina do vMix, só dentro das pastas liberadas
 * (`midia.pastas`). Abre na pasta de `inicial` (modo arquivo: a pasta de cima do arquivo); se ela não abre (403/404),
 * na lista de raízes. A lista vem na hora; as durações que faltam chegam uma a uma. Modo pasta: "Usar esta pasta" (o
 * mais novo leva o selo de quem o playout escolhe); modo arquivo: clicar no vídeo escolhe.
 */
export function SeletorDeArquivo({
  modo,
  inicial,
  onEscolher,
  onFechar,
}: {
  modo: Modo;
  inicial: string;
  onEscolher: (caminho: string) => void;
  onFechar: () => void;
}) {
  const [pasta, setPasta] = useState<string | null>(() => pastaInicial(modo, inicial));
  /** Por que a pasta pedida não abriu e a lista é a das raízes. */
  const [aviso, setAviso] = useState<string | null>(null);
  const consulta = useConteudoDePasta(pasta);
  const conteudo = consulta.data;

  const naoAbre = pasta !== null && consulta.isError && NAO_ABRE.has(statusDoErro(consulta.error) ?? 0);
  useEffect(() => {
    if (!naoAbre) return;
    setAviso(`${mensagensDoErro(consulta.error).join('; ')}; mostrando as pastas liberadas.`);
    setPasta(null);
  }, [naoAbre, consulta.error]);

  const ir = (destino: string | null) => {
    setAviso(null);
    setPasta(destino);
  };
  const falha = consulta.isError && !naoAbre ? mensagensDoErro(consulta.error).join('; ') : null;

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{modo === 'pasta' ? 'Escolher a pasta do programa' : 'Escolher o arquivo'}</DialogTitle>
          <DialogDescription>Pastas da máquina do vMix (só dentro das pastas liberadas na configuração)</DialogDescription>
        </DialogHeader>
        <div role="status" aria-label="Pasta atual" className="mb-3 break-all rounded bg-muted px-2 py-1.5 font-mono text-sm">
          {conteudo?.pasta ?? pasta ?? 'Pastas liberadas'}
        </div>
        {aviso !== null && <p className="mb-3 rounded bg-amber-100 px-2 py-1.5 text-xs text-amber-900">{aviso}</p>}
        <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded border border-border">
          {pasta !== null && (
            <li>
              <button
                type="button"
                className={cn(LINHA, 'hover:bg-muted')}
                disabled={consulta.isPending}
                onClick={() => ir(conteudo?.acima ?? null)}
              >
                ↑ ..
              </button>
            </li>
          )}
          {conteudo !== undefined && (
            <ListaDaPasta key={conteudo.pasta ?? ''} conteudo={conteudo} modo={modo} onEntrar={ir} onEscolher={onEscolher} />
          )}
          {consulta.isPending && <li className="px-3 py-2 text-sm text-muted-foreground">Lendo a pasta…</li>}
          {falha !== null && <li className="px-3 py-2 text-sm text-red-800">Não deu para abrir a pasta: {falha}</li>}
        </ul>
        {modo === 'pasta' && (
          <p className="mt-2 text-xs text-muted-foreground">
            Numa pasta de programa, o playout usa o vídeo mais recente (pela data de modificação).
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
          {modo === 'pasta' && (
            <Button
              disabled={conteudo?.pasta == null}
              onClick={() => {
                if (conteudo?.pasta != null) onEscolher(conteudo.pasta);
              }}
            >
              Usar esta pasta
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
