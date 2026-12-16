import { describe, expect, it } from 'vitest';
import type { SituacaoNoAr } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { horarioDoTrecho, indiceNoAr, progresso, textoDaFase, tituloDoTrecho } from './situacao';

const HOJE = '2026-12-12';
const t = (horario: string): number => instante(HOJE, horario);

type Trecho = NonNullable<SituacaoNoAr['atual']>;

const ATUAL: Trecho = { itemId: 'missa', nome: 'Missa', fonte: 'gravado', inicio: t('10:00'), fim: t('10:30') };

const BASE: SituacaoNoAr = {
  agora: t('10:10'),
  fase: 'noAr',
  data: HOJE,
  inicioDaGrade: t('10:00'),
  fimDaGrade: t('12:00'),
  manual: false,
  manualDesde: null,
  noAr: 'Missa no ar',
  atual: ATUAL,
  proximo: null,
  lista: [],
  sinais: [],
  gravando: null,
  gcsNoAr: [],
  vmix: null,
};

describe('textoDaFase', () => {
  it('antes, preparo e encerrada dizem a hora; noAr e semGrade não têm texto', () => {
    expect(textoDaFase({ ...BASE, fase: 'antes', inicioDaGrade: t('10:00') })).toBe('a grade começa às 10:00');
    expect(textoDaFase({ ...BASE, fase: 'preparo', inicioDaGrade: t('10:00') })).toBe('preparando: primeiro item às 10:00');
    expect(textoDaFase({ ...BASE, fase: 'encerrada', fimDaGrade: t('12:00') })).toBe('grade encerrada às 12:00');
    expect(textoDaFase({ ...BASE, fase: 'noAr' })).toBeNull();
    expect(textoDaFase({ ...BASE, fase: 'semGrade', data: null, inicioDaGrade: null, fimDaGrade: null })).toBeNull();
  });

  it('a hora é a de Brasília, em HH:MM', () => {
    expect(textoDaFase({ ...BASE, fase: 'antes', inicioDaGrade: t('09:05:40') })).toBe('a grade começa às 09:05');
  });
});

describe('progresso', () => {
  it('a fração do trecho atual que já passou', () => {
    expect(progresso({ ...BASE, agora: t('10:15'), atual: { ...ATUAL, inicio: t('10:00'), fim: t('10:30') } })).toBeCloseTo(0.5);
    expect(progresso({ ...BASE, agora: t('10:00'), atual: ATUAL })).toBe(0);
  });

  it('fica entre 0 e 1', () => {
    expect(progresso({ ...BASE, agora: t('09:59'), atual: ATUAL })).toBe(0);
    expect(progresso({ ...BASE, agora: t('10:31'), atual: ATUAL })).toBe(1);
  });

  it('sem trecho com início e fim: null', () => {
    expect(progresso({ ...BASE, atual: null })).toBeNull();
    expect(progresso({ ...BASE, atual: { ...ATUAL, inicio: null } })).toBeNull();
    expect(progresso({ ...BASE, atual: { ...ATUAL, fim: null } })).toBeNull();
    expect(progresso({ ...BASE, atual: { ...ATUAL, inicio: t('10:00'), fim: t('10:00') } })).toBeNull();
  });
});

describe('tituloDoTrecho', () => {
  it('o item pelo nome; reserva, contingência e Rede Minas por extenso', () => {
    expect(tituloDoTrecho(ATUAL)).toBe('Missa');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'live', nome: 'Culto' })).toBe('Culto');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'reserva', nome: 'Culto' })).toBe('Reserva de Culto');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'contingencia', itemId: null, nome: null })).toBe('Contingência');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'contingencia', itemId: 'culto', nome: 'Culto' })).toBe('Contingência (Culto sem sinal)');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'redeMinas', itemId: null, nome: null })).toBe('Rede Minas');
    expect(tituloDoTrecho({ ...ATUAL, fonte: 'redeMinas', itemId: 'r1', nome: 'Rede Minas da tarde' })).toBe('Rede Minas da tarde');
  });
});

describe('horarioDoTrecho', () => {
  it('início → fim; a ponta aberta do dia vira "até" ou "desde"', () => {
    expect(horarioDoTrecho(ATUAL)).toBe('10:00 → 10:30');
    expect(horarioDoTrecho({ ...ATUAL, inicio: null })).toBe('até 10:30');
    expect(horarioDoTrecho({ ...ATUAL, fim: null })).toBe('desde 10:00');
    expect(horarioDoTrecho({ ...ATUAL, inicio: null, fim: null })).toBeNull();
  });
});

describe('indiceNoAr', () => {
  const lista: SituacaoNoAr['lista'] = [
    { tipo: 'item', itemId: 'missa', nome: 'Missa', inicio: t('10:00'), fim: t('10:30'), desfecho: 'ok', conflito: null },
    // A contingência que segura a live esperando o sinal vem antes dela, no mesmo início.
    { tipo: 'contingencia', itemId: null, nome: null, inicio: t('10:30'), fim: t('10:31'), desfecho: null, conflito: null },
    { tipo: 'item', itemId: 'culto', nome: 'Culto', inicio: t('10:30'), fim: t('11:30'), desfecho: 'ok', conflito: null },
  ];

  it('a linha do trecho que está no ar', () => {
    expect(indiceNoAr({ ...BASE, lista, agora: t('10:10') })).toBe(0);
  });

  it('live esperando o sinal: a contingência, não a live, mesmo com as duas cobrindo agora', () => {
    const atual: Trecho = { itemId: 'culto', nome: 'Culto', fonte: 'contingencia', inicio: t('10:30'), fim: t('10:31') };
    expect(indiceNoAr({ ...BASE, lista, agora: t('10:30:20'), atual })).toBe(1);
  });

  it('a live com sinal (ou a reserva dela): a linha da live', () => {
    const live: Trecho = { itemId: 'culto', nome: 'Culto', fonte: 'live', inicio: t('10:31'), fim: t('11:30') };
    expect(indiceNoAr({ ...BASE, lista, agora: t('10:40'), atual: live })).toBe(2);
    expect(indiceNoAr({ ...BASE, lista, agora: t('10:40'), atual: { ...live, fonte: 'reserva' } })).toBe(2);
  });

  it('o item Rede Minas no ar: a linha dele', () => {
    const lista2: SituacaoNoAr['lista'] = [
      ...lista,
      { tipo: 'item', itemId: 'r1', nome: 'Rede Minas', inicio: t('11:30'), fim: t('12:00'), desfecho: 'ok', conflito: null },
    ];
    const rede: Trecho = { itemId: 'r1', nome: 'Rede Minas', fonte: 'redeMinas', inicio: t('11:30'), fim: t('12:00') };
    expect(indiceNoAr({ ...BASE, lista: lista2, agora: t('11:40'), atual: rede })).toBe(3);
  });

  it('Rede Minas fora de um item, ou sem motor: nenhuma', () => {
    const redeMinas: Trecho = { itemId: null, nome: null, fonte: 'redeMinas', inicio: null, fim: t('10:00') };
    expect(indiceNoAr({ ...BASE, lista, agora: t('09:55'), atual: redeMinas })).toBe(-1);
    expect(indiceNoAr({ ...BASE, lista, agora: t('10:10'), atual: null })).toBe(-1);
  });
});
