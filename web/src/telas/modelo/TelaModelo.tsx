import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { enviar, mensagensDoErro, statusDoErro } from '@/api/cliente';
import { chaves, useGcs, useModelo, useModelos, usePlanoDoModelo } from '@/api/consultas';
import type { GravacaoModelo, ItemModelo, ModeloDoDia } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { DIAS, DIAS_CURTOS, dataDe, diaDaSemana, somarDias } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { DialogoItem } from '@/telas/itens/DialogoItem';
import { inicioPadraoDoNovo } from '@/telas/itens/formulario';
import { descer, incluir, subir, tirar, trocar } from '@/telas/itens/editar-lista';
import { GravacoesSoltas } from '@/telas/itens/GravacoesSoltas';
import { ListaDeItens } from '@/telas/itens/ListaDeItens';

const SABADO = 6;
const SEMANA = [0, 1, 2, 3, 4, 5, 6];

/** O que o `PUT /api/modelos/:dia` leva: o dia inteiro e a versão que a tela leu. */
interface Salvar {
  dia: number;
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  versao: number | null;
}

/** O dia em que a tela abre: o sábado, se tem itens; senão o primeiro dia com itens; senão o sábado. */
function diaInicial(modelos: readonly ModeloDoDia[]): number {
  const temItens = (dia: number) => modelos.some((m) => m.diaSemana === dia && m.itens.length > 0);
  if (temItens(SABADO)) return SABADO;
  return SEMANA.find(temItens) ?? SABADO;
}

/** A próxima data do dia da semana (hoje, se hoje é ele): a da prévia "hoje entraria" do diálogo. */
function proximaDataDoDia(dia: number): string {
  const hoje = dataDe(Date.now());
  return somarDias(hoje, (dia - diaDaSemana(hoje) + 7) % 7);
}

/** O que o diálogo está editando: o item (pelo id, que não muda se a lista mudar) ou um item novo (`null`). */
type Editando = { item: ItemModelo | null };

/**
 * O modelo do dia escolhido: a lista, as gravações soltas e o diálogo. Cada ação manda o dia inteiro na hora
 * (`PUT /modelos/:dia` com a versão lida); a lista na tela é sempre a do servidor: a que ele devolveu ao salvar, ou a de
 * antes se ele recusou. 409 (outra pessoa salvou no meio): a mensagem e a tela relê o modelo (ocupada até ele chegar).
 * A lista e as gravações soltas são uma por dia (`key`): o que está a meio caminho não passa para outro dia.
 */
