import { describe, expect, it } from 'vitest';
import {
  DIAS,
  DIAS_CURTOS,
  dataBr,
  dataCurta,
  dataDe,
  diaDaSemana,
  duracaoTexto,
  hmsParaMs,
  hora,
  horaDe,
  horaSegDe,
  instante,
  lerHorario,
  msParaHms,
  quando,
  restante,
  somarDias,
} from './tempo';

const t = (iso: string) => Date.parse(iso);

describe('tempo (Brasília, -03:00 fixo)', () => {
  it('horários em Brasília', () => {
    expect(horaDe(t('2026-12-12T10:05:09-03:00'))).toBe('10:05');
    expect(horaSegDe(t('2026-12-12T10:05:09-03:00'))).toBe('10:05:09');
    expect(dataDe(t('2026-12-13T02:00:00Z'))).toBe('2026-12-12');
    expect(instante('2026-12-12', '10:00:00')).toBe(t('2026-12-12T10:00:00-03:00'));
  });

  it('hora como nos textos da API: "16h00", sem os segundos', () => {
    expect(hora(t('2026-12-12T16:00:59-03:00'))).toBe('16h00');
    expect(hora(t('2026-12-13T01:30:00Z'))).toBe('22h30');
  });

  it('a hora de Brasília não depende do fuso de quem olha, nem da virada do dia em UTC', () => {
    // 01:30 UTC de 13/12 ainda é 22:30 de 12/12 em Brasília.
    expect(horaDe(t('2026-12-13T01:30:00Z'))).toBe('22:30');
    expect(dataDe(t('2026-12-13T01:30:00Z'))).toBe('2026-12-12');
    // 03:00 UTC é a meia-noite de Brasília: já é o dia seguinte.
    expect(horaSegDe(t('2026-12-13T03:00:00Z'))).toBe('00:00:00');
    expect(dataDe(t('2026-12-13T03:00:00Z'))).toBe('2026-12-13');
  });

  it('restante e duração como no protótipo', () => {
    expect(restante(3_723_000)).toBe('01:02:03');
    expect(restante(83_000)).toBe('01:23');
    expect(restante(-5)).toBe('00:00');
    expect(duracaoTexto(1_800_000)).toBe('30 min');
    expect(duracaoTexto(3_900_000)).toBe('1h05');
    expect(duracaoTexto(45_000)).toBe('45 s');
  });

  it('duracaoTexto nunca escreve "60 min"', () => {
    expect(duracaoTexto(3_599_000)).toBe('59 min');
    expect(duracaoTexto(3_600_000)).toBe('1h00');
  });

  it('lerHorario', () => {
    expect(lerHorario('9:05')).toBe('09:05:00');
    expect(lerHorario('10:00:30')).toBe('10:00:30');
    expect(lerHorario(' 10:00 ')).toBe('10:00:00');
    for (const v of ['9:5', '24:00', '10:00:60', '', 'abc']) expect(lerHorario(v)).toBeNull();
  });

  it('datas', () => {
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(diaDaSemana('2026-12-12')).toBe(6);
    expect(diaDaSemana('2026-12-13')).toBe(0);
    expect(dataBr('2026-12-09')).toBe('09/12/2026');
    expect(dataCurta('2026-12-09')).toBe('09/12');
    expect(quando(t('2026-12-09T11:20:00-03:00'))).toBe('09/12 11:20');
    expect(msParaHms(5_000)).toBe('00:00:05');
    expect(msParaHms(3_723_000)).toBe('01:02:03');
    expect(hmsParaMs('00:01:05')).toBe(65_000);
    expect(hmsParaMs('1:5')).toBeNull();
    expect(hmsParaMs('00:60:00')).toBeNull();
  });

  it('nomes dos dias, de domingo a sábado', () => {
    expect(DIAS).toEqual(['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']);
    expect(DIAS_CURTOS).toEqual(['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']);
  });
});
