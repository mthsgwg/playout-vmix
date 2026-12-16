import { linhaDoTempo } from './linha-do-tempo';
import { AcaoGravacao, Fato, GradeDoDia, Instante, Item, JanelaItem, Linha, Tempos } from './tipos';

export type Conflito =
  | { tipo: 'invadeFixo'; itemId: string; excessoMs: number }
  | { tipo: 'pulado'; itemId: string }
  | { tipo: 'gravacaoIncoerente'; horario: Instante; problema: 'iniciarSemParar' | 'pararSemIniciar' };

/** Linha do tempo supondo sinal presente o tempo todo em todos os inputs SRT da grade. */
export function planoNominal(grade: GradeDoDia, tempos: Tempos): Linha {
  const inputs = new Set<string>();
  for (const item of grade.itens) {
    if (item.tipo === 'live') inputs.add(item.inputSrt);
  }
  // Um único fato por input: com `em` infinito, o desempate por ordem de `em` não se aplica.
  const fatos: Fato[] = [...inputs].map((input) => ({ tipo: 'sinal', input, presente: true, em: -Infinity }));
  return linhaDoTempo(grade, fatos, tempos);
}

/**
 * Onde o item terminaria se nada o cortasse: fim do arquivo (gravado), horário limite (live) ou, na Rede Minas, o fim da
 * janela (ela fica no ar até o próximo FIXO, então nunca passa dele).
 */
function fimNatural(item: Item, janela: JanelaItem): Instante {
  switch (item.tipo) {
    case 'gravado':
      return janela.inicio + item.arquivo.duracaoMs;
    case 'live':
      return item.limite;
    case 'rede':
      return janela.fim;
  }
}

/**
 * Ações de gravação soltas que não fecham, lidas em ordem de horário (em empate, a ordem da lista, como no ar): um
 * `parar` sem `iniciar` aberto antes dele, e um `iniciar` que é a última ação do dia (a gravação seguiria depois do fim
 * da grade).
 */
function gravacaoIncoerente(acoes: readonly AcaoGravacao[]): Conflito[] {
  const emOrdem = [...acoes].sort((a, b) => a.horario - b.horario);
  const achados: Conflito[] = [];
  let aberta = false;
  for (const { horario, comando } of emOrdem) {
    if (comando === 'iniciar') aberta = true;
    else if (aberta) aberta = false;
    else achados.push({ tipo: 'gravacaoIncoerente', horario, problema: 'pararSemIniciar' });
  }
  const ultima = emOrdem[emOrdem.length - 1];
  if (ultima?.comando === 'iniciar') {
    achados.push({ tipo: 'gravacaoIncoerente', horario: ultima.horario, problema: 'iniciarSemParar' });
  }
  return achados;
}

/** Conflitos de montagem no plano nominal, na ordem da grade, e depois os das ações de gravação, na ordem de horário. */
export function conflitos(grade: GradeDoDia, tempos: Tempos): Conflito[] {
  const { janelas } = planoNominal(grade, tempos);
  const achados: Conflito[] = [];

  // `linhaDoTempo` devolve uma janela por item, na ordem da grade.
  grade.itens.forEach((item, indice) => {
    const janela = janelas[indice];
    if (janela.desfecho === 'cortadoPorFixo') {
      // Cortado sem passar do fixo (o fim do item é o próprio fixo) não é conflito.
      const excessoMs = fimNatural(item, janela) - janela.fim;
      if (excessoMs > 0) achados.push({ tipo: 'invadeFixo', itemId: item.id, excessoMs });
    } else if (janela.desfecho === 'pulado') {
      achados.push({ tipo: 'pulado', itemId: item.id });
    }
  });

  return [...achados, ...gravacaoIncoerente(grade.acoesGravacao)];
}
