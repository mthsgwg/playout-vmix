import type { EstadoDaCentralNaTela, EstadoDeUmServico } from '@/api/tipos';
import { useServicos } from '@/api/consultas';
import { cn } from '@/lib/utils';

/** Verde (ok), vermelho (com problema) ou cinza (não se sabe). */
export function Ponto({ ok }: { ok: boolean | null }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block h-2 w-2 shrink-0 rounded-full', ok === null ? 'bg-gray-400' : ok ? 'bg-green-500' : 'bg-red-500')}
    />
  );
}

function Servico({ nome, estado }: { nome: string; estado: EstadoDeUmServico }) {
  return (
    <span className="flex items-center gap-1.5" title={estado.motivo ?? undefined}>
      <Ponto ok={estado.ok} /> {nome} {estado.ok ? 'ok' : 'sem resposta'}
    </span>
  );
}

/**
 * A central de avisos, sempre à vista: verde (ok), vermelho (chave recusada, monitor não cadastrado, sem resposta) ou
 * cinza (desligada, aguardando), com o texto dito pelo serviço e o que fazer ao passar o mouse.
 */
function Avisos({ estado }: { estado: EstadoDaCentralNaTela }) {
  return (
    <span className="flex items-center gap-1.5" title={estado.motivo ?? undefined}>
      <Ponto ok={estado.ok} /> Avisos {estado.texto}
    </span>
  );
}

/** vMix, NTV-GC e a central de avisos, com o motivo ao passar o mouse; a API pergunta a cada 5 s. */
export function EstadoDosServicos() {
  const { data } = useServicos();
  if (data === undefined) return null;
  return (
    <div className="ml-auto flex gap-4 text-sm">
      <Servico nome="vMix" estado={data.vmix} />
      <Servico nome="NTV-GC" estado={data.ntvGc} />
      <Avisos estado={data.avisos} />
    </div>
  );
}
