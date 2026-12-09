import { Cartao } from '@/componentes/ui/cartao';
import { quando } from '@/lib/tempo';
import type { ConferenciaGuardada } from './conferencias';

/**
 * A última conferência pedida pela tela para a data: "Conferência: OK" ou "N problema(s)", os problemas em vermelho e
 * as observações em âmbar, com a hora em que rodou.
 */
export function ResultadoDaConferencia({ conferencia }: { conferencia: ConferenciaGuardada }) {
  const { problemas, observacoes } = conferencia.resultado;
  return (
    <Cartao
      className="mb-4"
      titulo={problemas.length > 0 ? `Conferência: ${problemas.length} problema(s)` : 'Conferência: OK'}
      acoes={<span className="text-xs text-muted-foreground">em {quando(conferencia.em)}</span>}
    >
      {problemas.map((problema, i) => (
        <div key={`p${i}`} className="text-sm text-red-700">
          ✕ {problema}
        </div>
      ))}
      {observacoes.map((observacao, i) => (
        <div key={`o${i}`} className="text-sm text-amber-800">
          ⚠ {observacao}
        </div>
      ))}
      {problemas.length === 0 && observacoes.length === 0 && (
        <div className="text-sm text-muted-foreground">Nada a corrigir nem a observar.</div>
      )}
    </Cartao>
  );
}
