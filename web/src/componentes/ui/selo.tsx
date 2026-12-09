import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type CorDoSelo = 'vermelho' | 'ambar' | 'laranja' | 'azul' | 'cinza' | 'verde';

const CORES: Record<CorDoSelo, string> = {
  cinza: 'bg-muted text-muted-foreground',
  azul: 'bg-blue-100 text-blue-800',
  verde: 'bg-green-100 text-green-800',
  ambar: 'bg-amber-100 text-amber-900',
  vermelho: 'bg-red-100 text-red-800',
  laranja: 'bg-orange-100 text-orange-900',
};

/** Uma etiqueta curta de estado ("AO VIVO", "armada", "pulado"); `title` explica ao passar o mouse. */
export function Selo({ cor = 'cinza', children, title }: { cor?: CorDoSelo; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium', CORES[cor])}>
      {children}
    </span>
  );
}
