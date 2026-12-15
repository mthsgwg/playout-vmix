import { Fato, Instante, Tempos, Transicao } from './tipos';

/** O vídeo da vez da lista da contingência, lido em `em`: começou em `inicio` e acaba em `fim`. */
export type VideoDaContingencia = Extract<Fato, { tipo: 'videoDaContingencia' }>;

/**
 * Os fatos de vídeo da contingência em ordem de `em` (empates mantêm a ordem recebida), sem os de duração maior que
 * `videoMaximoContingenciaMs`: uma leitura assim é suspeita (por exemplo, a duração da lista inteira no lugar da do vídeo
 * da vez) e prenderia a contingência no ar; sem ela, vale a regra de "nada sabido" (a saída de hoje).
 */
export function videosDaContingencia(fatos: readonly Fato[], tempos: Tempos): VideoDaContingencia[] {
  return fatos
    .filter((f): f is VideoDaContingencia => f.tipo === 'videoDaContingencia')
    .filter((v) => v.fim - v.inicio <= tempos.videoMaximoContingenciaMs)
    .sort((a, b) => a.em - b.em);
}

/**
 * Quando a contingência que a regra de hoje tiraria do ar em `t` sai de fato: no fim do vídeo da vez da lista, e nunca
 * depois de `teto` (o próximo horário FIXO, que corta na hora). `videos` vem de `videosDaContingencia` (em ordem de `em`).
 *
 * Em cada instante `x` a regra só usa os vídeos lidos até `x` (`em ≤ x`), o que se sabia ali: um fato anotado depois de
 * uma saída nunca a muda. Sem nenhum vídeo sabido, a saída é `t`, como sempre foi (§2 do desenho da contingência no fim
 * do vídeo).
 *
 * A saída é marcada `antecipacaoSaidaMs` antes do fim previsto (e, num fade, também a duração dele, para o fade acabar
 * com o vídeo), nunca antes de `t`: o ciclo do executor e o corte atrasam um pouco, e marcar no fim exato poria no ar o
 * começo do vídeo seguinte.
 *
 * E nunca depois de `t + videoMaximoContingenciaMs + leituraDoVideoMs`, o limite absoluto: uma saída normal acaba antes
 * dele (a regra 1 no fim de um vídeo que já rodava em `t`, a regra 2 no fim do seguinte, lido até `leituraDoVideoMs`
 * depois), mas uma posição parada com a lista em `Running` dá um fim que anda com o relógio, e cada fato novo empurraria
 * a saída para mais longe, sem fim.
 */
export function saidaDaContingencia(
  t: Instante,
  videos: readonly VideoDaContingencia[],
  tempos: Tempos,
  transicao: Transicao,
  teto: Instante,
): Instante {
  const antecipacao = tempos.antecipacaoSaidaMs + (transicao.tipo === 'fade' ? transicao.duracaoMs : 0);

  /** O último vídeo lido até `x` (o fato de maior `em` com `em ≤ x`). */
  function ultimoSabido(x: Instante): VideoDaContingencia | undefined {
    for (let i = videos.length - 1; i >= 0; i--) if (videos[i].em <= x) return videos[i];
    return undefined;
  }

  /** A primeira conta, no instante `x`: regra 1 (vídeo no meio), 2 (o seguinte ainda não foi lido) e 3 (nada sabido). */
  function primeira(x: Instante): Instante {
    const v = ultimoSabido(x);
    if (v && v.inicio < x && x < v.fim) return conferir(v, x);
    if (v && v.fim <= x && x < v.fim + tempos.leituraDoVideoMs) {
      const y = v.fim + tempos.leituraDoVideoMs;
      const w = ultimoSabido(y);
      return w && w !== v && w.inicio < y && y < w.fim ? conferir(w, y) : y;
    }
    return x;
  }

  /**
   * A conferência no fim marcado do vídeo `v`: só a regra 1 e a tolerância, nunca a regra 2 (no fim de um vídeo o seguinte
   * acabou de começar, e esperar a leitura dele faria toda saída esperar mais um vídeo inteiro). Cada volta anda para um
   * fato de `em` maior (`ultimoSabido` só avança), então termina.
   */
  function conferir(v: VideoDaContingencia, desde: Instante): Instante {
    for (;;) {
      const marcado = Math.max(desde, v.fim - antecipacao);
      const w = ultimoSabido(marcado);
      // Nenhum fato mais novo, ou o vídeo seguinte começou na hora prevista (até `trocaNoFimMs` antes do fim): sai aqui.
      if (!w || w === v || w.inicio >= v.fim - tempos.trocaNoFimMs) return marcado;
      // O vídeo mais novo não rodou como previsto (pausa, salto): já acabou, vale a primeira conta a partir daqui...
      if (!(w.inicio < marcado && marcado < w.fim)) return primeira(marcado);
      // ... ou está no meio: a saída vai para o fim dele, e é conferida de novo.
      v = w;
      desde = marcado;
    }
  }

  const limite = t + tempos.videoMaximoContingenciaMs + tempos.leituraDoVideoMs;
  return Math.min(primeira(t), teto, limite);
}
