import { CamadaNoAr, Ocorrencia } from './executor';
import { diaMes, hora } from './hora';
import { caminhoAtual } from './linha-do-tempo';
import { Fato, Fonte, GradeDoDia, Instante, Item, JanelaItem, Linha, Segmento, Tempos } from './tipos';

/**
 * O que o aviso é, para quem o recebe (a central de avisos): um rótulo, sem comportamento aqui. Cada situação que o
 * motor avisa, cada aviso do vigia do vMix e os da agenda e da conferência têm o seu.
 */
export type TipoAviso =
  | 'semSinal' | 'reserva' | 'caiu' | 'instavel' | 'chegou' | 'voltou'
  | 'liveFalhou' | 'liveFalhouNadaNoAr' | 'fonteFixa' | 'fonteFixaNadaNoAr'
  | 'falhou' | 'gravacao' | 'gcPreso' | 'pulado' | 'gc' | 'cortado' | 'encerrada' | 'resumo'
  | 'vmixFora' | 'vmixNaoReabriu' | 'vmixSemLogin' | 'vmixManual' | 'vmixVoltou' | 'vmixAbriu'
  | 'vmixSemSdi' | 'vmixSdiLigada'
  | 'gradeNaoArmada' | 'conferenciaAntes' | 'conferenciaSemanal' | 'conferenciaOk';

export interface Aviso {
  chave: string;
  texto: string;
  em: Instante;
  tipo: TipoAviso;
  /** O id do item, só nos avisos de live (semSinal, reserva, caiu, instavel, chegou, voltou). */
  item?: string;
}

interface Candidato {
  chave: string;
  texto: string;
  tipo: TipoAviso;
  item?: string;
}

/** Desfechos que o resumo conta como sem ocorrência (live 'cortadoPorFixo' também, ver `resumo`). */
const DESFECHOS_OK: ReadonlySet<JanelaItem['desfecho']> = new Set(['ok', 'limite', 'encerrada']);

function item(grade: GradeDoDia, itemId: string): Item | undefined {
  return grade.itens.find((i) => i.id === itemId);
}

function nomeDe(grade: GradeDoDia, itemId: string): string {
  return item(grade, itemId)?.nome ?? itemId;
}

/** O último sinal do input até `agora` é presente (como na linha do tempo, vale o deixado por uma live anterior nele). */
function sinalPresente(input: string, fatos: readonly Fato[], agora: Instante): boolean {
  let ultimo: { em: Instante; presente: boolean } | null = null;
  for (const f of fatos) {
    if (f.tipo === 'sinal' && f.input === input && f.em <= agora && (ultimo === null || f.em >= ultimo.em)) ultimo = f;
  }
  return ultimo?.presente ?? false;
}

function segmentoEm(linha: Linha, agora: Instante): number {
  const i = linha.segmentos.findIndex((s) => s.inicio <= agora && agora < s.fim);
  if (i < 0) throw new Error(`linha do tempo sem segmento em ${agora}`);
  return i;
}

/** Como o segmento que vem depois de uma contingência aparece no texto: item, 'reserva de <item>' ou Rede Minas. */
function descreverProximo(grade: GradeDoDia, proximo: Segmento | undefined): string {
  const fonte: Fonte = proximo?.fonte ?? { tipo: 'redeMinas' };
  switch (fonte.tipo) {
    case 'gravado':
    case 'live':
      return nomeDe(grade, fonte.itemId);
    case 'reserva':
      return `reserva de ${nomeDe(grade, fonte.itemId)}`;
    case 'redeMinas':
      return 'Rede Minas';
    case 'contingencia':
      return 'contingência'; // inalcançável: a sequência de contingências já foi consumida
  }
}

