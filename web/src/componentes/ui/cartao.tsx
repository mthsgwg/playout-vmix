import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Um bloco da tela: borda, cabeçalho opcional (título à esquerda, `acoes` à direita) e o conteúdo. */
export function Cartao({
  titulo,
  acoes,
  className,
  children,
}: {
  titulo?: ReactNode;
  acoes?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('rounded-lg border border-border bg-card', className)}>
      {titulo && (
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <div className="font-semibold">{titulo}</div>
          {acoes && <div className="ml-auto flex gap-2">{acoes}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </div>
  );
}
