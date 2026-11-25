import { Segmento } from '../tipos';
import { hms } from './tempo';

/** Resumo legível dos segmentos, para asserções: 'HH:MM:SS-HH:MM:SS fonte [itemId]'. */
export function faixas(segmentos: Segmento[]): string[] {
  return segmentos.map((s) => `${hms(s.inicio)}-${hms(s.fim)} ${s.fonte.tipo}${s.itemId ? ' ' + s.itemId : ''}`);
}