/** O que está no ar em `agora` (segmento da linha), em português, para fechar o texto dos avisos. */
export function descreverNoAr(grade: GradeDoDia, linha: Linha, agora: Instante): string {
  const i = segmentoEm(linha, agora);
  const { segmentos } = linha;
  const { fonte } = segmentos[i];
  switch (fonte.tipo) {
    case 'gravado':
    case 'live':
      return `${nomeDe(grade, fonte.itemId)} no ar`;
    case 'reserva':
      return `reserva de ${nomeDe(grade, fonte.itemId)} no ar`;
    case 'redeMinas': {
      // A Rede Minas de um item (a do meio da grade) diz até quando fica e o que vem; a de antes e depois da grade, não.
      const { itemId, fim } = segmentos[i];
      if (itemId === null) return 'Rede Minas no ar';
      const indice = grade.itens.findIndex((it) => it.id === itemId);
      const proximo = grade.itens[indice + 1];
      return `Rede Minas no ar até ${hora(fim)}${proximo ? ` (${proximo.nome})` : ''}`;
    }
    case 'contingencia': {
      // Contingências seguidas (queda da live + sobra antes do fixo) contam como uma só.
      let ultimo = i;
      while (segmentos[ultimo + 1]?.fonte.tipo === 'contingencia') ultimo++;
      const ate = hora(segmentos[ultimo].fim);
      return `contingência no ar até ${ate} (${descreverProximo(grade, segmentos[ultimo + 1])})`;
    }
  }
}

/** O que o executor deixou no ar quando a live não entrou, em português (`nome` é o da live, se conhecido). */
function descreverCamada(camada: CamadaNoAr, nome: string | null): string {
  switch (camada) {
    case 'reserva':
      return nome === null ? 'reserva no ar' : `reserva de ${nome} no ar`;
    case 'contingencia':
      return 'contingência no ar';
    case 'telaSeguranca':
      return 'tela de segurança no ar';
    case 'nada':
      return 'nada confirmado no ar';
  }
}

/** Contexto de uma avaliação: instante, hora do texto e o que está no ar. */
interface Contexto {
  linha: Linha;
  agora: Instante;
  hora: string;
  noAr: string;
}

/**
 * Transforma a situação em `agora` em avisos informativos. Cada chave é emitida no máximo uma vez
 * por instância; chamar de novo com a mesma situação (ticks seguintes) devolve []. `emitidas` são as chaves já
 * emitidas antes (o serviço que reinicia no meio da grade não repete aviso).
 */
export class Avisador {
  private readonly emitidas: Set<string>;

  constructor(
    private grade: GradeDoDia,
    private readonly tempos: Tempos,
    emitidas: Iterable<string> = [],
  ) {
    this.emitidas = new Set(emitidas);
  }

  /** A grade armada foi editada: as situações e os textos passam a ser os da nova. As chaves já emitidas continuam. */
  trocarGrade(grade: GradeDoDia): void {
    this.grade = grade;
  }

  avaliar(linha: Linha, fatos: readonly Fato[], agora: Instante, ocorrencias: readonly Ocorrencia[]): Aviso[] {
    const ctx: Contexto = { linha, agora, hora: hora(agora), noAr: descreverNoAr(this.grade, linha, agora) };
    const segmento = linha.segmentos[segmentoEm(linha, agora)];

    // Ordem da tabela de situações; a deduplicação por chave vale também dentro da mesma chamada.
    const candidatos: Candidato[] = [
      ...this.semSinal(ctx, segmento, fatos),
      ...this.reserva(ctx, segmento),
      ...this.chegou(ctx, segmento),
      ...this.caiu(ctx, segmento),
      ...this.voltou(ctx, segmento),
      ...this.encerradas(ctx),
      ...this.arquivosQueFalharam(ctx, fatos),
      ...this.cortados(ctx),
      ...this.pulados(ctx),
      ...this.dasOcorrencias(ctx, segmento, ocorrencias),
      ...this.resumo(ctx),
    ];

    const avisos: Aviso[] = [];
    for (const { chave, texto, tipo, item } of candidatos) {
      if (this.emitidas.has(chave)) continue;
      this.emitidas.add(chave);
      // Sem `item: undefined` nos que não são de live: o registro grava o objeto como veio.
      avisos.push(item === undefined ? { chave, texto, em: agora, tipo } : { chave, texto, em: agora, tipo, item });
    }
    return avisos;
  }

