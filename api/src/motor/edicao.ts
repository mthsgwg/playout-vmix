import { isDeepStrictEqual } from 'node:util';
import { linhaDoTempo } from './linha-do-tempo';
import { AcaoGravacao, Fato, GradeDoDia, Instante, Tempos } from './tipos';
import { validarGrade } from './validar-grade';

/** Por que a edição da grade armada não pode ser aceita. */
export type ProblemaEdicao =
  | { tipo: 'outraData' }
  | { tipo: 'mudaOQueJaComecou'; itemId: string }
  | { tipo: 'comecariaNoPassado'; itemId: string; inicio: Instante }
  | { tipo: 'mudaGravacaoPassada'; horario: Instante };

/** A edição da grade armada foi recusada (`Motor.trocarGrade`); `problemas` diz por quê. */
export class EdicaoRecusada extends Error {
  constructor(readonly problemas: ProblemaEdicao[]) {
    super(`edição recusada: ${[...new Set(problemas.map((p) => p.tipo))].join(', ')}`);
    this.name = 'EdicaoRecusada';
  }
}

/** Comandos das ações de gravação com `horario <= agora`, por horário, na ordem da lista (no empate, vale a última). */
function gravacoesAte(acoes: readonly AcaoGravacao[], agora: Instante): Map<Instante, AcaoGravacao['comando'][]> {
  const porHorario = new Map<Instante, AcaoGravacao['comando'][]>();
  for (const { horario, comando } of acoes) {
    if (horario <= agora) porHorario.set(horario, [...(porHorario.get(horario) ?? []), comando]);
  }
  return porHorario;
}

/**
 * O que impede trocar a grade armada `antiga` pela `nova` em `agora`: só muda o que ainda não começou.
 * - Outra data: só isso, nada mais é conferido.
 * - Os itens cuja janela já começou (`inicio <= agora` na linha da antiga com os `fatos`, um prefixo da grade, porque
 *   as janelas são sequenciais) ficam iguais, na mesma posição; senão, ou se sumiram, `mudaOQueJaComecou`.
 * - Os demais, na linha da nova com os mesmos fatos, começam depois de `agora`; senão `comecariaNoPassado`. Com a
 *   nova grade inválida (`validarGrade`) isto não é conferido: a linha dela não existe, e quem troca a recusa por
 *   isso.
 * - As ações de gravação com `horario <= agora` ficam as mesmas (por horário; a ordem na lista só conta entre ações do
 *   mesmo horário); senão `mudaGravacaoPassada`, uma por horário.
 * Pré-condição: `validarGrade(antiga)` sem problemas.
 */
export function conferirEdicao(
  antiga: GradeDoDia,
  nova: GradeDoDia,
  fatos: readonly Fato[],
  tempos: Tempos,
  agora: Instante,
): ProblemaEdicao[] {
  if (nova.data !== antiga.data) return [{ tipo: 'outraData' }];
  const problemas: ProblemaEdicao[] = [];

  const janelasAntigas = linhaDoTempo(antiga, fatos, tempos).janelas;
  let comecaram = 0;
  while (comecaram < janelasAntigas.length && janelasAntigas[comecaram].inicio <= agora) comecaram++;

  for (let i = 0; i < comecaram; i++) {
    if (!isDeepStrictEqual(nova.itens[i], antiga.itens[i])) {
      problemas.push({ tipo: 'mudaOQueJaComecou', itemId: antiga.itens[i].id });
    }
  }

  if (validarGrade(nova).length === 0) {
    const janelasNovas = linhaDoTempo(nova, fatos, tempos).janelas;
    for (const janela of janelasNovas.slice(comecaram)) {
      if (janela.inicio <= agora) {
        problemas.push({ tipo: 'comecariaNoPassado', itemId: janela.itemId, inicio: janela.inicio });
      }
    }
  }

  const antigas = gravacoesAte(antiga.acoesGravacao, agora);
  const novas = gravacoesAte(nova.acoesGravacao, agora);
  const horarios = [...new Set([...antigas.keys(), ...novas.keys()])].sort((a, b) => a - b);
  for (const horario of horarios) {
    if (!isDeepStrictEqual(antigas.get(horario), novas.get(horario))) {
      problemas.push({ tipo: 'mudaGravacaoPassada', horario });
    }
  }

  return problemas;
}
