import { describe, expect, it } from 'vitest';
import type { ArquivoPrevisto, ItemModelo, ItemPrevisto } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { selosDoItem } from './selos';

const DATA = '2026-12-12';

const GRAVADO: ItemModelo = {
  id: 'a',
  nome: 'A',
  tipo: 'gravado',
  inicio: { tipo: 'emSeguida' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P' },
  gcs: [],
};

const LIVE: ItemModelo = {
  id: 'culto',
  nome: 'Culto',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '19:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  input: 'SRT-9',
  limite: '21:00:00',
  reserva: null,
  gcs: [],
};

const ARQ: ArquivoPrevisto = {
  caminho: 'D:\\P\\ep1.mp4',
  modificadoEm: instante('2026-12-01', '08:00:00'),
  tamanho: 1000,
  duracaoMs: 30 * 60_000,
  antigo: false,
};

const PREV: ItemPrevisto = {
  itemId: 'a',
  inicio: instante(DATA, '10:30:00'),
  fim: instante(DATA, '11:10:00'),
  desfecho: 'cortadoPorFixo',
  arquivo: ARQ,
  reserva: null,
};

describe('selosDoItem', () => {
  it('problema, antigo, conflito, gravar e exceção', () => {
    expect(
      selosDoItem({
        item: { ...GRAVADO, gravar: true },
        previsto: { ...PREV, arquivo: { ...ARQ, antigo: true } },
        problemas: ['a pasta "D:\\P" não tem nenhum vídeo'],
        conflito: '"A" passa das 11:00 em 10 min',
        excecao: 'incluido',
      }).map((s) => s.texto),
    ).toEqual([
      '✕ a pasta "D:\\P" não tem nenhum vídeo: será pulado',
      '⚠ episódio com mais de 7 dias: pode ser repetido',
      '⚠ "A" passa das 11:00 em 10 min',
      '● gravar',
      'incluído só nesta data',
    ]);
  });

  it('as cores: problema e gravar vermelhos, antigo e conflito âmbar, exceção laranja', () => {
    expect(
      selosDoItem({
        item: { ...GRAVADO, gravar: true },
        previsto: { ...PREV, arquivo: { ...ARQ, antigo: true } },
        problemas: ['x'],
        conflito: 'y',
        excecao: 'alterado',
      }),
    ).toEqual([
      { cor: 'vermelho', texto: '✕ x: será pulado' },
      { cor: 'ambar', texto: '⚠ episódio com mais de 7 dias: pode ser repetido' },
      { cor: 'ambar', texto: '⚠ y' },
      { cor: 'vermelho', texto: '● gravar' },
      { cor: 'laranja', texto: 'alterado só nesta data' },
    ]);
  });

  it('o problema da live não diz "será pulado": a live tem a contingência e a reserva', () => {
    expect(
      selosDoItem({
        item: LIVE,
        problemas: ['o vMix não tem o input "SRT-9"', 'reserva: a pasta "E:\\R" não existe'],
        conflito: null,
      }).map((s) => s.texto),
    ).toEqual(['✕ o vMix não tem o input "SRT-9"', '✕ reserva: a pasta "E:\\R" não existe']);
  });

  it('nada a dizer: nenhum selo (sem plano, episódio recente, sem conflito, sem gravar, sem exceção)', () => {
    expect(selosDoItem({ item: GRAVADO, problemas: [], conflito: null })).toEqual([]);
    expect(selosDoItem({ item: GRAVADO, previsto: PREV, problemas: [], conflito: null })).toEqual([]);
    expect(selosDoItem({ item: GRAVADO, previsto: { ...PREV, arquivo: null }, problemas: [], conflito: null })).toEqual([]);
  });
});
