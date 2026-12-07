/**
 * Leitura de JSON de configuração e de grade: cada função confere um campo e, se ele não serve, lança um `Error` cuja
 * mensagem começa pelo caminho do campo (`itens[1].limite: ...`), para quem edita o arquivo achar a linha.
 * Nenhuma mensagem repete o valor recebido, a não ser as de `valorEm`, que os leitores de grade usam (a grade não
 * tem segredo).
 */
export type Objeto = Record<string, unknown>;

export const juntar = (base: string, chave: string): string => (base === '' ? chave : `${base}.${chave}`);

/** O Error de um campo: `<caminho>: <o que há de errado>`. */
export function erroNoCampo(caminho: string, problema: string): Error {
  return new Error(`${caminho === '' ? '(arquivo)' : caminho}: ${problema}`);
}

/** O valor para uma mensagem: texto e número como foram escritos; o resto só pelo tipo. */
export function valorEm(valor: unknown): string {
  if (typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean') return JSON.stringify(valor);
  if (valor === null) return 'null';
  return Array.isArray(valor) ? 'uma lista' : typeof valor === 'object' ? 'um objeto' : 'nada';
}

export function objeto(valor: unknown, caminho: string): Objeto {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    throw erroNoCampo(caminho, `deve ser um objeto { ... }`);
  }
  return valor as Objeto;
}

/** Um campo digitado errado nunca pode ser ignorado em silêncio (um "transicao" torto viraria corte sem avisar). */
export function somenteCampos(o: Objeto, caminho: string, aceitos: readonly string[]): void {
  for (const chave of Object.keys(o)) {
    if (!aceitos.includes(chave)) {
      throw erroNoCampo(juntar(caminho, chave), `campo desconhecido (os aceitos aqui são: ${aceitos.join(', ')})`);
    }
  }
}

export function lista(valor: unknown, caminho: string): unknown[] {
  if (!Array.isArray(valor)) throw erroNoCampo(caminho, 'deve ser uma lista [ ... ]');
  return valor;
}

/** Texto não vazio (sem espaços nas pontas). */
export function texto(valor: unknown, caminho: string): string {
  if (valor === undefined) throw erroNoCampo(caminho, 'obrigatório');
  if (typeof valor !== 'string') throw erroNoCampo(caminho, 'deve ser um texto entre aspas');
  const limpo = valor.trim();
  if (limpo === '') throw erroNoCampo(caminho, 'não pode ficar vazio');
  return limpo;
}

/** Texto não vazio ou número inteiro (`"19"` e `19` valem igual). */
export function textoOuNumero(valor: unknown, caminho: string): string {
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  if (valor !== undefined && typeof valor !== 'string') throw erroNoCampo(caminho, 'deve ser um texto entre aspas ou um número');
  return texto(valor, caminho);
}
