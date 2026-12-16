import { useId, useState, type ReactNode } from 'react';
import { mensagensDoErro } from '@/api/cliente';
import { useGcs, useInputsDoVmix, useInputsFixos } from '@/api/consultas';
import type { InputDoVmix, ItemModelo, Transicao } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/componentes/ui/dialog';
import { Input } from '@/componentes/ui/input';
import { Label } from '@/componentes/ui/label';
import { restante } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { CampoOrigem, Opcao, usePreviaAtrasada } from './CampoOrigem';
import { doItem, lerCorte, novoGc, paraItem, type GcFormulario, type ItemFormulario } from './formulario';
import { validarItem } from './validar';

/** O `<select>` com a cara do `Input`. */
const CLASSE_DA_LISTA =
  'h-9 rounded-md border border-border bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

type Mudar = (mudanca: Partial<ItemFormulario>) => void;

/** O nome que o item Rede Minas ganha ao ser escolhido, se o operador ainda não deu um. */
const NOME_DA_REDE_MINAS = 'Rede Minas';

/** Rótulo em cima, o campo e, se houver, a dica embaixo. */
function Campo({ id, rotulo, dica, children }: { id: string; rotulo: string; dica?: string; children: ReactNode }) {
  return (
    <div className="text-sm">
      <Label htmlFor={id} className="mb-1 block">
        {rotulo}
      </Label>
      {children}
      {dica && <span className="mt-1 block text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

/** Uma nota curta sob a lista que veio incompleta. */
const Nota = ({ children }: { children: ReactNode }) => <p className="mt-1 text-xs text-amber-900">{children}</p>;

/**
 * Entrada, limite e reserva da live. A entrada é qualquer uma do vMix (SRT, a placa SDI...), com o tipo ao lado, menos as
 * três fixas do playout (Rede Minas, contingência, tela de segurança), que se acham pelo número **e** pelo título (a lista
 * dos inputs é lida uma vez e a dos fixos a cada 5 s: se o vMix mudou no meio, um input de verdade não some); sem a
 * resposta dos fixos nenhuma é tirada. A do item fica na lista mesmo que seja uma fixa, ou que o vMix não a tenha (ou não
 * responda).
 */
function CamposDaLive({ f, data, mudar }: { f: ItemFormulario; data: string; mudar: Mudar }) {
  const id = useId();
  const inputs = useInputsDoVmix();
  const fixos = useInputsFixos();
  const doVmix = inputs.data ?? [];
  const ehFixa = (input: InputDoVmix) =>
    (fixos.data ?? []).some((fixo) => fixo.numero === input.numero && fixo.titulo === input.titulo);
  const mostrados = doVmix.filter((input) => !ehFixa(input)).sort((a, b) => a.numero - b.numero);
  // O item pode chamar o input pelo título, pela key ou pelo número, como o playout aceita.
  const vmixTem = doVmix.some((i) => i.titulo === f.input || i.key === f.input || String(i.numero) === f.input);
  const atualFora = f.input !== '' && !mostrados.some((i) => i.titulo === f.input);

  return (
    <div className="grid grid-cols-2 gap-4">
      <Campo id={`${id}-input`} rotulo="Entrada do vMix" dica="Uma entrada SRT ou SDI do vMix.">
        <select
          id={`${id}-input`}
          className={cn(CLASSE_DA_LISTA, 'w-full')}
          value={f.input}
          onChange={(e) => mudar({ input: e.target.value })}
        >
          <option value="">— escolha a entrada —</option>
          {mostrados.map((input) => (
            <option key={input.key} value={input.titulo}>
              {`${input.titulo} (${input.tipo})`}
            </option>
          ))}
          {atualFora && (
            <option value={f.input}>{inputs.isSuccess && !vmixTem ? `${f.input} (não está no vMix)` : f.input}</option>
          )}
        </select>
        {inputs.isError && <Nota>vMix não respondeu; a lista mostra só a entrada que o item já tem.</Nota>}
      </Campo>
      <Campo id={`${id}-limite`} rotulo="Horário limite" dica="A live sai do ar neste horário, mesmo com sinal.">
        <Input
          id={`${id}-limite`}
          className="tabular-nums"
          placeholder="HH:MM"
          value={f.limite}
          onChange={(e) => mudar({ limite: e.target.value })}
        />
      </Campo>
      <div className="col-span-2">
        <CampoOrigem
          rotulo="Programa reserva (entra se o sinal não vier)"
          permitirNenhuma
          origem={f.reserva}
          data={data}
          onMudar={(reserva) => mudar({ reserva })}
        />
      </div>
    </div>
  );
}

/**
 * Pular no começo e cortar no fim do vídeo gravado. Com a duração do arquivo conhecida (a prévia da origem; é a mesma
 * consulta do "Hoje entraria", sem pedido a mais) e algum corte, mostra quanto vai ao ar; se os cortes comem o vídeo
 * inteiro, só avisa (salvar continua livre: a API confere ao armar).
 */
function CamposDeCorte({ f, data, mudar }: { f: ItemFormulario; data: string; mudar: Mudar }) {
  const id = useId();
  const duracaoMs = usePreviaAtrasada(f.origem, data).data?.duracaoMs ?? null;
  const inicioMs = lerCorte(f.pularInicio);
  const fimMs = lerCorte(f.cortarFim);
  const cortadoMs = inicioMs === null || fimMs === null ? 0 : inicioMs + fimMs;

  return (
    <div className="mt-3 grid grid-cols-2 gap-4">
      <Campo id={`${id}-pular`} rotulo="Pular no começo" dica="Vazio: sem corte.">
        <Input
          id={`${id}-pular`}
          className="tabular-nums"
          placeholder="mm:ss"
          value={f.pularInicio}
          onChange={(e) => mudar({ pularInicio: e.target.value })}
        />
      </Campo>
      <Campo id={`${id}-cortar`} rotulo="Cortar no fim" dica="Vazio: sem corte.">
        <Input
          id={`${id}-cortar`}
          className="tabular-nums"
          placeholder="mm:ss"
          value={f.cortarFim}
          onChange={(e) => mudar({ cortarFim: e.target.value })}
        />
      </Campo>
      {duracaoMs !== null && cortadoMs > 0 && (
        <div className="col-span-2">
          {cortadoMs < duracaoMs ? (
            <span className="text-xs text-muted-foreground">
              {`No ar: ${restante(duracaoMs - cortadoMs)} (arquivo: ${restante(duracaoMs)})`}
            </span>
          ) : (
            <Nota>Os cortes são maiores que o vídeo.</Nota>
          )}
        </div>
      )}
    </div>
  );
}

/** As linhas de GC: o GC do NTV-GC (inativos desabilitados), a referência, o deslocamento e a duração. */
function GcsDoItem({ gcs, mudar }: { gcs: GcFormulario[]; mudar: Mudar }) {
  const lista = useGcs();
  const doNtvGc = lista.data ?? [];
  const mudarGc = (i: number, mudanca: Partial<GcFormulario>) =>
    mudar({ gcs: gcs.map((gc, j) => (j === i ? { ...gc, ...mudanca } : gc)) });

  return (
    <>
      <div className="mb-2 flex items-center">
        <div className="text-sm font-medium">GCs</div>
        <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => mudar({ gcs: [...gcs, novoGc()] })}>
          + GC
        </Button>
      </div>
      {lista.isError && <Nota>NTV-GC não respondeu; a lista mostra só os GCs que o item já tem.</Nota>}
      {gcs.length === 0 && <div className="text-sm text-muted-foreground">Nenhum GC.</div>}
      {gcs.map((gc, i) => (
        <div key={gc.chave} className="mb-2 flex items-center gap-2 text-sm">
          <select
            aria-label="GC"
            className={cn(CLASSE_DA_LISTA, 'w-56')}
            value={gc.gcPadraoId}
            onChange={(e) => mudarGc(i, { gcPadraoId: e.target.value })}
          >
            <option value="">— GC do NTV-GC —</option>
            {doNtvGc.map((x) => (
              <option key={x.id} value={x.id} disabled={!x.ativo}>
                {x.nome ?? x.id}
                {x.ativo ? '' : ' (inativo)'}
              </option>
            ))}
            {gc.gcPadraoId !== '' && !doNtvGc.some((x) => x.id === gc.gcPadraoId) && (
              <option value={gc.gcPadraoId}>
                {lista.isSuccess ? `${gc.gcPadraoId} (não está no NTV-GC)` : gc.gcPadraoId}
              </option>
            )}
          </select>
          <select
            aria-label="Referência do GC"
            className={cn(CLASSE_DA_LISTA, 'w-40')}
            value={gc.referencia}
            onChange={(e) => mudarGc(i, { referencia: e.target.value as GcFormulario['referencia'] })}
          >
            <option value="inicio">depois do início (+)</option>
            <option value="fim">antes do fim (−)</option>
          </select>
          <Input
            aria-label="Deslocamento do GC"
            className="w-24 tabular-nums"
            placeholder="HH:MM:SS"
            value={gc.deslocamento}
            onChange={(e) => mudarGc(i, { deslocamento: e.target.value })}
          />
          <span>por</span>
          <Input
            aria-label="Duração do GC (s)"
            type="number"
            min="1"
            className="w-20"
            value={gc.duracao}
            onChange={(e) => mudarGc(i, { duracao: e.target.value })}
          />
          <span>s</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Tirar o GC"
            onClick={() => mudar({ gcs: gcs.filter((_, j) => j !== i) })}
          >
            ✕
          </Button>
        </div>
      ))}
    </>
  );
}

/**
 * O diálogo de um item da grade (o mesmo no modelo e na grade de uma data): `inicial` `null` é item novo, que começa
 * com o `inicioPadrao` (padrão: em seguida; o primeiro item do dia, que precisa de horário, vem com 'fixo'). **Salvar**
 * confere o preenchimento (o problema fica no diálogo) e chama `onSalvar`; se ela rejeitar (a API recusou), as mensagens
 * ficam no diálogo, que não fecha; se der certo, fecha (`onFechar`). `data` é a da prévia "hoje entraria".
 */
export function DialogoItem({
  titulo,
  inicial,
  inicioPadrao,
  data,
  onSalvar,
  onFechar,
}: {
  titulo: string;
  inicial: ItemModelo | null;
  /** Só para o item novo (`inicial` `null`). */
  inicioPadrao?: 'fixo' | 'emSeguida';
  data: string;
  onSalvar: (item: ItemModelo) => Promise<void>;
  onFechar: () => void;
}) {
  const id = useId();
  const [f, setF] = useState<ItemFormulario>(() => doItem(inicial, inicioPadrao));
  const [erros, setErros] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);
  const mudar: Mudar = (mudanca) => setF((antes) => ({ ...antes, ...mudanca }));
  /** Com o nome vazio, a Rede Minas já vem com o nome dela; o que o operador digitou fica. */
  const escolherRedeMinas = () =>
    mudar(f.nome.trim() === '' ? { tipo: 'rede', nome: NOME_DA_REDE_MINAS } : { tipo: 'rede' });

  const salvar = async () => {
    const problema = validarItem(f);
    if (problema !== null) {
      setErros([problema]);
      return;
    }
    setErros([]);
    setSalvando(true);
    try {
      await onSalvar(paraItem(f));
    } catch (erro) {
      setErros(mensagensDoErro(erro));
      return;
    } finally {
      setSalvando(false);
    }
    onFechar();
  };

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-w-3xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Campo id={`${id}-nome`} rotulo="Nome">
            <Input id={`${id}-nome`} value={f.nome} onChange={(e) => mudar({ nome: e.target.value })} />
          </Campo>
          <div className="text-sm">
            <div className="mb-1 font-medium">Tipo</div>
            <div className="flex gap-4 py-1.5">
              <Opcao name={`${id}-tipo`} checked={f.tipo === 'gravado'} onChange={() => mudar({ tipo: 'gravado' })}>
                Vídeo gravado
              </Opcao>
              <Opcao name={`${id}-tipo`} checked={f.tipo === 'live'} onChange={() => mudar({ tipo: 'live' })}>
                Ao vivo
              </Opcao>
              <Opcao name={`${id}-tipo`} checked={f.tipo === 'rede'} onChange={escolherRedeMinas}>
                Rede Minas
              </Opcao>
            </div>
          </div>
          <div className="text-sm">
            <div className="mb-1 font-medium">Início</div>
            <div className="flex h-9 items-center gap-4">
              <Opcao name={`${id}-inicio`} checked={f.inicio === 'fixo'} onChange={() => mudar({ inicio: 'fixo' })}>
                Horário fixo
              </Opcao>
              {f.inicio === 'fixo' && (
                <Input
                  aria-label="Horário de início"
                  className="w-28 tabular-nums"
                  placeholder="HH:MM"
                  value={f.horario}
                  onChange={(e) => mudar({ horario: e.target.value })}
                />
              )}
              <Opcao name={`${id}-inicio`} checked={f.inicio === 'emSeguida'} onChange={() => mudar({ inicio: 'emSeguida' })}>
                Em seguida
              </Opcao>
            </div>
          </div>
          <Campo id={`${id}-transicao`} rotulo="Transição de entrada">
            <div className="flex items-center gap-3">
              <select
                id={`${id}-transicao`}
                className={cn(CLASSE_DA_LISTA, 'w-40')}
                value={f.transicao}
                onChange={(e) => mudar({ transicao: e.target.value as Transicao['tipo'] })}
              >
                <option value="corte">Corte seco</option>
                <option value="fade">Fade</option>
                <option value="stinger">Vinheta (stinger)</option>
              </select>
              {f.transicao === 'fade' && (
                <>
                  <Input
                    aria-label="Duração do fade (s)"
                    type="number"
                    step="0.5"
                    min="0.5"
                    className="w-20"
                    value={f.fade}
                    onChange={(e) => mudar({ fade: e.target.value })}
                  />
                  s
                </>
              )}
              {f.transicao === 'stinger' && (
                <select
                  aria-label="Stinger"
                  className={cn(CLASSE_DA_LISTA, 'w-28')}
                  value={f.stinger}
                  onChange={(e) => mudar({ stinger: Number(e.target.value) as ItemFormulario['stinger'] })}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      Stinger {n}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </Campo>

          <div className="col-span-2 border-t border-border pt-4">
            {f.tipo === 'gravado' && (
              <>
                <CampoOrigem
                  rotulo="Vídeo"
                  origem={f.origem}
                  data={data}
                  onMudar={(origem) => origem !== null && mudar({ origem })}
                />
                <CamposDeCorte f={f} data={data} mudar={mudar} />
              </>
            )}
            {f.tipo === 'live' && <CamposDaLive f={f} data={data} mudar={mudar} />}
            {f.tipo === 'rede' && (
              <p className="text-sm text-muted-foreground">
                A Rede Minas fica no ar até o próximo item com horário fixo. Se for o último item, a grade acaba nele.
              </p>
            )}
          </div>

          {/* A Rede Minas não grava nem tem GC (a API recusa os dois). */}
          {f.tipo !== 'rede' && (
            <>
              <div className="col-span-2 border-t border-border pt-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={f.gravar}
                    onChange={(e) => mudar({ gravar: e.target.checked })}
                  />
                  Gravar este item (o vMix grava a saída do programa enquanto ele está no ar)
                </label>
              </div>

              <div className="col-span-2 border-t border-border pt-4">
                <GcsDoItem gcs={f.gcs} mudar={mudar} />
              </div>
            </>
          )}
        </div>

        {erros.length > 0 && (
          <div role="alert" className="mt-4 space-y-1 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {erros.map((erro) => (
              <p key={erro}>{erro}</p>
            ))}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={salvando} onClick={() => void salvar()}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
