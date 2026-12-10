import type { EstadoDoVigia } from '@/api/tipos';
import { horaDe } from '@/lib/tempo';

/** O que a faixa diz de cada falta do vMix; `ok` não diz nada. */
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
  }
}

/** A faixa vermelha do vigia: aparece enquanto o vMix está em falta durante a grade, e some quando ele volta. */
export function FaixaDoVmix({ vmix }: { vmix: EstadoDoVigia | null }) {
  const texto = vmix === null ? null : textoDoVmix(vmix);
  if (texto === null) return null;
  return (
    <div role="alert" className="mb-4 rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
      {texto}
    </div>
  );
}
