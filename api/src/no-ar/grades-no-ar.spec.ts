import { planoNominal, TEMPOS_PADRAO } from '../motor';
import { falha, grade, gravado, live, sinal } from '../motor/testes/fabricas';
import { h } from '../motor/testes/tempo';
import { GradesNoAr } from './grades-no-ar';

const SEXTA = '2026-12-11';
const SABADO = '2026-12-12';
const DOMINGO = '2026-12-13';
const VAZIAS = { fatos: [], avisosEmitidos: [], manual: false };

/** Sexta: um item das 23:00 de 50 min, que termina às 23:50. */
const daSexta = () => grade([gravado('S', 50, `${SEXTA} 23:00`)], [], SEXTA);
const doSabado = () => grade([gravado('A', 30, `${SABADO} 06:00`)], [], SABADO);

describe('GradesNoAr', () => {
  it('prefere a grade de ontem até o fim dela + 30 min', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    grades.definir(SEXTA, daSexta(), VAZIAS);
    grades.definir(SABADO, doSabado(), VAZIAS);

    expect(grades.gradeEm(h(`${SEXTA} 12:00`))?.data).toBe(SEXTA);
    expect(grades.gradeEm(h(`${SEXTA} 23:59`))?.data).toBe(SEXTA);
    // Sábado 00:19:59: a sexta ainda pode estar fechando (23:50 + 30 min).
    expect(grades.gradeEm(h(`${SABADO} 00:00`))?.data).toBe(SEXTA);
    expect(grades.gradeEm(h(`${SABADO} 00:19:59`))?.data).toBe(SEXTA);
    expect(grades.gradeEm(h(`${SABADO} 00:20`))?.data).toBe(SABADO);
    expect(grades.gradeEm(h(`${SABADO} 06:00`))?.data).toBe(SABADO);
    // Domingo sem grade: a de sábado (ontem) já terminou há muito.
    expect(grades.gradeEm(h(`${DOMINGO} 00:00`))).toBeNull();

    // A sexta desarmada: o sábado vale já à meia-noite.
    grades.definir(SEXTA, null, VAZIAS);
    expect(grades.gradeEm(h(`${SABADO} 00:00`))?.data).toBe(SABADO);
    expect(grades.gradeEm(h(`${SEXTA} 23:59`))).toBeNull();
  });

  it('o fim de ontem é o nominal: a live vai até o limite', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    grades.definir(SEXTA, grade([live('L', 'SRT-1', `${SEXTA} 22:00`, `${SEXTA} 23:40`)], [], SEXTA), VAZIAS);
    expect(grades.gradeEm(h(`${SABADO} 00:09:59`))?.data).toBe(SEXTA);
    expect(grades.gradeEm(h(`${SABADO} 00:10`))).toBeNull();
  });

  it('sem grade armada: null', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    expect(grades.gradeEm(h(`${SABADO} 10:00`))).toBeNull();

    grades.definir(SABADO, null, VAZIAS);
    expect(grades.gradeEm(h(`${SABADO} 10:00`))).toBeNull();

    // A grade de outra data não vale para hoje.
    grades.definir(DOMINGO, grade([gravado('D', 30, `${DOMINGO} 06:00`)], [], DOMINGO), VAZIAS);
    expect(grades.gradeEm(h(`${SABADO} 10:00`))).toBeNull();
  });

  it('planoDe: a linha nominal da data definida; null depois de definir null', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    expect(grades.planoDe(SABADO)).toBeNull();

    const sabado = doSabado();
    grades.definir(SABADO, sabado, VAZIAS);
    const plano = grades.planoDe(SABADO);
    expect(plano?.grade).toBe(sabado);
    expect(plano?.linha).toEqual(planoNominal(sabado, TEMPOS_PADRAO));
    // A linha é a que `definir` calculou: a consulta seguinte não calcula de novo.
    expect(grades.planoDe(SABADO)?.linha).toBe(plano?.linha);
    expect(grades.planoDe(DOMINGO)).toBeNull();

    grades.definir(SABADO, null, VAZIAS);
    expect(grades.planoDe(SABADO)).toBeNull();
  });

  it('sementes: as definidas e o que o runtime acrescenta depois', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    expect(grades.sementes(SABADO)).toBeNull();

    grades.definir(SABADO, doSabado(), {
      fatos: [sinal('SRT-1', true, '10:00')],
      avisosEmitidos: ['resumo:2026-12-11'],
      manual: false,
    });
    grades.acrescentarFatos(SABADO, [falha('A', 'item', '10:01')]);
    grades.acrescentarAviso(SABADO, 'falhou:A:item:C:/videos/A.mp4');
    grades.definirManual(SABADO, true);

    expect(grades.sementes(SABADO)).toEqual({
      fatos: [sinal('SRT-1', true, '10:00'), falha('A', 'item', '10:01')],
      avisosEmitidos: ['resumo:2026-12-11', 'falhou:A:item:C:/videos/A.mp4'],
      manual: true,
    });
    expect(grades.sementes(DOMINGO)).toBeNull();

    // Definir de novo troca tudo.
    grades.definir(SABADO, null, VAZIAS);
    expect(grades.sementes(SABADO)).toEqual(VAZIAS);
  });

  it('sementes devolvidas são cópias: mexer nelas não mexe na memória', () => {
    const grades = new GradesNoAr(TEMPOS_PADRAO);
    const fatos = [sinal('SRT-1', true, '10:00')];
    grades.definir(SABADO, doSabado(), { fatos, avisosEmitidos: [], manual: false });
    fatos.push(sinal('SRT-1', false, '10:05'));

    const lidas = grades.sementes(SABADO)!;
    (lidas.fatos as unknown[]).push('lixo');
    (lidas.avisosEmitidos as string[]).push('lixo');

    expect(grades.sementes(SABADO)).toEqual({
      fatos: [sinal('SRT-1', true, '10:00')],
      avisosEmitidos: [],
      manual: false,
    });
  });
});
