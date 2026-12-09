import type { ResultadoConferencia } from '@/api/tipos';

/** A última conferência que a tela pediu para uma data, e quando ela rodou. */
export interface ConferenciaGuardada {
  resultado: ResultadoConferencia;
  em: number;
}

const chave = (data: string): string => `playout-conferencia-${data}`;

const listaDeTextos = (valor: unknown): boolean => Array.isArray(valor) && valor.every((v) => typeof v === 'string');

/** O que veio do navegador tem a cara de uma conferência guardada desta data? */
function ehDaData(valor: unknown, data: string): valor is ConferenciaGuardada {
  if (typeof valor !== 'object' || valor === null) return false;
  const { resultado, em } = valor as Partial<ConferenciaGuardada>;
  return (
    typeof em === 'number' &&
    typeof resultado === 'object' &&
    resultado !== null &&
    resultado.data === data &&
    typeof resultado.em === 'number' &&
    listaDeTextos(resultado.problemas) &&
    listaDeTextos(resultado.observacoes)
  );
}

/**
 * Guarda no navegador (`localStorage`, chave `playout-conferencia-<data>`) a conferência da data, feita em `em`: a tela a
 * mostra de novo quando a data é aberta outra vez. Uma por data; a nova troca a anterior. Se o navegador não deixa
 * guardar (cota, modo privado), a conferência só não fica para a próxima vez.
 */
export function guardarConferencia(data: string, resultado: ResultadoConferencia, em: number): void {
  try {
    localStorage.setItem(chave(data), JSON.stringify({ resultado, em } satisfies ConferenciaGuardada));
  } catch {
    // Sem onde guardar: a tela mostra o resultado agora e não o terá depois.
  }
}

/** A última conferência guardada da data; `null` se não há (ou se o que está guardado não é uma conferência dela). */
export function lerConferencia(data: string): ConferenciaGuardada | null {
  try {
    const texto = localStorage.getItem(chave(data));
    if (texto === null) return null;
    const valor: unknown = JSON.parse(texto);
    return ehDaData(valor, data) ? valor : null;
  } catch {
    return null;
  }
}
