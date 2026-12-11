import { instante } from './horarios';
import {
  gravacoesDeTrechosEncerrados,
  inicioDoTrechoAtual,
  itensDeTrechosEncerrados,
  trechoAtual,
  trechosDaGrade,
} from './trechos';
import { GravacaoModelo, ItemDia, Trecho } from './tipos';

const DATA = '2026-12-12';

const item = (id: string, horario: string): ItemDia => ({
  id,
  nome: id.toUpperCase(),
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
  origem: { tipo: 'pasta', caminho: `D:\\P\\${id}` },
  congelado: null,
});

const A = item('a', '08:00:00');
const B = item('b', '12:00:00');
const C = item('c', '16:00:00');

const grade = (trechos: Trecho[] | null, gravacoes: GravacaoModelo[] = []) => ({
  data: DATA,
  itens: [A, B, C],
  gravacoes,
  trechos,
  armada: true,
});

const ABERTO_EM = instante(DATA, '15:20:00');

describe('trechoAtual', () => {
  it('sem trechos, o trecho atual é a grade inteira', () => {
    const g = grade([], [
      { horario: '08:00:00', comando: 'iniciar' },
      { horario: '17:00:00', comando: 'parar' },
    ]);
    expect(trechoAtual(g)).toEqual(g);
  });

  it('com um trecho, só os itens a partir do primeiro dele', () => {
    const g = grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }]);
    expect(trechoAtual(g).itens).toEqual([B, C]);
  });

  it('com dois trechos, vale o último', () => {
    const g = grade([
      { primeiroItemId: 'b', abertoEm: instante(DATA, '11:00:00') },
      { primeiroItemId: 'c', abertoEm: ABERTO_EM },
    ]);
    expect(trechoAtual(g).itens).toEqual([C]);
  });

  it('gravações do trecho: só as marcadas a partir da abertura', () => {
    const iniciarDaManha: GravacaoModelo = { horario: '08:00:00', comando: 'iniciar' };
    const iniciarDaTarde: GravacaoModelo = { horario: '15:58:00', comando: 'iniciar' };
    const parar: GravacaoModelo = { horario: '17:00:00', comando: 'parar' };
    const g = grade([{ primeiroItemId: 'c', abertoEm: ABERTO_EM }], [iniciarDaManha, iniciarDaTarde, parar]);
    expect(trechoAtual(g).gravacoes).toEqual([iniciarDaTarde, parar]);
  });

  it('o resto da grade fica igual', () => {
    const g = grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }]);
    expect(trechoAtual(g)).toEqual({ ...g, itens: [B, C] });
  });

  it('trechos: null (linha antiga do banco) vale como []', () => {
    const g = grade(null, [{ horario: '08:00:00', comando: 'iniciar' }]);
    expect(trechoAtual(g)).toEqual(g);
    expect(inicioDoTrechoAtual(g)).toBe(0);
    expect(itensDeTrechosEncerrados(g)).toEqual([]);
  });

  it('não mexe na grade que recebe', () => {
    const g = grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }]);
    const antes = structuredClone(g);
    trechoAtual(g);
    expect(g).toEqual(antes);
  });
});

describe('inicioDoTrechoAtual', () => {
  it('sem trechos, 0', () => {
    expect(inicioDoTrechoAtual(grade([]))).toBe(0);
  });

  it('o índice do primeiro item do último trecho', () => {
    expect(inicioDoTrechoAtual(grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }]))).toBe(1);
    expect(
      inicioDoTrechoAtual(
        grade([
          { primeiroItemId: 'b', abertoEm: instante(DATA, '11:00:00') },
          { primeiroItemId: 'c', abertoEm: ABERTO_EM },
        ]),
      ),
    ).toBe(2);
  });

  it('primeiroItemId que não está nos itens lança', () => {
    const g = grade([{ primeiroItemId: 'sumiu', abertoEm: ABERTO_EM }]);
    expect(() => inicioDoTrechoAtual(g)).toThrow(/sumiu/);
    expect(() => trechoAtual(g)).toThrow(/sumiu/);
  });
});

