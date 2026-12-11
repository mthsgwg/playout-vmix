import type { EstadoDoVigia } from '@/api/tipos';
import { horaDe } from '@/lib/tempo';

/** O que a faixa diz de cada falta do vMix; `ok` não diz nada, nem uma situação que estas telas não conhecem. */
function textoDoVmix({ situacao, desde, tentativas }: EstadoDoVigia): string | null {
  switch (situacao) {
    case 'ok':
      return null;
    case 'semResposta':
      return `vMix sem resposta desde ${horaDe(desde)}`;
    case 'esperandoLogin':
      return `Esperando o usuário do vMix entrar (desde ${horaDe(desde)})`;
    case 'abrindo':
      return 'O vMix está abrindo';
    case 'reabrindo':
      return `Reabrindo o vMix (tentativa ${tentativas})`;
    case 'naoReabriu':
      return `O vMix não reabriu: tentando a cada 2 min (${tentativas} tentativas)`;
    default:
      return null;
  }
}

/**
 * A faixa vermelha do vigia: aparece enquanto o vMix está em falta durante a grade, e some quando ele volta. Um serviço
 * de outra versão (as telas não recarregadas depois de atualizar) pode não mandar o `vmix`, ou mandar uma situação nova:
 * sem faixa, e não uma vazia.
 */
export function FaixaDoVmix({ vmix }: { vmix: EstadoDoVigia | null | undefined }) {
  const texto = vmix == null ? null : textoDoVmix(vmix);
  if (!texto) return null;
  return (
    <div role="alert" className="mb-4 rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
      {texto}
    </div>
  );
}