  /**
   * Sem sinal aos `avisoSemSinalMs` da janela. Não sai com a própria live no ar: numa queda dentro da paciência a
   * projeção já tem `inicioNoAr = null` durante a imagem parada, e o texto diria "→ L no ar"; sai quando ela deixa o ar.
   * Nem com o sinal presente: a live que só espera o fim do vídeo da contingência para entrar (`inicioNoAr` no futuro)
   * tem sinal; se ele some antes de ela entrar, o aviso sai ali.
   */
  private semSinal({ linha, agora, hora: hh, noAr }: Contexto, segmento: Segmento, fatos: readonly Fato[]): Candidato[] {
    const minutos = this.tempos.avisoSemSinalMs / 60_000;
    const noArAgora = segmento.fonte.tipo === 'live' ? segmento.fonte.itemId : null;
    return linha.janelas
      .filter((j) => item(this.grade, j.itemId)?.tipo === 'live' && j.itemId !== noArAgora)
      .filter((j) => j.inicioNoAr === null || j.inicioNoAr > agora)
      .filter((j) => agora >= j.inicio && agora < j.fim && agora - j.inicio >= this.tempos.avisoSemSinalMs)
      .filter((j) => {
        const doItem = item(this.grade, j.itemId);
        return doItem?.tipo === 'live' && !sinalPresente(doItem.inputSrt, fatos, agora);
      })
      .map((j) => ({
        chave: `semSinal:${j.itemId}`,
        tipo: 'semSinal',
        item: j.itemId,
        texto: `${hh} — live ${nomeDe(this.grade, j.itemId)} sem sinal há ${minutos} min → ${noAr}`,
      }));
  }

  /** A reserva entrou: a live nunca chegou, ou chegou no começo (paciência) e caiu sem voltar. */
  private reserva({ linha, hora: hh, noAr }: Contexto, segmento: Segmento): Candidato[] {
    if (segmento.fonte.tipo !== 'reserva') return [];
    const id = segmento.fonte.itemId;
    const jaEsteveNoAr = linha.segmentos.some(
      (s) => s.fonte.tipo === 'live' && s.itemId === id && s.inicio < segmento.inicio,
    );
    const situacao = jaEsteveNoAr ? 'caiu no começo e não voltou' : 'não chegou';
    return [
      {
        chave: `reserva:${id}`,
        tipo: 'reserva',
        item: id,
        texto: `${hh} — live ${nomeDe(this.grade, id)} ${situacao} → ${noAr}`,
      },
    ];
  }

  /**
   * Live que chegou depois de completar o tempo do aviso de sem sinal (esse aviso já era devido), e que ficou no ar
   * `voltouEstavelMs` desde a entrada sem cair: um pisco não anuncia chegada. A chave leva a entrada (`inicioNoAr`):
   * depois de um pisco na paciência, a live volta a esperar e a próxima chegada avisa de novo. Numa volta depois de
   * queda quem avisa é o `voltou`.
   */
  private chegou({ linha, agora, hora: hh, noAr }: Contexto, segmento: Segmento): Candidato[] {
    if (segmento.fonte.tipo !== 'live') return [];
    const id = segmento.fonte.itemId;
    const janela = linha.janelas.find((j) => j.itemId === id);
    if (!janela || janela.inicioNoAr === null) return [];
    if (janela.inicioNoAr - janela.inicio < this.tempos.avisoSemSinalMs) return [];
    if (segmento.inicio !== janela.inicioNoAr || agora - janela.inicioNoAr < this.tempos.voltouEstavelMs) return [];
    return [
      {
        chave: `chegou:${id}:${janela.inicioNoAr}`,
        tipo: 'chegou',
        item: id,
        texto: `${hh} — live ${nomeDe(this.grade, id)} chegou → ${noAr}`,
      },
    ];
  }

  /**
   * Queda de live = contingência do item que começa em/depois da entrada no ar. A primeira avisa `caiu`; as
   * seguintes, `instavel` com o total de quedas e a hora da primeira, no máximo uma por `avisoInstavelIntervaloMs`
   * (contado da primeira queda; o intervalo é o da queda que começou, então uma queda que cruza a fronteira não
   * repete o aviso). Só a queda em curso avisa: a live estável depois dela não gera aviso nenhum.
   */
  private caiu({ linha, agora, hora: hh, noAr }: Contexto, segmento: Segmento): Candidato[] {
    if (segmento.fonte.tipo !== 'contingencia' || segmento.itemId === null) return [];
    const id = segmento.itemId;
    const noArDesde = linha.janelas.find((j) => j.itemId === id)?.inicioNoAr ?? null;
    // Contingência de espera (antes de ir ao ar) não é queda.
    if (noArDesde === null || segmento.inicio < noArDesde) return [];
    const nome = nomeDe(this.grade, id);
    // A linha também projeta o futuro: só contam as quedas que já começaram.
    const quedas = linha.segmentos.filter(
      (s) => s.fonte.tipo === 'contingencia' && s.itemId === id && s.inicio >= noArDesde && s.inicio <= agora,
    );
    if (quedas.length === 1) {
      return [
        {
          chave: `caiu:${id}:${segmento.inicio}`,
          tipo: 'caiu',
          item: id,
          texto: `${hh} — live ${nome} caiu → ${noAr}`,
        },
      ];
    }
    const primeira = quedas[0].inicio;
    const intervalo = Math.floor((segmento.inicio - primeira) / this.tempos.avisoInstavelIntervaloMs);
    return [
      {
        chave: `instavel:${id}:${intervalo}`,
        tipo: 'instavel',
        item: id,
        texto: `${hh} — live ${nome} instável: ${quedas.length} quedas desde ${hora(primeira)} → ${noAr}`,
      },
    ];
  }