describe('itensDeTrechosEncerrados', () => {
  it('com um trecho, os itens antes dele', () => {
    expect(itensDeTrechosEncerrados(grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }]))).toEqual([A]);
  });

  it('com dois trechos, os itens antes do último', () => {
    const g = grade([
      { primeiroItemId: 'b', abertoEm: instante(DATA, '11:00:00') },
      { primeiroItemId: 'c', abertoEm: ABERTO_EM },
    ]);
    expect(itensDeTrechosEncerrados(g)).toEqual([A, B]);
  });

  it('sem trechos, nenhum', () => {
    expect(itensDeTrechosEncerrados(grade([]))).toEqual([]);
  });
});

describe('trechosDaGrade', () => {
  // Marcadas antes do trecho de B abrir (11h00), entre ele e o de C (15h20), e depois.
  const iniciarDeA: GravacaoModelo = { horario: '07:58:00', comando: 'iniciar' };
  const iniciarDeB: GravacaoModelo = { horario: '11:58:00', comando: 'iniciar' };
  const pararDeB: GravacaoModelo = { horario: '12:30:00', comando: 'parar' };
  const iniciarDeC: GravacaoModelo = { horario: '15:58:00', comando: 'iniciar' };
  const gravacoes = [iniciarDeA, iniciarDeB, pararDeB, iniciarDeC];
  const doisTrechos = (): Trecho[] => [
    { primeiroItemId: 'b', abertoEm: instante(DATA, '11:00:00') },
    { primeiroItemId: 'c', abertoEm: ABERTO_EM },
  ];

  it('sem trechos, um só: a grade inteira', () => {
    expect(trechosDaGrade(grade([], gravacoes))).toEqual([grade([], gravacoes)]);
    expect(trechosDaGrade(grade(null, gravacoes))).toEqual([grade(null, gravacoes)]);
  });

  it('cada trecho com os itens até o primeiro do seguinte, e as gravações marcadas enquanto ele era o atual', () => {
    const g = grade(doisTrechos(), gravacoes);
    expect(trechosDaGrade(g)).toEqual([
      { ...g, itens: [A], gravacoes: [iniciarDeA] },
      { ...g, itens: [B], gravacoes: [iniciarDeB, pararDeB] },
      { ...g, itens: [C], gravacoes: [iniciarDeC] },
    ]);
  });

  it('o último é o trecho atual', () => {
    const casos = [
      grade([], gravacoes),
      grade(null, gravacoes),
      grade([{ primeiroItemId: 'b', abertoEm: ABERTO_EM }], gravacoes),
      grade(doisTrechos(), gravacoes),
    ];
    for (const g of casos) expect(trechosDaGrade(g).at(-1)).toEqual(trechoAtual(g));
  });

  it('um trecho que começa num item que não está na grade lança', () => {
    const g = grade([{ primeiroItemId: 'sumiu', abertoEm: instante(DATA, '11:00:00') }, doisTrechos()[1]]);
    expect(() => trechosDaGrade(g)).toThrow(/sumiu/);
  });
});

describe('gravacoesDeTrechosEncerrados', () => {
  const iniciar: GravacaoModelo = { horario: '07:58:00', comando: 'iniciar' };
  const parar: GravacaoModelo = { horario: '12:30:00', comando: 'parar' };
  const daTarde: GravacaoModelo = { horario: '15:58:00', comando: 'iniciar' };

  it('as marcadas antes de o trecho atual abrir, na ordem da lista', () => {
    const g = grade([{ primeiroItemId: 'c', abertoEm: ABERTO_EM }], [parar, daTarde, iniciar]);
    expect(gravacoesDeTrechosEncerrados(g)).toEqual([parar, iniciar]);
  });

  it('sem trechos, nenhuma', () => {
    expect(gravacoesDeTrechosEncerrados(grade([], [iniciar, parar]))).toEqual([]);
    expect(gravacoesDeTrechosEncerrados(grade(null, [iniciar, parar]))).toEqual([]);
  });
});
