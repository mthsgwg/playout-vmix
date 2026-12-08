import { acharInput, EstadoVmix } from './estado-vmix';

/** O começo do título dos inputs que o playout cria e apaga (`PO·<chave>·<hash8>`). */
export const PREFIXO_DO_PLAYOUT = 'PO·';

/** Os inputs do vMix, um por linha, como `número "título"` (o título aparece como está, com os espaços dobrados). */
export function listarInputs(estado: EstadoVmix): string {
  return estado.inputs.map((i) => `  ${i.number} "${i.title}"`).join('\n');
}

/** Os inputs do vMix para uma mensagem ao operador: a lista de `listarInputs`, com uma linha antes. */
export const tabelaDeInputs = (estado: EstadoVmix): string =>
  estado.inputs.length === 0
    ? 'O vMix não tem nenhum input.'
    : `Os inputs que existem no vMix (número "título"):\n${listarInputs(estado)}`;

/** A key do input, ou o motivo de não servir (numa linha só). */
export function procurar(estado: EstadoVmix, ref: string): { key: string } | { problema: string } {
  const input = acharInput(estado, ref);
  if (!input) return { problema: `não achei o input "${ref}" no vMix` };
  // O playout apaga como sobra todo input `PO·` que não carregou: um input fixo com esse título sumiria.
  if (input.title.startsWith(PREFIXO_DO_PLAYOUT)) {
    return {
      problema: `o input ${input.number} "${input.title}" tem título começando por "${PREFIXO_DO_PLAYOUT}", que é só dos inputs que o playout cria e apaga; renomeie-o no vMix`,
    };
  }
  return { key: input.key };
}

/**
 * A key do input que `ref` (número, key ou título, sem diferença de maiúsculas e espaços repetidos) designa. Não achou:
 * erro que lista `número "título"` de todos os inputs do vMix, como o spike S1.
 */
export function resolverInput(estado: EstadoVmix, ref: string): string {
  const achado = procurar(estado, ref);
  if ('problema' in achado) throw new Error(`${achado.problema}.\n${tabelaDeInputs(estado)}`);
  return achado.key;
}
