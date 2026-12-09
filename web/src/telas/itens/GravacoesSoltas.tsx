import { useRef, useState } from 'react';
import type { GravacaoModelo } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { Input } from '@/componentes/ui/input';
import { Selo } from '@/componentes/ui/selo';
import { lerHorario } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { incluir, tirar, trocar } from './editar-lista';

/** O `<select>` com a cara do `Input`. */
const CLASSE_DA_LISTA =
  'h-9 rounded-md border border-border bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

/**
 * Uma gravação: o horário (salvo ao sair do campo ou com Enter, se é um horário) e o comando (salvo na hora). A `nova`
 * (de "+ Gravação") só vai para a API quando ganha um horário; até lá, só existe na tela.
 */
function LinhaDeGravacao({
  inicial,
  nova = false,
  ocupado,
  onSalvar,
  onTirar,
}: {
  inicial: GravacaoModelo;
  nova?: boolean;
  ocupado: boolean;
  onSalvar: (gravacao: GravacaoModelo) => Promise<void>;
  onTirar: () => void;
}) {
  const [texto, setTexto] = useState(inicial.horario);
  const [comando, setComando] = useState(inicial.comando);
  const [invalido, setInvalido] = useState(false);
  // Enter e depois sair do campo não mandam duas vezes.
  const enviando = useRef(false);

  const salvar = async (gravacao: GravacaoModelo) => {
    if (enviando.current) return;
    enviando.current = true;
    try {
      await onSalvar(gravacao);
    } catch {
      // A API recusou (quem chama já avisou): a gravação que existe volta a ser a do servidor; a nova fica para corrigir.
      if (!nova) {
        setTexto(inicial.horario);
        setComando(inicial.comando);
      }
    } finally {
      enviando.current = false;
    }
  };

  const confirmarHorario = () => {
    if (ocupado || (nova && texto.trim() === '')) return;
    const horario = lerHorario(texto);
    setInvalido(horario === null);
    if (horario === null) return;
    if (!nova && horario === inicial.horario) {
      setTexto(horario);
      return;
    }
    void salvar({ horario, comando });
  };

  const mudarComando = (novo: GravacaoModelo['comando']) => {
    setComando(novo);
    if (!nova) void salvar({ horario: inicial.horario, comando: novo });
  };

  return (
    <div className="mb-2 flex items-center gap-2 text-sm">
      <Input
        aria-label="Horário da gravação"
        className="w-28 tabular-nums"
        placeholder="HH:MM"
        value={texto}
        disabled={ocupado}
        autoFocus={nova}
        onChange={(e) => {
          setTexto(e.target.value);
          setInvalido(false);
        }}
        onBlur={confirmarHorario}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmarHorario();
        }}
      />
      <select
        aria-label="Comando da gravação"
        className={cn(CLASSE_DA_LISTA, 'w-40')}
        value={comando}
        disabled={ocupado}
        onChange={(e) => mudarComando(e.target.value as GravacaoModelo['comando'])}
      >
        <option value="iniciar">iniciar gravação</option>
        <option value="parar">parar gravação</option>
      </select>
      {invalido && <Selo cor="vermelho">horário inválido</Selo>}
      <Button
        variant="ghost"
        size="sm"
        aria-label="Tirar a gravação"
        disabled={ocupado}
        // Sem tirar o foco do horário: sair do campo salvaria o que foi digitado antes de tirar.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onTirar}
      >
        ✕
      </Button>
    </div>
  );
}

/**
 * As gravações soltas do dia (iniciar ou parar a gravação do vMix num horário, fora de um item). Cada mudança chama
 * `onMudar` com a lista inteira; ela resolve quando a API aceitou e rejeita quando não (quem chama já avisou o
 * operador). `conflitos` são os do plano que não são de um item (gravação iniciada e nunca parada...). `ocupado`
 * (salvando) desliga tudo.
 */
export function GravacoesSoltas({
  gravacoes,
  conflitos = [],
  ocupado = false,
  onMudar,
}: {
  gravacoes: readonly GravacaoModelo[];
  conflitos?: readonly string[];
  ocupado?: boolean;
  onMudar: (gravacoes: GravacaoModelo[]) => Promise<void>;
}) {
  const [nova, setNova] = useState(false);

  return (
    <Cartao
      titulo="Gravações soltas (iniciar/parar num horário, fora de um item)"
      className="mt-4"
      acoes={
        <Button variant="outline" size="sm" disabled={ocupado || nova} onClick={() => setNova(true)}>
          + Gravação
        </Button>
      }
    >
      {gravacoes.length === 0 && !nova && (
        <div className="text-sm text-muted-foreground">
          Nenhuma. Para gravar um item inteiro, marque "gravar" no próprio item.
        </div>
      )}
      {gravacoes.map((gravacao, i) => (
        <LinhaDeGravacao
          // A linha volta ao que o servidor tem sempre que ele muda.
          key={`${i}-${gravacao.horario}-${gravacao.comando}`}
          inicial={gravacao}
          ocupado={ocupado}
          onSalvar={(mudada) => onMudar(trocar(gravacoes, i, mudada))}
          onTirar={() => void onMudar(tirar(gravacoes, i)).catch(() => {})}
        />
      ))}
      {nova && (
        <LinhaDeGravacao
          nova
          inicial={{ horario: '', comando: 'iniciar' }}
          ocupado={ocupado}
          onSalvar={async (gravacao) => {
            await onMudar(incluir(gravacoes, gravacao));
            setNova(false);
          }}
          onTirar={() => setNova(false)}
        />
      )}
      {conflitos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {conflitos.map((conflito, i) => (
            <Selo key={i} cor="ambar">
              ⚠ {conflito}
            </Selo>
          ))}
        </div>
      )}
    </Cartao>
  );
}