  /** Volta depois de uma queda, só com a live no ar há `voltouEstavelMs` desde a volta (a que cai antes não avisa). */
  private voltou({ linha, agora, hora: hh, noAr }: Contexto, segmento: Segmento): Candidato[] {
    if (segmento.fonte.tipo !== 'live') return [];
    const id = segmento.fonte.itemId;
    const noArDesde = linha.janelas.find((j) => j.itemId === id)?.inicioNoAr ?? null;
    if (noArDesde === null) return [];
    // Só conta a contingência que já aconteceu (a linha também projeta o futuro) e depois de ir ao ar.
    const houveQueda = linha.segmentos.some(
      (s) => s.fonte.tipo === 'contingencia' && s.itemId === id && s.inicio >= noArDesde && s.fim <= segmento.inicio,
    );
    if (!houveQueda || agora - segmento.inicio < this.tempos.voltouEstavelMs) return [];
    return [
      {
        chave: `voltou:${id}:${segmento.inicio}`,
        tipo: 'voltou',
        item: id,
        texto: `${hh} — live ${nomeDe(this.grade, id)} voltou → ${noAr}`,
      },
    ];
  }

  private encerradas({ linha, agora, hora: hh, noAr }: Contexto): Candidato[] {
    return linha.janelas
      .filter((j) => j.desfecho === 'encerrada' && agora >= j.fim)
      .map((j) => ({
        chave: `encerrada:${j.itemId}`,
        tipo: 'encerrada',
        texto: `${hh} — live ${nomeDe(this.grade, j.itemId)} encerrou antes do limite → ${noAr}`,
      }));
  }

  /**
   * Arquivo que falhou: só o que o item usa agora (`caminhoAtual`, a regra da linha do tempo), então a falha de um
   * arquivo que a edição da grade trocou (a carga antiga que termina depois da edição) ou de um item que ela tirou não
   * avisa. A chave leva o caminho: o arquivo novo que também falha avisa de novo.
   */
  private arquivosQueFalharam({ agora, hora: hh, noAr }: Contexto, fatos: readonly Fato[]): Candidato[] {
    const candidatos: Candidato[] = [];
    for (const fato of fatos) {
      if (fato.tipo !== 'arquivoFalhou' || fato.em > agora) continue;
      const doItem = item(this.grade, fato.itemId);
      if (doItem === undefined || caminhoAtual(doItem, fato.alvo) !== fato.caminho) continue;
      const quem = fato.alvo === 'reserva' ? `${doItem.nome} (reserva)` : doItem.nome;
      candidatos.push({
        chave: `falhou:${fato.itemId}:${fato.alvo}:${fato.caminho}`,
        tipo: 'falhou',
        texto: `${hh} — arquivo de ${quem} falhou → ${noAr}`,
      });
    }
    return candidatos;
  }

  private cortados({ linha, agora, hora: hh, noAr }: Contexto): Candidato[] {
    return linha.janelas
      .filter((j) => j.desfecho === 'cortadoPorFixo' && agora >= j.fim)
      .filter((j) => item(this.grade, j.itemId)?.tipo === 'gravado') // live cortada por fixo é fim normal
      .map((j) => ({
        chave: `cortado:${j.itemId}`,
        tipo: 'cortado',
        texto: `${hh} — ${nomeDe(this.grade, j.itemId)} foi cortado pelo horário fixo → ${noAr}`,
      }));
  }

