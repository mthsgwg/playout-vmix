import { hora, Instante, PRAZO_PARA_FECHAR_A_GRADE_MS } from '../motor';
import { falhar } from '../servico/erros';
import { instante, textoDaData } from './horarios';
import { EstadoDaContinuacao, GravacaoModelo, ItemDia, ItemModelo } from './tipos';
import { problemasDosItens } from './validacao';

/**
 * As regras de continuar a grade armada de hoje depois que ela terminou (`ArmadaService.continuar`), sem E/S: quem
 * chama lê o banco, o relógio e o runtime e passa o que leu. A recusa da rota e o motivo que a tela mostra
 * (`ArmadaService.estadoDaContinuacao`) saem daqui, com o mesmo texto.
 */

/** O 409 da continuação de outra data: a de ontem fica no Registro, a de amanhã ainda não começou. */
export const SO_A_DE_HOJE = 'só a grade de hoje pode ser continuada';

/** O que o runtime diz do trecho atual da data, lido de uma vez (sem `await` entre as leituras). */
export interface TrechoNoRuntime {
  /** O fim do trecho atual pela linha do tempo com os fatos (o maior `fim` das janelas). */
  fim: Instante;
  /** O runtime já encerrou o trecho atual neste processo (`PlayoutService.encerrou`). */
  encerrou: boolean;
  /** O motor da data, se ainda está vivo, e se está no manual; `null` sem motor da data. */
  motor: { manual: boolean } | null;
}

/**
 * Se o trecho atual da data pode ser continuado. Só depois que terminou: pelo relógio (todas as janelas da linha do
 * tempo com os fatos fecharam) ou porque o runtime o encerrou. Terminado, com o motor ainda vivo (fechando: falta a
 * Rede Minas confirmada no ar, um GC sair ou a gravação parar), só no manual, que a continuação fecha na hora. Fora
 * do manual, não: a continuação passada ao motor antigo poria a contingência no buraco até o item novo, e ele fecha
 * sozinho até `PRAZO_PARA_FECHAR_A_GRADE_MS` depois do fim. O primeiro item novo começa a partir do maior entre agora
 * e o fim.
 */
export function estadoDoTrecho(data: string, trecho: TrechoNoRuntime, agora: Instante): EstadoDaContinuacao {
  if (trecho.fim > agora && !trecho.encerrou) {
    const motivo = `a grade de ${textoDaData(data)} ainda não terminou; edite os itens que não começaram`;
    return { pode: false, motivo };
  }
  if (trecho.motor !== null && !trecho.motor.manual) {
    return {
      pode: false,
      motivo:
        `a grade de ${textoDaData(data)} ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); ` +
        `tente de novo até ${hora(trecho.fim + PRAZO_PARA_FECHAR_A_GRADE_MS)}, ou assuma o manual para fechar agora`,
    };
  }
  return { pode: true, fechaOManual: trecho.motor !== null, minimo: Math.max(agora, trecho.fim) };
}

/**
 * Os itens e as gravações novos de uma continuação da grade (`data`, com os itens que já tem), na ordem das recusas:
 * pelo menos um item (400); nenhum id que a grade já usa (400); o primeiro com horário fixo (400), porque a Rede Minas
 * só fica no ar até ele se ele tem hora; o que o `validarGrade` acha nos itens novos, como no PUT (400); o primeiro
 * depois de agora e não antes de `minimo` (409); nenhuma gravação nova até agora (409). Devolve o início do primeiro.
 */
export function conferirNovos(
  grade: { data: string; itens: readonly ItemDia[] },
  itens: ItemModelo[],
  gravacoes: GravacaoModelo[],
  minimo: Instante,
  agora: Instante,
): Instante {
  if (itens.length === 0) falhar(400, 'mande pelo menos um item novo para continuar a grade');
  const usados = new Set(grade.itens.map((item) => item.id));
  const repetido = itens.find((item) => usados.has(item.id));
  if (repetido !== undefined) falhar(400, `o item "${repetido.nome}" tem um id que a grade já usa`);
  const [primeiro] = itens;
  if (primeiro.inicio.tipo !== 'fixo') falhar(400, `o primeiro item novo ("${primeiro.nome}") precisa de horário fixo`);
  const problemas = problemasDosItens(itens, gravacoes);
  if (problemas.length > 0) falhar(400, problemas);

  const inicio = instante(grade.data, primeiro.inicio.horario);
  if (inicio <= agora || inicio < minimo) {
    falhar(
      409,
      `o primeiro item novo ("${primeiro.nome}") começa às ${hora(inicio)}; ele precisa começar depois das ` +
        hora(minimo),
    );
  }
  const passada = gravacoes.map((g) => instante(grade.data, g.horario)).find((horario) => horario <= agora);
  if (passada !== undefined) falhar(409, `a gravação das ${hora(passada)} já passou`);
  return inicio;
}
