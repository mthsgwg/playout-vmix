import { useState } from 'react';
import { mensagensDoErro } from '@/api/cliente';
import type { EstadoDaContinuacao, GravacaoModelo, ItemModelo } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { Selo } from '@/componentes/ui/selo';
import { dataBr, hora } from '@/lib/tempo';
import { DialogoItem } from '@/telas/itens/DialogoItem';
import { incluir, tirar, trocar } from '@/telas/itens/editar-lista';
import { inicioPadraoDoNovo } from '@/telas/itens/formulario';
import { GravacoesSoltas } from '@/telas/itens/GravacoesSoltas';
import { nomeDoTipo } from '@/telas/itens/tipo-do-item';
import { CaixaDoArmar } from './CaixaDoArmar';

/** O que a continuação manda, além da versão: só os itens e as gravações novos. */
export interface Continuacao {
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
}

/**
 * O motivo, se a grade de hoje já terminou mas o motor dela ainda fecha (falta a Rede Minas no ar, um GC sair ou a
 * gravação parar), fora do manual: o texto de `estadoDoTrecho` (`api/src/grades/continuacao.ts`) diz "ainda está
 * fechando" e o horário-limite. Senão, `null`.
 */
export function fechando(estado: EstadoDaContinuacao): string | null {
  return !estado.pode && estado.motivo.includes('ainda está fechando') ? estado.motivo : null;
}

/**
 * A grade de hoje, armada, ainda não terminou (está por começar ou no ar): o texto de `estadoDoTrecho`
 * (`api/src/grades/continuacao.ts`) diz "ainda não terminou". As outras datas e o rascunho têm outro motivo.
 */
export const naoTerminou = (estado: EstadoDaContinuacao): boolean =>
  !estado.pode && estado.motivo.includes('ainda não terminou');

/**
 * **Continuar a grade**, na armada de hoje que terminou; desligado, com o motivo como dica, enquanto ela ainda fecha.
 * Fora disso (a grade que não terminou, o rascunho, outra data), nada.
 */
export function BotaoDeContinuar({
  estado,
  ocupado,
  onAbrir,
}: {
  estado: EstadoDaContinuacao;
  ocupado: boolean;
  onAbrir: () => void;
}) {
  const motivo = fechando(estado) ?? undefined;
  if (!estado.pode && motivo === undefined) return null;
  return (
    // O botão desligado não recebe o mouse: a dica fica também em volta dele.
    <span title={motivo}>
      <Button variant="outline" size="sm" disabled={ocupado || motivo !== undefined} title={motivo} onClick={onAbrir}>
        Continuar a grade
      </Button>
    </span>
  );
}

/**
 * O painel de continuar a grade de hoje que terminou: os itens e as gravações novos, começando vazios, com o diálogo
 * do item e as gravações de sempre; nada vai para a API até **Continuar**, que chama `onContinuar` com eles. Se ela
 * rejeitar (a API recusou), a recusa fica no painel, com o que foi preenchido, para corrigir; se der certo, quem chama
 * fecha o painel. **Cancelar** fecha sem mandar. O `estado` é o da grade lida agora: se, relida, ela não pode mais
 * continuar (outra pessoa a continuou ou a desarmou), o painel mostra o motivo e o Continuar desliga. `ocupado` (uma
 * mudança a caminho) desliga tudo; `continuando`, a continuação a caminho.
 */
