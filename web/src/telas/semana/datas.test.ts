import { describe, expect, it } from 'vitest';
import type { ItemModelo, ModeloDoDia, ResumoDaGrade } from '@/api/tipos';
import { proximasDatas } from './datas';

const MISSA: ItemModelo = {
  id: 'missa',
  nome: 'Missa',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '10:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [],
};

const semModelo = (diaSemana: number): ModeloDoDia => ({ diaSemana, itens: [], gravacoes: [], versao: null });

/** Modelo só no sábado. */
const MODELOS: ModeloDoDia[] = [0, 1, 2, 3, 4, 5, 6].map((dia) =>
  dia === 6 ? { diaSemana: 6, itens: [MISSA], gravacoes: [], versao: 77 } : semModelo(dia),
);

/** Sábado 12/12 armada; terça 15/12 (sem modelo) gerada e não armada. */
const GRADES: ResumoDaGrade[] = [
  { data: '2026-12-12', armada: true, itens: 1, primeiro: '09:30:00' },
  { data: '2026-12-15', armada: false, itens: 2, primeiro: '20:00:00' },
];

describe('proximasDatas', () => {
  it('datas de hoje a 14 dias com modelo ou grade, com o estado', () => {
    // hoje quinta 2026-12-10; hoje + 14 = 2026-12-24: o sábado 26 fica de fora
    expect(proximasDatas('2026-12-10', MODELOS, GRADES).map((d) => [d.data, d.estado])).toEqual([
      ['2026-12-12', 'armada'],
      ['2026-12-15', 'naoArmada'],
      ['2026-12-19', 'naoGerada'],
    ]);
  });

  it('o primeiro horário: o da grade, se há grade; senão o do modelo do dia', () => {
    expect(proximasDatas('2026-12-10', MODELOS, GRADES).map((d) => [d.data, d.primeiro])).toEqual([
      ['2026-12-12', '09:30:00'],
      ['2026-12-15', '20:00:00'],
      ['2026-12-19', '10:00:00'],
    ]);
  });

  it('hoje e o 14º dia entram; a grade sem itens também (ela existe)', () => {
    const grades: ResumoDaGrade[] = [
      { data: '2026-12-10', armada: false, itens: 0, primeiro: null },
      { data: '2026-12-24', armada: true, itens: 1, primeiro: '06:00:00' },
      // Fora do intervalo: não aparece, mesmo que a lista a traga.
      { data: '2026-12-25', armada: true, itens: 1, primeiro: '06:00:00' },
    ];
    expect(proximasDatas('2026-12-10', [semModelo(6)], grades)).toEqual([
      { data: '2026-12-10', estado: 'naoArmada', primeiro: null },
      { data: '2026-12-24', estado: 'armada', primeiro: '06:00:00' },
    ]);
  });

  it('sem modelo com itens e sem grade: nenhuma data', () => {
    expect(proximasDatas('2026-12-10', [0, 1, 2, 3, 4, 5, 6].map(semModelo), [])).toEqual([]);
  });
});
