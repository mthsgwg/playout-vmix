import { afterEach, describe, expect, it } from 'vitest';
import type { ResultadoConferencia } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { guardarConferencia, lerConferencia } from './conferencias';

const EM = instante('2026-12-10', '12:00:00');

const RESULTADO: ResultadoConferencia = {
  data: '2026-12-12',
  em: EM,
  problemas: ['a grade não está armada'],
  observacoes: ['"Missa": o episódio ep1.mp4 é de 01/12 e pode ser repetido'],
};

afterEach(() => {
  localStorage.clear();
});

describe('conferências guardadas no navegador', () => {
  it('guarda por data e lê de volta, com a hora', () => {
    guardarConferencia('2026-12-12', RESULTADO, EM);
    expect(localStorage.getItem('playout-conferencia-2026-12-12')).not.toBeNull();
    expect(lerConferencia('2026-12-12')).toEqual({ resultado: RESULTADO, em: EM });
    expect(lerConferencia('2026-12-19')).toBeNull();
  });

  it('a conferência nova da data troca a anterior', () => {
    guardarConferencia('2026-12-12', RESULTADO, EM);
    const nova = { ...RESULTADO, em: EM + 60_000, problemas: [] };
    guardarConferencia('2026-12-12', nova, EM + 60_000);
    expect(lerConferencia('2026-12-12')).toEqual({ resultado: nova, em: EM + 60_000 });
  });

  it('o que não é uma conferência guardada é ignorado', () => {
    localStorage.setItem('playout-conferencia-2026-12-12', '{ não é json');
    expect(lerConferencia('2026-12-12')).toBeNull();
    localStorage.setItem('playout-conferencia-2026-12-12', JSON.stringify({ em: EM, resultado: { data: '2026-12-12' } }));
    expect(lerConferencia('2026-12-12')).toBeNull();
    // A de outra data, guardada na chave errada, não vale para esta.
    localStorage.setItem('playout-conferencia-2026-12-12', JSON.stringify({ em: EM, resultado: { ...RESULTADO, data: '2026-12-19' } }));
    expect(lerConferencia('2026-12-12')).toBeNull();
  });
});
