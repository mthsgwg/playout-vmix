import { Button } from '@/componentes/ui/button';
import { cn } from '@/lib/utils';

/** A caixa do Armar: a recusa (os problemas da API) ou os conflitos da grade que armou. */
export interface AvisoDoArmar {
  tipo: 'recusa' | 'conflitos';
  textos: string[];
}

/**
 * A recusa do Armar (vermelha) ou os conflitos da grade que armou (âmbar), até a próxima mudança ou fechar. O
 * Continuar a grade mostra a recusa dele na mesma caixa (`acao` 'continuar').
 */
export function CaixaDoArmar({
  aviso,
  acao = 'armar',
  onFechar,
}: {
  aviso: AvisoDoArmar;
  acao?: 'armar' | 'continuar';
  onFechar: () => void;
}) {
  const recusa = aviso.tipo === 'recusa';
  return (
    <div
      role={recusa ? 'alert' : 'status'}
      className={cn(
        'mb-4 rounded border px-3 py-2 text-sm',
        recusa ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="font-semibold">{recusa ? `Não dá para ${acao}` : 'Grade armada, com avisos'}</span>
        <Button variant="ghost" size="sm" className="ml-auto h-6" aria-label="Fechar o aviso" onClick={onFechar}>
          ✕
        </Button>
      </div>
      <div>{recusa ? 'Resolva antes:' : 'Os vídeos foram fixados (congelados). Avisos:'}</div>
      <ul className="mt-1 list-disc pl-5">
        {aviso.textos.map((texto, i) => (
          <li key={i}>{texto}</li>
        ))}
      </ul>
    </div>
  );
}