export function ContinuarGrade({
  data,
  estado,
  ocupado,
  continuando,
  onContinuar,
  onCancelar,
}: {
  data: string;
  estado: EstadoDaContinuacao;
  ocupado: boolean;
  continuando: boolean;
  onContinuar: (novos: Continuacao) => Promise<unknown>;
  onCancelar: () => void;
}) {
  const [itens, setItens] = useState<ItemModelo[]>([]);
  const [gravacoes, setGravacoes] = useState<GravacaoModelo[]>([]);
  // O item (pelo id) ou um item novo (`null`).
  const [editando, setEditando] = useState<{ item: ItemModelo | null } | null>(null);
  const [recusa, setRecusa] = useState<string[] | null>(null);

  const salvarDoDialogo = async (anterior: ItemModelo | null, item: ItemModelo): Promise<void> => {
    setItens((antes) =>
      anterior === null ? incluir(antes, item) : trocar(antes, antes.findIndex((x) => x.id === anterior.id), item),
    );
  };

  const continuar = async () => {
    setRecusa(null);
    try {
      await onContinuar({ itens, gravacoes });
    } catch (erro) {
      setRecusa(mensagensDoErro(erro));
    }
  };

  return (
    <section aria-label="Continuar a grade" className="mt-4">
      <Cartao
        titulo="Continuar a grade"
        className="border-primary/40"
        acoes={
          <Button variant="outline" size="sm" disabled={ocupado} onClick={() => setEditando({ item: null })}>
            + Incluir item
          </Button>
        }
      >
        {estado.pode ? (
          <div className="mb-3 space-y-1 text-sm">
            <p>
              {'A Rede Minas fica no ar até o primeiro programa novo. ' +
                `O primeiro precisa de horário fixo, a partir das ${hora(estado.minimo)}.`}
            </p>
            {estado.fechaOManual && (
              <p className="font-medium text-amber-900">A grade está em manual: continuar fecha a grade agora.</p>
            )}
          </div>
        ) : (
          <p className="mb-3 text-sm text-amber-900">{estado.motivo}</p>
        )}
        {itens.length === 0 && <div className="text-sm text-muted-foreground">Nenhum item novo.</div>}
        <ul aria-label="Itens novos" className="divide-y divide-border">
          {itens.map((item, i) => (
            <li key={item.id} aria-label={item.nome} className="flex items-center gap-4 px-1 py-2">
              <div className="w-36 shrink-0 text-sm tabular-nums">
                {item.inicio.tipo === 'fixo' ? (
                  <>
                    <Selo cor="azul">FIXO</Selo>{' '}
                    <span className="font-semibold">{item.inicio.horario}</span>
                  </>
                ) : (
                  <Selo>EM SEGUIDA</Selo>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <span className="font-semibold">{item.nome}</span>{' '}
                <span className="text-xs text-muted-foreground">
                  {`(novo) · ${nomeDoTipo(item.tipo)}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="outline" size="sm" disabled={ocupado} onClick={() => setEditando({ item })}>
                  Editar
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Tirar"
                  title="Tirar"
                  disabled={ocupado}
                  onClick={() => setItens((antes) => tirar(antes, i))}
                >
                  ✕
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <GravacoesSoltas
          gravacoes={gravacoes}
          ocupado={ocupado}
          onMudar={async (novas) => {
            setGravacoes(novas);
          }}
        />
        {recusa !== null && (
          <div className="mt-4">
            <CaixaDoArmar
              aviso={{ tipo: 'recusa', textos: recusa }}
              acao="continuar"
              onFechar={() => setRecusa(null)}
            />
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="outline" disabled={continuando} onClick={onCancelar}>
            Cancelar
          </Button>
          <Button disabled={ocupado || !estado.pode || itens.length === 0} onClick={() => void continuar()}>
            {continuando ? 'Continuando…' : 'Continuar'}
          </Button>
        </div>
      </Cartao>

      {editando !== null && (
        <DialogoItem
          titulo={
            editando.item === null
              ? `Incluir item em ${dataBr(data)}`
              : `Editar "${editando.item.nome}" em ${dataBr(data)}`
          }
          inicial={editando.item}
          // O primeiro item novo precisa de horário fixo (a Rede Minas fica no ar até ele), e o que vem depois de um item
          // Rede Minas novo também.
          inicioPadrao={inicioPadraoDoNovo(itens)}
          data={data}
          onSalvar={(item) => salvarDoDialogo(editando.item, item)}
          onFechar={() => setEditando(null)}
        />
      )}
    </section>
  );
}