  /**
   * Item pulado. A live cujo próprio limite chegou antes de ela começar (`inicio >= limite`) tem texto próprio: o fixo
   * não tem nada a ver com isso. O gravado (e a live sem espaço antes do fixo) fica com o texto de falta de espaço.
   */
  private pulados({ linha, agora, hora: hh, noAr }: Contexto): Candidato[] {
    return linha.janelas
      .filter((j) => j.desfecho === 'pulado' && agora >= j.fim)
      .map((j) => {
        const doItem = item(this.grade, j.itemId);
        const nome = nomeDe(this.grade, j.itemId);
        const texto =
          doItem?.tipo === 'live' && j.inicio >= doItem.limite
            ? `${hh} — live ${nome} foi pulada (o limite ${hora(doItem.limite)} chegou antes de ela começar) → ${noAr}`
            : `${hh} — ${nome} foi pulado (sem espaço antes do horário fixo) → ${noAr}`;
        return { chave: `pulado:${j.itemId}`, tipo: 'pulado', texto };
      });
  }

  /**
   * Falhas que podem se repetir ao longo do dia levam o início do segmento atual na chave: dentro do mesmo
   * segmento (ex.: queda total do vMix, uma ocorrência por tick) avisa uma vez; num segmento novo, avisa de novo.
   */
  private dasOcorrencias(
    { hora: hh, noAr }: Contexto,
    segmento: Segmento,
    ocorrencias: readonly Ocorrencia[],
  ): Candidato[] {
    const trecho = segmento.inicio;
    return ocorrencias.map((o): Candidato => {
      switch (o.tipo) {
        case 'gcFalhou':
          return {
            chave: `gc:${o.gcPadraoId}:${o.itemId ?? ''}`,
            tipo: 'gc',
            texto: `${hh} — GC ${o.gcPadraoId} não entrou (NTV-GC sem resposta) → ${noAr}`,
          };
        case 'gcPreso':
          return {
            chave: `gcPreso:${o.gcPadraoId}:${trecho}`,
            tipo: 'gcPreso',
            texto: `${hh} — GC ${o.gcPadraoId} não saiu do ar (NTV-GC sem resposta) → ${noAr}`,
          };
        case 'fonteFixaFalhou': {
          const fonte = o.papel === 'redeMinas' ? 'Rede Minas' : 'contingência';
          return {
            chave: `fonteFixa:${o.papel}:${trecho}`,
            tipo: o.telaNoAr ? 'fonteFixa' : 'fonteFixaNadaNoAr',
            texto: o.telaNoAr
              ? `${hh} — ${fonte} falhou → tela de segurança no ar`
              : `${hh} — ${fonte} falhou e a tela de segurança também → nada confirmado no ar`,
          };
        }
        case 'liveFalhou': {
          // A key do vMix não é nome de gente: com a live daquele input no segmento atual, usa o nome do item.
          const nome =
            segmento.fonte.tipo === 'live' && segmento.fonte.input === o.input
              ? nomeDe(this.grade, segmento.fonte.itemId)
              : null;
          return {
            chave: `liveFalhou:${o.input}:${trecho}`,
            tipo: o.noAr === 'nada' ? 'liveFalhouNadaNoAr' : 'liveFalhou',
            texto: `${hh} — vMix não colocou ${nome ?? o.input} no ar → ${descreverCamada(o.noAr, nome)}, tentando de novo`,
          };
        }
        case 'gravacaoFalhou':
          return { chave: `gravacao:${trecho}`, tipo: 'gravacao', texto: `${hh} — gravação não respondeu → ${noAr}` };
      }
    });
  }

  private resumo({ linha, agora, hora: hh }: Contexto): Candidato[] {
    const { janelas } = linha;
    if (janelas.length === 0) return [];
    const fimDaGrade = Math.max(...janelas.map((j) => j.fim));
    if (agora < fimDaGrade) return [];
    // Live cortada pelo fixo é fim normal (não gera aviso), então conta como ok; gravado cortado, não.
    const ok = janelas.filter(
      (j) =>
        DESFECHOS_OK.has(j.desfecho) ||
        (j.desfecho === 'cortadoPorFixo' && item(this.grade, j.itemId)?.tipo === 'live'),
    ).length;
    return [
      {
        chave: `resumo:${this.grade.data}`,
        tipo: 'resumo',
        texto: `${hh} — fim da grade de ${diaMes(this.grade.data)}: ${janelas.length} ${janelas.length === 1 ? 'item' : 'itens'}, ${ok} ok, ${janelas.length - ok} com ocorrência`,
      },
    ];
  }
}