function Modelos({ modelos }: { modelos: readonly ModeloDoDia[] }) {
  const queryClient = useQueryClient();
  const [dia, setDia] = useState(() => diaInicial(modelos));
  const [editando, setEditando] = useState<Editando | null>(null);
  const consulta = useModelo(dia);
  const modelo = consulta.data;
  const plano = usePlanoDoModelo(dia, modelo !== undefined && modelo.itens.length > 0 ? modelo.versao : null);
  const gcs = useGcs();
  const nome = DIAS[dia].toLowerCase();

  const salvar = useMutation({
    mutationFn: ({ dia: qual, ...corpo }: Salvar) => enviar<ModeloDoDia>('put', `/modelos/${qual}`, corpo),
    onMutate: async ({ dia: qual }) => {
      // Uma leitura que saiu antes desta mudança não pode pôr a versão velha de volta depois dela.
      await queryClient.cancelQueries({ queryKey: chaves.modelo(qual), exact: true });
    },
    onSuccess: async (salvo) => {
      // E nem uma que saiu durante ela.
      await queryClient.cancelQueries({ queryKey: chaves.modelo(salvo.diaSemana), exact: true });
      queryClient.setQueryData(chaves.modelo(salvo.diaSemana), salvo);
      queryClient.setQueryData<ModeloDoDia[]>(chaves.modelos, (lista) =>
        lista?.map((m) => (m.diaSemana === salvo.diaSemana ? salvo : m)),
      );
    },
    onError: async (erro, { dia: qual }) => {
      if (statusDoErro(erro) !== 409) return;
      // Relê os dias e o modelo; o plano vem com a versão nova (o da versão velha não é pedido de novo). Até o modelo
      // novo chegar, a mudança continua "a caminho" e a tela fica ocupada: nada sai com a versão velha.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: chaves.modelos, exact: true }),
        queryClient.invalidateQueries({ queryKey: chaves.modelo(qual), exact: true }),
      ]);
    },
  });

  /** O dia inteiro com a mudança, na versão lida. Rejeita com o erro da API (o modelo na tela fica o do servidor). */
  const gravar = async (mudanca: { itens?: ItemModelo[]; gravacoes?: GravacaoModelo[] }): Promise<void> => {
    if (modelo === undefined) return;
    await salvar.mutateAsync({
      dia,
      itens: mudanca.itens ?? modelo.itens,
      gravacoes: mudanca.gravacoes ?? modelo.gravacoes,
      versao: modelo.versao,
    });
  };

  /** Uma ação da lista ou das gravações: o resultado vira aviso; rejeita de novo, para quem quiser saber. */
  const avisar = (mudanca: Parameters<typeof gravar>[0], feito = `Modelo de ${nome} salvo`): Promise<void> =>
    gravar(mudanca).then(
      () => {
        toast.success(feito);
      },
      (erro: unknown) => {
        toast.error(mensagensDoErro(erro).join('; '));
        throw erro;
      },
    );
  const agir = (mudanca: Parameters<typeof gravar>[0], feito?: string) => void avisar(mudanca, feito).catch(() => {});

  /** O diálogo: troca o item pelo id na lista de agora (outra pessoa pode tê-la mudado) ou inclui o novo no fim. */
  const salvarDoDialogo = async (anterior: ItemModelo | null, item: ItemModelo): Promise<void> => {
    if (modelo === undefined) return;
    let itens: ItemModelo[];
    if (anterior === null) {
      itens = incluir(modelo.itens, item);
    } else {
      const indice = modelo.itens.findIndex((x) => x.id === anterior.id);
      if (indice < 0) throw new Error(`"${anterior.nome}" não está mais no modelo de ${nome}: outra pessoa o tirou`);
      itens = trocar(modelo.itens, indice, item);
    }
    await gravar({ itens });
    toast.success(`Modelo de ${nome} salvo`);
  };

  const ocupado = salvar.isPending;
  const itens = modelo?.itens ?? [];

  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        {DIAS_CURTOS.map((curto, i) => {
          const quantos = modelos.find((m) => m.diaSemana === i)?.itens.length ?? 0;
          return (
            <button
              key={curto}
              type="button"
              aria-pressed={i === dia}
              onClick={() => {
                setDia(i);
                setEditando(null);
              }}
              className={cn(
                'rounded border px-3 py-1.5 text-sm',
                i === dia ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-muted',
              )}
            >
              {curto}
              {quantos > 0 && <span className="opacity-70"> ({quantos})</span>}
            </button>
          );
        })}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        O modelo é o molde das grades deste dia da semana. Mudar o modelo vale para as grades geradas depois; as que já
        foram geradas não mudam. Os horários "em seguida" e os avisos abaixo usam os episódios que estão hoje nas pastas.
      </p>
      {plano.isError && (
        <div role="alert" className="mb-4 rounded bg-amber-100 px-3 py-2 text-sm text-amber-900">
          {`Não deu para calcular os horários e os avisos: ${mensagensDoErro(plano.error).join('; ')}`}
        </div>
      )}

      <Cartao
        titulo={`Modelo de ${nome}`}
        acoes={
          modelo !== undefined && (
            <Button size="sm" disabled={ocupado} onClick={() => setEditando({ item: null })}>
              + Item
            </Button>
          )
        }
      >
        {modelo === undefined ? (
          consulta.isError ? (
            <div role="alert" className="text-sm text-red-800">
              {`Não deu para ler o modelo de ${nome}: ${mensagensDoErro(consulta.error).join('; ')}`}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Lendo o modelo de {nome}…</p>
          )
        ) : (
          <ListaDeItens
            // Uma por dia: a pergunta de tirar aberta não passa para outro dia.
            key={dia}
            itens={itens}
            plano={plano.data}
            modo="modelo"
            dia={nome}
            gcs={gcs.data ?? []}
            ocupado={ocupado}
            gravacoesSoltas={modelo.gravacoes.length}
            onSubir={(i) => agir({ itens: subir(itens, i) })}
            onDescer={(i) => agir({ itens: descer(itens, i) })}
            onEditar={(i) => setEditando({ item: itens[i] })}
            onTirar={(i) => agir({ itens: tirar(itens, i) }, 'Item tirado do modelo')}
          />
        )}
      </Cartao>

      {/* Sem itens o dia não tem modelo, e a API não guarda gravações soltas sem ele. */}
      {modelo !== undefined && itens.length > 0 && (
        <GravacoesSoltas
          // Uma por dia: a gravação ainda sem horário não passa para outro dia.
          key={dia}
          gravacoes={modelo.gravacoes}
          conflitos={plano.data?.conflitos.filter((c) => c.itemId === null).map((c) => c.texto)}
          ocupado={ocupado}
          onMudar={(gravacoes) => avisar({ gravacoes })}
        />
      )}

      {editando !== null && modelo !== undefined && (
        <DialogoItem
          titulo={
            editando.item === null
              ? `Novo item no modelo de ${nome}`
              : `Editar "${editando.item.nome}" (modelo de ${nome})`
          }
          inicial={editando.item}
          // O primeiro item do dia precisa de horário fixo, e o que vem depois de uma Rede Minas também.
          inicioPadrao={inicioPadraoDoNovo(itens)}
          data={proximaDataDoDia(dia)}
          onSalvar={(item) => salvarDoDialogo(editando.item, item)}
          onFechar={() => setEditando(null)}
        />
      )}
    </>
  );
}

/**
 * A tela "Grade modelo": um modelo por dia da semana, que as grades das datas copiam ao serem geradas. Um botão por
 * dia, com a quantidade de itens; a lista do dia com os horários e os avisos do plano (com os episódios de hoje nas
 * pastas); "+ Item" e as ações de cada item, que salvam na hora.
 */
export function TelaModelo() {
  const modelos = useModelos();
  return (
    <div>
      <h2 className="sr-only">Grade modelo</h2>
      {modelos.data !== undefined ? (
        <Modelos modelos={modelos.data} />
      ) : modelos.isError ? (
        <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
          {`Não deu para ler os modelos: ${mensagensDoErro(modelos.error).join('; ')}`}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Lendo os modelos…</p>
      )}
    </div>
  );
}
