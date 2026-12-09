import { Button } from '@/componentes/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/componentes/ui/dialog';

/**
 * Pergunta antes de uma ação que mexe no ar ou apaga algo. `onSim` confirma; `onNao` cancela (o botão, o Esc, o X ou um
 * clique fora). `perigo` pinta o botão de vermelho. O `texto` respeita as quebras de linha.
 */
export function Confirmar({
  titulo,
  texto,
  botao = 'Confirmar',
  perigo = false,
  onSim,
  onNao,
}: {
  titulo: string;
  texto: string;
  botao?: string;
  perigo?: boolean;
  onSim: () => void;
  onNao: () => void;
}) {
  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onNao()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>
            <span className="whitespace-pre-line text-foreground">{texto}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="outline" onClick={onNao}>
            Cancelar
          </Button>
          <Button variant={perigo ? 'destructive' : 'default'} onClick={onSim}>
            {botao}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
