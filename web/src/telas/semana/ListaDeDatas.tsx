import { Selo } from '@/componentes/ui/selo';
import { DIAS, dataCurta, diaDaSemana } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import type { EstadoDaData, ProximaData } from './datas';

function SeloDoEstado({ estado }: { estado: EstadoDaData }) {
  if (estado === 'armada') return <Selo cor="verde">armada</Selo>;
  if (estado === 'naoArmada') return <Selo cor="ambar">não armada</Selo>;
  return <Selo>não gerada</Selo>;
}

/** A coluna da esquerda: as próximas datas com o estado; a `escolhida` fica marcada. */
export function ListaDeDatas({
  datas,
  escolhida,
  onEscolher,
}: {
  datas: readonly ProximaData[];
  escolhida: string | undefined;
  onEscolher: (data: string) => void;
}) {
  return (
    <>
      <div className="mb-2 text-sm font-medium">Próximas datas</div>
      <nav aria-label="Próximas datas" className="space-y-1">
        {datas.map(({ data, estado }) => (
          <button
            key={data}
            type="button"
            aria-pressed={data === escolhida}
            onClick={() => onEscolher(data)}
            className={cn(
              'w-full rounded border px-3 py-2 text-left text-sm',
              data === escolhida ? 'border-primary bg-blue-50' : 'border-border hover:bg-muted',
            )}
          >
            <div className="font-medium">
              {DIAS[diaDaSemana(data)]} {dataCurta(data)}
            </div>
            <div className="mt-0.5">
              <SeloDoEstado estado={estado} />
            </div>
          </button>
        ))}
      </nav>
      <div className="mt-3 text-xs text-muted-foreground">
        Aparecem as datas cujo dia da semana tem modelo. As que já passaram estão no Registro.
      </div>
    </>
  );
}
