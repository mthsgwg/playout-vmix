import { isDeepStrictEqual } from 'node:util';
import { hora, Instante, PRAZO_PARA_FECHAR_A_GRADE_MS } from '../motor';
import { falhar } from '../servico/erros';
import { Horario, instante, textoDaData } from './horarios';
import { lerItens } from './leitura';
import { gravacoesDeTrechosEncerrados, itensDeTrechosEncerrados } from './trechos';
import { EstadoDaContinuacao, GradeSalva, GravacaoModelo, ItemDia, ItemModelo } from './tipos';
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
 * e o fim; a grade terminou no fim (`terminouEm`, que a tela mostra no cabeçalho).
 */
export function estadoDoTrecho(data: string, trecho: TrechoNoRuntime, agora: Instante): EstadoDaContinuacao {
  if (trecho.fim > agora && !trecho.encerrou) {
    // A tela (`naoTerminou`, `web/src/telas/semana/ContinuarGrade.tsx`) reconhece este estado por "ainda não terminou"
    // e relê a grade a cada 30 s, para o Continuar a grade aparecer quando ela terminar.
    const motivo = `a grade de ${textoDaData(data)} ainda não terminou; edite os itens que não começaram`;
    return { pode: false, motivo };
  }
  if (trecho.motor !== null && !trecho.motor.manual) {
    // A tela (`fechando`, `web/src/telas/semana/ContinuarGrade.tsx`) reconhece este estado por "ainda está fechando".
    return {
      pode: false,
      motivo:
        `a grade de ${textoDaData(data)} ainda está fechando (a Rede Minas no ar, os GCs fora e a gravação parada); ` +
        `tente de novo até ${hora(trecho.fim + PRAZO_PARA_FECHAR_A_GRADE_MS)}, ou assuma o manual para fechar agora`,
    };
  }
  return {
    pode: true,
    fechaOManual: trecho.motor !== null,
    minimo: Math.max(agora, trecho.fim),
    terminouEm: trecho.fim,
  };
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

/** O 409 de quem muda um item de um trecho encerrado (na edição ou no reescolher). */
export const daParteQueTerminou = (nome: string): string => `o item "${nome}" é de uma parte da grade que já terminou`;

/** Só o que o JSON guarda (o banco guarda os itens em `simple-json`). */
const comoJson = (valor: unknown): unknown => JSON.parse(JSON.stringify(valor));

/**
 * O item guardado como o PUT o leria (`lerItens`): com os padrões de hoje (um item gravado antes de a transição ter
 * padrão volta com o corte) e sem o congelado, que a tela não manda. Se a leitura de hoje não o aceita, ele como está,
 * sem o congelado: nenhum item que a tela mande é igual a ele.
 */
function comoATelaManda(guardado: ItemDia): unknown {
  try {
    return comoJson(lerItens([guardado], 'itens')[0]);
  } catch {
    const { congelado: _congelado, ...item } = guardado;
    return comoJson(item);
  }
}

/** O item que a tela mandou (já lido pelo `lerItens`) é o guardado. */
const mesmoItem = (guardado: ItemDia, novo: ItemModelo | undefined): boolean =>
  novo !== undefined && isDeepStrictEqual(comoATelaManda(guardado), comoJson(novo));

/** Os comandos das gravações, por horário, na ordem da lista (como o `conferirEdicao` as compara). */
function porHorario(gravacoes: readonly GravacaoModelo[]): Map<Horario, GravacaoModelo['comando'][]> {
  const mapa = new Map<Horario, GravacaoModelo['comando'][]>();
  for (const { horario, comando } of gravacoes) mapa.set(horario, [...(mapa.get(horario) ?? []), comando]);
  return mapa;
}

/**
 * Na edição (PUT) da grade continuada, o que é dos trechos encerrados fica como está (409, com o que mudou): os itens
 * deles vêm iguais (`mesmoItem`) e na mesma ordem no começo da lista nova, uma linha por item que não veio assim; e as
 * gravações marcadas antes de o trecho atual abrir também, comparadas por horário como no `conferirEdicao` (a ordem só
 * conta entre as do mesmo horário), uma linha por horário. Grade sem trechos: nada a conferir. Devolve os itens dos
 * trechos encerrados como estão guardados (com o congelado).
 */
export function conferirTrechosEncerrados(
  atual: GradeSalva,
  itens: readonly ItemModelo[],
  gravacoes: GravacaoModelo[],
): ItemDia[] {
  if (atual.trechos.length === 0) return [];
  const encerrados = itensDeTrechosEncerrados(atual);
  const problemas = encerrados
    .filter((item, i) => !mesmoItem(item, itens[i]))
    .map((item) => daParteQueTerminou(item.nome));

  const antigas = porHorario(gravacoesDeTrechosEncerrados(atual));
  const novas = porHorario(gravacoesDeTrechosEncerrados({ ...atual, gravacoes }));
  // 'HH:MM:SS' tem sempre o mesmo tamanho: a ordem do texto é a ordem do horário.
  for (const horario of [...new Set([...antigas.keys(), ...novas.keys()])].sort()) {
    if (isDeepStrictEqual(antigas.get(horario), novas.get(horario))) continue;
    problemas.push(`a gravação das ${hora(instante(atual.data, horario))} é de uma parte da grade que já terminou`);
  }

  if (problemas.length > 0) falhar(409, problemas);
  return encerrados;
}
