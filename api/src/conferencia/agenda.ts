import { dataDe, diaDaSemana, instante } from '../grades/horarios';
import { Instante } from '../motor';

/** Uma tarefa da agenda: o que fazer e a hora `em` em que ela vence. */
export type Tarefa =
  /** A conferência de cada data da semana seguinte, no dia e no horário da configuração. */
  | { tipo: 'semanal'; em: Instante; datas: string[] }
  /**
   * A conferência de uma grade armada, 1 h antes do primeiro item. Na grade continuada, a do trecho atual: 1 h antes do
   * primeiro item dele, que vai em `trecho` (o `primeiroItemId`).
   */
  | { tipo: 'antes'; em: Instante; data: string; trecho?: string }
  /** O aviso de uma grade que não está armada, 1 h antes do primeiro item: a Rede Minas segue no ar. */
  | { tipo: 'naoArmada'; em: Instante; data: string; primeiro: Instante };

export interface Calendario {
  /** O dia da semana (0 = domingo ... 6 = sábado) e o 'HH:MM' de Brasília da conferência semanal. */
  semanal: { diaSemana: number; horario: string };
  /**
   * Datas de hoje até hoje + 7 com modelo não vazio ou grade gerada, em ordem de data. Na grade armada continuada,
   * `primeiro` é o do trecho atual, e `trecho` o id do primeiro item dele; sem continuação, sem `trecho`.
   */
  dias: Array<{ data: string; primeiro: Instante; armada: boolean; trecho?: string }>;
}

const HORA_MS = 3_600_000;
/** Quanto tempo depois da hora a tarefa ainda vale: cobre um serviço que reinicia ou um ciclo que atrasa. */
const JANELA_MS = 10 * 60_000;

const naJanela = (em: Instante, agora: Instante): boolean => em <= agora && agora < em + JANELA_MS;

/**
 * As tarefas cuja hora `em` cumpre `em <= agora < em + 10 min`. Pura: quem chama monta o calendário. A janela não diz se
 * a tarefa já foi feita; isso é de quem a roda (`chaveDaTarefa`).
 */
export function tarefasEm(agora: Instante, cal: Calendario): Tarefa[] {
  const tarefas: Tarefa[] = [];
  const hoje = dataDe(agora);

  if (diaDaSemana(hoje) === cal.semanal.diaSemana) {
    const em = instante(hoje, `${cal.semanal.horario}:00`);
    if (naJanela(em, agora)) {
      const datas = cal.dias.map((dia) => dia.data).filter((data) => data > hoje);
      tarefas.push({ tipo: 'semanal', em, datas: datas.sort() });
    }
  }

  for (const dia of cal.dias) {
    const em = dia.primeiro - HORA_MS;
    if (!naJanela(em, agora)) continue;
    if (!dia.armada) tarefas.push({ tipo: 'naoArmada', em, data: dia.data, primeiro: dia.primeiro });
    else if (dia.trecho === undefined) tarefas.push({ tipo: 'antes', em, data: dia.data });
    else tarefas.push({ tipo: 'antes', em, data: dia.data, trecho: dia.trecho });
  }
  return tarefas;
}

/**
 * Quem identifica a tarefa no registro de eventos: 'agenda:semanal:2026-12-11' (a data é a do dia da conferência),
 * 'agenda:antes:2026-12-12' ou 'agenda:naoArmada:2026-12-12' (a da grade). A `antes` de um trecho aberto por uma
 * continuação leva o primeiro item dele, 'agenda:antes:2026-12-12#tarde': a do trecho de antes, já feita, não a impede.
 */
export function chaveDaTarefa(t: Tarefa): string {
  const chave = `agenda:${t.tipo}:${t.tipo === 'semanal' ? dataDe(t.em) : t.data}`;
  return t.tipo === 'antes' && t.trecho !== undefined ? `${chave}#${t.trecho}` : chave;
}
