import { describe, expect, it } from 'vitest';
import { doItem, type GcFormulario, type ItemFormulario } from './formulario';
import { validarItem } from './validar';

const GC: GcFormulario = { chave: 'k', gcPadraoId: 'gc1', referencia: 'inicio', deslocamento: '00:00:05', duracao: '8' };

/** Um gravado que passa: Missa às 10:00, da pasta. */
const VALIDO: ItemFormulario = {
  ...doItem(null),
  nome: 'Missa',
  inicio: 'fixo',
  horario: '10:00',
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [GC],
};

/** O que faz do `VALIDO` uma live que passa: SRT-1 até as 11:00, sem reserva. */
const LIVE: Partial<ItemFormulario> = { tipo: 'live', input: 'SRT-1', limite: '11:00', reserva: null };

describe('validarItem', () => {
  it.each<[Partial<ItemFormulario>, string]>([
    [{ nome: ' ' }, 'Dê um nome ao item.'],
    [{ horario: '25:00' }, 'Horário de início inválido (use HH:MM ou HH:MM:SS).'],
    [{ horario: '' }, 'Horário de início inválido (use HH:MM ou HH:MM:SS).'],
    [{ origem: { tipo: 'pasta', caminho: '  ' } }, 'Escolha a pasta do programa.'],
    [{ origem: { tipo: 'arquivo', caminho: '' } }, 'Escolha o arquivo.'],
    [{ ...LIVE, input: '' }, 'Escolha a entrada do vMix.'],
    [{ ...LIVE, limite: '' }, 'A live precisa de horário limite (HH:MM).'],
    [{ ...LIVE, limite: '11h' }, 'A live precisa de horário limite (HH:MM).'],
    [{ ...LIVE, limite: '10:00' }, 'O limite precisa ser depois do início.'],
    [{ ...LIVE, limite: '09:59:59' }, 'O limite precisa ser depois do início.'],
    [{ ...LIVE, reserva: { tipo: 'pasta', caminho: ' ' } }, 'Escolha a reserva, ou marque "sem reserva".'],
    [{ transicao: 'fade', fade: '0' }, 'Duração do fade inválida.'],
    [{ transicao: 'fade', fade: '' }, 'Duração do fade inválida.'],
    [{ gcs: [GC, { ...GC, gcPadraoId: '' }] }, 'Escolha o GC.'],
    [{ gcs: [{ ...GC, deslocamento: '5' }] }, 'Deslocamento do GC inválido (HH:MM:SS).'],
    [{ gcs: [{ ...GC, deslocamento: '00:61:00' }] }, 'Deslocamento do GC inválido (HH:MM:SS).'],
    [{ gcs: [{ ...GC, duracao: '0' }] }, 'Duração do GC inválida.'],
    [{ gcs: [{ ...GC, duracao: '' }] }, 'Duração do GC inválida.'],
  ])('%o → %s', (mudanca, texto) => expect(validarItem({ ...VALIDO, ...mudanca })).toBe(texto));

  it('61:00 no corte é inválido', () => {
    expect(validarItem({ ...VALIDO, pularInicio: '61:00' })).toBe('Corte inválido (use mm:ss ou hh:mm:ss).');
    expect(validarItem({ ...VALIDO, cortarFim: '61:00' })).toBe('Corte inválido (use mm:ss ou hh:mm:ss).');
  });

  it('abc no corte é inválido', () => {
    expect(validarItem({ ...VALIDO, pularInicio: 'abc' })).toBe('Corte inválido (use mm:ss ou hh:mm:ss).');
    expect(validarItem({ ...VALIDO, cortarFim: 'abc' })).toBe('Corte inválido (use mm:ss ou hh:mm:ss).');
  });

  it('a Rede Minas ainda pede nome e horário de início válidos', () => {
    expect(validarItem({ ...VALIDO, tipo: 'rede', nome: ' ' })).toBe('Dê um nome ao item.');
    expect(validarItem({ ...VALIDO, tipo: 'rede', horario: '25:00' })).toBe('Horário de início inválido (use HH:MM ou HH:MM:SS).');
  });

  it('o primeiro problema é o que aparece', () => {
    expect(validarItem({ ...VALIDO, nome: '', horario: 'x', gcs: [{ ...GC, gcPadraoId: '' }] })).toBe('Dê um nome ao item.');
  });

  it.each<[string, Partial<ItemFormulario>]>([
    ['o gravado de pasta', {}],
    ['o gravado de arquivo', { origem: { tipo: 'arquivo', caminho: 'D:\\P\\missa.mp4' } }],
    ['em seguida, sem horário', { inicio: 'emSeguida', horario: '' }],
    ['horário com segundos', { horario: '10:00:30' }],
    ['fade de 1,5 s', { transicao: 'fade', fade: '1,5' }],
    ['corte com o fade que ficou no form inválido', { transicao: 'corte', fade: '' }],
    ['sem GC', { gcs: [] }],
    ['cortes vazios', { pularInicio: '', cortarFim: ' ' }],
    ['cortes em mm:ss e em h:mm:ss', { pularInicio: '00:10', cortarFim: '1:02:03' }],
    ['a live com o corte do gravado inválido que ficou no form', { ...LIVE, pularInicio: '61:00', cortarFim: 'abc' }],
    ['GC antes do fim, deslocamento acima de 24 h', { gcs: [{ ...GC, referencia: 'fim', deslocamento: '25:00:00' }] }],
    ['a live sem reserva', LIVE],
    ['a live com reserva', { ...LIVE, reserva: { tipo: 'arquivo', caminho: 'E:\\R\\r.mp4' } }],
    ['a live com o caminho do gravado vazio', { ...LIVE, origem: { tipo: 'pasta', caminho: '' } }],
    ['a live em seguida: o limite não se compara a início nenhum', { ...LIVE, inicio: 'emSeguida', limite: '00:30' }],
    ['o gravado com input e limite vazios', { input: '', limite: '' }],
    ['a Rede Minas sem vídeo, input nem limite', { tipo: 'rede', origem: { tipo: 'pasta', caminho: '' }, input: '', limite: '' }],
    ['a Rede Minas com o GC inválido que ficou no form (o item não leva GC)', { tipo: 'rede', gcs: [{ ...GC, gcPadraoId: '' }] }],
  ])('%s passa', (_, mudanca) => expect(validarItem({ ...VALIDO, ...mudanca })).toBeNull());
});
