import { createHash } from 'node:crypto';
import { FonteVmix, PortaVmix, rotuloVmix, Transicao, VmixSemResposta } from '../../motor';
import { Registrador, registradorMudo } from '../registrador';
import { ClienteVmix } from './cliente-vmix';
import { acharInput, EstadoVmix, InputVmix, LeituraDoVideo, videoDaVez } from './estado-vmix';

/** Keys dos inputs fixos do preset (a configuração aceita número, key ou título e o runtime resolve para key). */
export interface InputsFixos {
  redeMinas: string;
  contingencia: string;
  telaSeguranca: string;
}

/**
 * Prefixo dos inputs do playout. É a única marca de "isto é meu": o playout nunca remove nem renomeia input cujo
 * título não comece com ele (fora o input que ele mesmo acabou de criar, ainda com o nome do arquivo).
 */
const PREFIXO = 'PO·';

/** Título do input de um arquivo carregado: `PO·<chave>·<hash8>`, hash8 = 8 primeiros hex do SHA-1 do caminho. */
export function tituloCarga(chave: string, caminho: string): string {
  const hash8 = createHash('sha1').update(caminho).digest('hex').slice(0, 8);
  return `${PREFIXO}${chave}·${hash8}`;
}

const ehPlayout = (input: InputVmix): boolean => input.title.startsWith(PREFIXO);

/** `PO·<chave>·<8 hex>` exato; `PO·G:a·` não pega `PO·G:a10·...`. */
function ehDaChave(input: InputVmix, chave: string): boolean {
  const prefixo = `${PREFIXO}${chave}·`;
  return input.title.startsWith(prefixo) && /^[0-9a-f]{8}$/.test(input.title.slice(prefixo.length));
}

const dormir = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** O vMix dá ao input de um arquivo o nome do arquivo (com ou sem extensão, conforme a versão). */
function nomesDoArquivo(caminho: string): string[] {
  const arquivo = (caminho.split(/[\\/]/).pop() ?? caminho).trim().toLowerCase();
  const semExtensao = arquivo.replace(/\.[^.]*$/, '');
  return [arquivo, semExtensao];
}

const mensagem = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));

/** Dúvida sobre qual input novo é o da carga (nome repetido, ou de uma carga abandonada): não se mexe em nenhum. */
const duvidaSobreONovo = (chave: string, caminho: string): Error =>
  new Error(`vMix carregar ${chave}: o input de ${caminho} pode ser de outra carga (nome repetido ou abandonada); não mexi em nenhum`);

/** `corte`, `fade de 1000 ms`, `stinger 2`. */
function descreverTransicao(transicao: Transicao): string {
  switch (transicao.tipo) {
    case 'corte':
      return 'corte';
    case 'fade':
      return `fade de ${transicao.duracaoMs} ms`;
    case 'stinger':
      return `stinger ${transicao.numero}`;
  }
}

/** Posição no vídeo como `H:MM:SS.mmm` (o que um contador na imagem mostraria). */
function descreverPosicao(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const dois = (n: number): string => String(n).padStart(2, '0');
  const horas = Math.floor(total / 3_600_000);
  const minutos = Math.floor(total / 60_000) % 60;
  const segundos = Math.floor(total / 1000) % 60;
  return `${horas}:${dois(minutos)}:${dois(segundos)}.${String(total % 1000).padStart(3, '0')}`;
}

/** O que se sabe do vMix na última leitura que deu certo: o input pedido (se ainda existe) e o input do programa. */
interface Leitura {
  input: InputVmix | undefined;
  ativo: number | null;
}

export class AdaptadorVmix implements PortaVmix {
  private readonly esperaCargaMs: number;
  private readonly intervaloMs: number;
  private readonly lembrarAbandonoMs: number;
  private readonly atrasoGravacaoMs: number;
  private readonly log: Registrador;
  /** Chave do motor -> key do input no vMix, dos inputs carregados ou adotados por esta instância. */
  private readonly guardados = new Map<string, string>();
  /**
   * Inputs que esta instância criou com `AddInput`: key -> título que o vMix lhe deu na criação. Só enquanto o título
   * atual continuar sendo esse (rename que falhou) o input ainda é "nosso" sem ter `PO·`; qualquer outro título
   * sem `PO·` é do operador.
   */
  private readonly proprios = new Map<string, string>();
  /** Cargas que desistiram com o `AddInput` talvez ainda a caminho: o input pode aparecer depois, com o nome do arquivo. */
  private abandonadas: Array<{ caminho: string; nomes: string[]; em: number }> = [];
  /**
   * Inputs que esta instância criou e cuja espera pela abertura terminou sem resposta do vMix: título `PO·` da carga ->
   * key. A carga seguinte do mesmo arquivo retoma esse input (se ele ainda tem o título da criação), sem outro `AddInput`.
   */
  private readonly semRespostaNaAbertura = new Map<string, string>();
  /**
   * Cargas cujo `AddInput` ficou sem resposta (a espera acabou com o vMix sem responder, sem ver o input novo): caminho
   * -> as keys de antes do `AddInput` e quando a carga desistiu. O input que ele criou pode estar no vMix, com o nome do
   * arquivo: a carga seguinte do mesmo caminho o procura antes de mandar outro `AddInput`. Vale por `lembrarAbandonoMs`.
   */
  private readonly semRespostaNoAddInput = new Map<string, { chavesAntes: ReadonlySet<string>; em: number }>();
  /** Cargas, descargas e limpeza de órfãos em fila: nunca duas ao mesmo tempo. Nunca rejeita. */
  private fila: Promise<void> = Promise.resolve();
  /** O último `StartRecording`/`StopRecording` que o vMix aceitou desta instância e quando; `null` antes do primeiro. */
  private ultimoPedidoDeGravacao: { pedido: 'iniciar' | 'parar'; em: number } | null = null;

  constructor(
    private readonly cliente: ClienteVmix,
    private readonly fixos: InputsFixos,
    opcoes: {
      esperaCargaMs?: number;
      intervaloMs?: number;
      lembrarAbandonoMs?: number;
      atrasoGravacaoMs?: number;
      log?: Registrador;
    } = {},
  ) {
    this.esperaCargaMs = opcoes.esperaCargaMs ?? 10_000;
    this.intervaloMs = opcoes.intervaloMs ?? 100;
    this.lembrarAbandonoMs = opcoes.lembrarAbandonoMs ?? 300_000;
    this.atrasoGravacaoMs = opcoes.atrasoGravacaoMs ?? 1000;
    this.log = opcoes.log ?? registradorMudo;
  }

  /**
   * Carrega o arquivo num input `PO·<chave>·<hash8>`, ou adota o que já existe. Rejeita com `VmixSemResposta` quando a
   * **última** tentativa dentro de `esperaCargaMs` (ler o estado, ver o input novo, ver o arquivo abrir) ficou sem
   * resposta, mesmo que o vMix tenha respondido às anteriores; com erro comum quando a última teve resposta e o arquivo
   * não pode tocar (ou não se sabe qual input novo é o dele).
   */
  carregar(chave: string, caminho: string): Promise<void> {
    return this.serializar(() => this.carregarAgora(chave, caminho));
  }

  descarregar(chave: string): Promise<void> {
    return this.serializar(() => this.descarregarAgora(chave));
  }

  /**
   * Remove inputs `PO·` que não foram carregados (nem adotados) por esta instância e não estão no programa; devolve os
   * títulos removidos. Depois de um reinício, o que o motor ainda precisa só deixa de ser órfão quando o `carregar`
   * o adota: chame depois que o motor recarregou o que precisa.
   */
  removerOrfaos(): Promise<string[]> {
    return this.serializar(() => this.removerOrfaosAgora());
  }

  /**
   * O vMix foi reaberto (pelo vigia): os inputs `PO·` sumiram e nada do que esta instância lembra sobre eles vale mais.
   * Entra na fila, depois da carga em andamento, e esvazia as chaves guardadas, os inputs criados, as cargas abandonadas,
   * as sem resposta e o último pedido de gravação. Não fala com o vMix.
   */
  esquecerInputs(): Promise<void> {
    return this.serializar(async () => {
      this.guardados.clear();
      this.proprios.clear();
      this.abandonadas = [];
      this.semRespostaNaAbertura.clear();
      this.semRespostaNoAddInput.clear();
      this.ultimoPedidoDeGravacao = null;
    });
  }

  async colocarNoAr(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void> {
    const rotulo = rotuloVmix(fonte);
    const referencia = this.referenciaDe(fonte);
    if (referencia === undefined) throw new Error(`vMix colocar no ar ${rotulo}: arquivo não carregado`);
    const estado = await this.cliente.estado();
    const input = acharInput(estado, referencia);
    // Contrato da porta: rejeitar, sem transição, quando o input não pode tocar.
    if (!input) throw new Error(`vMix colocar no ar ${rotulo}: o input ${referencia} não existe no vMix`);

    // Já no programa (reenvio do executor, ou serviço reiniciado que adotou o input no ar): nada de novo corte nem
    // de SetPosition, que seria um salto visível no vídeo no ar. O Play continua, para o vídeo não ficar parado.
    const jaNoAr = estado.ativo === input.number;
    const carregado = fonte.tipo === 'carregado';
    if (carregado && !jaNoAr && posicaoMs > 0) {
      await this.cliente.funcao('SetPosition', { Input: input.key, Value: Math.round(posicaoMs) });
    }
    if (carregado || (fonte.tipo === 'fixo' && fonte.papel === 'contingencia')) {
      await this.cliente.funcao('Play', { Input: input.key });
    }
    const descricao = `${input.number} "${input.title}"`;
    if (jaNoAr) {
      this.log.info(`vMix: ${descricao} já estava no programa (sem nova transição)`);
      return;
    }
    await this.transicionar(input.key, transicao);
    // Logo depois de o vMix aceitar a transição: a hora desta linha, menos a da grade, é o atraso do corte.
    const posicao = carregado ? `, posição ${descreverPosicao(posicaoMs)}` : '';
    this.log.info(`vMix: no ar ${descricao} (${descreverTransicao(transicao)}${posicao})`);
  }

  /**
   * O vídeo da vez da lista da contingência (`inputs.contingencia`) no estado lido em `lido`: onde ele começou e quando
   * acaba, se a lista está no programa e tocando. Só lê o estado que o runtime já tem; não fala com o vMix.
   */
  videoDaContingencia(estado: EstadoVmix, lido: number): LeituraDoVideo {
    return videoDaVez(estado, this.fixos.contingencia, lido);
  }

  /**
   * Idempotente pelo estado do vMix, menos até `atrasoGravacaoMs` (1 s) depois do pedido oposto desta instância: o
   * `<recording>` atrasa (spike S5: continua `True` ~60 ms depois do `StopRecording` e `False` ~0,1 s depois do
   * `StartRecording`), e o executor para e inicia na hora entre dois itens seguidos com gravação.
   */
  async iniciarGravacao(): Promise<void> {
    if (!this.logoDepoisDe('parar') && (await this.cliente.estado()).gravando) return;
    await this.cliente.funcao('StartRecording');
    this.ultimoPedidoDeGravacao = { pedido: 'iniciar', em: Date.now() };
  }

  /** Como `iniciarGravacao`, ao contrário. */
  async pararGravacao(): Promise<void> {
    if (!this.logoDepoisDe('iniciar') && !(await this.cliente.estado()).gravando) return;
    await this.cliente.funcao('StopRecording');
    this.ultimoPedidoDeGravacao = { pedido: 'parar', em: Date.now() };
  }

  /** O último pedido de gravação aceito foi `pedido`, há menos de `atrasoGravacaoMs`: o estado do vMix ainda atrasa. */
  private logoDepoisDe(pedido: 'iniciar' | 'parar'): boolean {
    const ultimo = this.ultimoPedidoDeGravacao;
    return ultimo !== null && ultimo.pedido === pedido && Date.now() - ultimo.em < this.atrasoGravacaoMs;
  }

  private serializar<T>(tarefa: () => Promise<T>): Promise<T> {
    const execucao = this.fila.then(tarefa);
    this.fila = execucao.then(
      () => undefined,
      () => undefined,
    );
    return execucao;
  }

  private referenciaDe(fonte: FonteVmix): string | undefined {
    switch (fonte.tipo) {
      case 'carregado':
        return this.guardados.get(fonte.chave);
      case 'srt':
        return fonte.input;
      case 'fixo':
        return this.fixos[fonte.papel];
    }
  }

  private async transicionar(key: string, transicao: Transicao): Promise<void> {
    switch (transicao.tipo) {
      case 'corte':
        await this.cliente.funcao('Cut', { Input: key });
        return;
      case 'fade':
        await this.cliente.funcao('Fade', { Input: key, Duration: transicao.duracaoMs });
        return;
      case 'stinger':
        await this.cliente.funcao(`Stinger${transicao.numero}`, { Input: key });
        return;
    }
  }

  /**
   * Rejeita com `VmixSemResposta` quando uma espera (a primeira leitura, o input aparecer, o arquivo abrir) terminou com
   * a última tentativa sem resposta do vMix: o motor tenta de novo. Arquivo que não abre, input que não aparece e dúvida
   * sobre de quem é o input novo, com o vMix respondendo, são erros comuns. Depois de um `AddInput` sem resposta, a
   * carga seguinte do mesmo caminho adota o input que ele criou, se achar um só, em vez de mandar outro.
   */
  private async carregarAgora(chave: string, caminho: string): Promise<void> {
    const titulo = tituloCarga(chave, caminho);
    // Uma queda curta do vMix não pode virar falha do arquivo: lê até o limite.
    const inicial = await this.esperarAte(() => this.cliente.estado());
    const antes = inicial.valor;
    if (!antes) {
      const texto = `vMix carregar ${chave}: vMix sem resposta em ${this.esperaCargaMs} ms (${mensagem(inicial.erro)})`;
      throw inicial.erro instanceof VmixSemResposta ? new VmixSemResposta(texto) : new Error(texto);
    }

    // Reinício do serviço: o input deste arquivo já está no vMix (talvez no ar). Adota, não cria outro.
    const existentes = antes.inputs.filter((i) => i.title === titulo);
    if (existentes.length > 0) {
      await this.adotar(chave, titulo, existentes, antes.ativo);
      return;
    }
    const retomado = this.retomarSemResposta(titulo, antes) ?? this.criadoSemResposta(chave, caminho, antes);
    if (retomado) await this.abrirERenomear(chave, caminho, titulo, retomado);
    else await this.criar(chave, caminho, titulo, antes);
  }

  /**
   * O input que o `AddInput` sem resposta deste caminho criou: o único input novo com o nome do arquivo desde aquela
   * tentativa (é nosso, como o de `criar`). Mais de um é dúvida: rejeita sem mexer em nenhum, como `criar`. Nenhum:
   * `undefined`, e a carga manda o `AddInput` de novo. A tentativa é usada uma vez.
   */
  private criadoSemResposta(chave: string, caminho: string, estado: EstadoVmix): InputVmix | undefined {
    const tentativa = this.semRespostaNoAddInput.get(caminho);
    if (tentativa === undefined) return undefined;
    this.semRespostaNoAddInput.delete(caminho);
    if (Date.now() - tentativa.em >= this.lembrarAbandonoMs) return undefined;
    const novos = this.novosInputs(estado, tentativa.chavesAntes, caminho);
    if (novos.ambiguo) throw duvidaSobreONovo(chave, caminho);
    return novos.achado;
  }

  /**
   * O input que a carga anterior deste título criou e não viu abrir (o vMix parou de responder), se ainda existe com o
   * título da criação: é nosso e pode já ter aberto. Usado uma vez; renomeado pelo operador, deixa de ser nosso.
   */
  private retomarSemResposta(titulo: string, estado: EstadoVmix): InputVmix | undefined {
    const key = this.semRespostaNaAbertura.get(titulo);
    if (key === undefined) return undefined;
    this.semRespostaNaAbertura.delete(titulo);
    const input = estado.inputs.find((i) => i.key === key);
    if (input && this.proprios.get(key) === input.title) return input;
    this.proprios.delete(key);
    return undefined;
  }

  /** Adota o input `PO·` que já existe, desde que o arquivo esteja aberto (duração > 0); senão rejeita. */
  private async adotar(chave: string, titulo: string, existentes: InputVmix[], ativo: number | null): Promise<void> {
    const escolhido = existentes.find((i) => i.number === ativo) ?? existentes.find((i) => i.duracaoMs > 0) ?? existentes[0];
    if (escolhido.duracaoMs <= 0) {
      // O vMix pode ter recarregado o preset com a pasta de rede ainda sem montar: dá tempo de abrir. Se não abrir,
      // um input morto não pode ir ao ar.
      const { aberto, leitura, erro } = await this.esperarAbrir(escolhido.key);
      if (!aberto) {
        if (!leitura && erro instanceof VmixSemResposta) {
          // Sem resposta no fim da espera: não se sabe se abriu. Fica como está; a próxima carga o adota de novo.
          throw new VmixSemResposta(`vMix carregar ${chave}: vMix sem resposta enquanto "${titulo}" abria (${mensagem(erro)})`);
        }
        await this.removerSeSeguro(leitura, 'o arquivo não abriu');
        throw new Error(
          `vMix carregar ${chave}: o input "${titulo}" já existe, mas o arquivo não abriu (duração 0 em ${this.esperaCargaMs} ms)`,
        );
      }
    }
    this.guardados.set(chave, escolhido.key);
    this.log.info(`vMix: adotei o input "${titulo}" que já estava carregado`);
  }

  private async criar(chave: string, caminho: string, titulo: string, antes: EstadoVmix): Promise<void> {
    const chavesAntes = new Set(antes.inputs.map((i) => i.key));
    let erroDoAdd: unknown;
    try {
      await this.cliente.funcao('AddInput', { Value: `Video|${caminho}` });
    } catch (e) {
      // Pode ter sido só a resposta que se perdeu (o vMix cria o input e demora a responder): espera ele aparecer.
      erroDoAdd = e;
      this.log.erro(`vMix: AddInput de ${caminho} deu erro (${mensagem(e)}); espero o input aparecer`);
    }

    const avisados = new Set<string>();
    const situacao = { ambiguo: false };
    const aparecido = await this.esperarAte(async () => {
      const novos = this.novosInputs(await this.cliente.estado(), chavesAntes, caminho);
      for (const estranho of novos.abandonados) {
        if (avisados.has(estranho.key)) continue;
        avisados.add(estranho.key);
        this.log.erro(
          `vMix: o input novo "${estranho.title}" parece de uma carga abandonada; não é meu e não mexi nele`,
        );
      }
      situacao.ambiguo = novos.ambiguo;
      return novos.achado;
    });
    const novo = aparecido.valor;
    if (!novo) {
      // O `AddInput` pode ainda estar a caminho: o input que aparecer depois com este nome não é de outra carga.
      this.abandonar(caminho);
      if (aparecido.erro instanceof VmixSemResposta) {
        // A espera acabou sem resposta: o input pode ter aparecido. A nova tentativa do motor carrega de novo, e procura
        // esse input antes de mandar outro `AddInput` (`criadoSemResposta`).
        this.semRespostaNoAddInput.set(caminho, { chavesAntes, em: Date.now() });
        const doAdd = erroDoAdd === undefined ? '' : `; AddInput: ${mensagem(erroDoAdd)}`;
        throw new VmixSemResposta(
          `vMix carregar ${chave}: vMix sem resposta em ${this.esperaCargaMs} ms (${mensagem(aparecido.erro)}${doAdd})`,
        );
      }
      // O vMix respondia e o input não apareceu: o `AddInput` foi recusado ou não deu em nada.
      if (erroDoAdd !== undefined) throw new Error(`vMix carregar ${chave}: ${mensagem(erroDoAdd)}`);
      if (aparecido.erro !== undefined) {
        throw new Error(`vMix carregar ${chave}: vMix sem resposta em ${this.esperaCargaMs} ms (${mensagem(aparecido.erro)})`);
      }
      if (situacao.ambiguo) throw duvidaSobreONovo(chave, caminho);
      throw new Error(`vMix carregar ${chave}: o input de ${caminho} não apareceu em ${this.esperaCargaMs} ms`);
    }

    await this.abrirERenomear(chave, caminho, titulo, novo);
  }

  /**
   * O arquivo precisa abrir (duração > 0). Se não abrir, o input criado (pelo nome do arquivo entre as keys novas, com
   * a fila garantindo que nenhuma outra carga mexe ao mesmo tempo) é removido, desde que o estado seja conhecido e
   * atual: input morto no vMix não pode ir ao ar. Se a espera acabar sem resposta do vMix, o input fica, guardado para
   * a próxima carga do mesmo título retomar.
   */
  private async abrirERenomear(chave: string, caminho: string, titulo: string, novo: InputVmix): Promise<void> {
    this.proprios.set(novo.key, novo.title);
    const { aberto, leitura, erro } = await this.esperarAbrir(novo.key);
    if (!aberto) {
      if (!leitura && erro instanceof VmixSemResposta) {
        this.semRespostaNaAbertura.set(titulo, novo.key);
        this.log.erro(`vMix: sem resposta enquanto ${caminho} abria; o input "${novo.title}" fica para a próxima tentativa`);
        throw new VmixSemResposta(
          `vMix carregar ${chave}: vMix sem resposta enquanto o arquivo abria (${this.esperaCargaMs} ms): ${caminho}`,
        );
      }
      await this.removerSeSeguro(leitura, 'o arquivo não abriu');
      this.proprios.delete(novo.key);
      throw new Error(
        leitura
          ? `vMix carregar ${chave}: o arquivo não abriu (duração 0 em ${this.esperaCargaMs} ms): ${caminho}`
          : `vMix carregar ${chave}: vMix sem resposta enquanto o arquivo abria (${this.esperaCargaMs} ms): ${caminho}`,
      );
    }

    this.guardados.set(chave, novo.key);
    try {
      await this.cliente.funcao('SetInputName', { Input: novo.key, Value: titulo });
      this.log.info(`vMix: carreguei ${caminho} como "${titulo}"`);
    } catch (e) {
      this.log.erro(`vMix: não consegui renomear o input de ${caminho} para "${titulo}": ${mensagem(e)}`);
    }
  }

  /**
   * O input que o `AddInput` criou: o único entre as keys novas com o nome do arquivo. Input novo com outro nome é de
   * outra pessoa ou de uma carga abandonada que o vMix só agora executou: nunca é escolhido. Nome repetido entre os
   * novos, ou nome igual ao de uma carga abandonada, é dúvida (`ambiguo`): não é de ninguém que se possa renomear.
   * `abandonados`: os novos com nome de carga abandonada, para o log.
   */
  private novosInputs(
    estado: EstadoVmix,
    chavesAntes: ReadonlySet<string>,
    caminho: string,
  ): { achado: InputVmix | undefined; ambiguo: boolean; abandonados: InputVmix[] } {
    const novos = estado.inputs.filter((i) => !chavesAntes.has(i.key));
    const nomes = nomesDoArquivo(caminho);
    const doArquivo = novos.filter((i) => nomes.includes(i.title.trim().toLowerCase()));
    const abandonados = novos.filter((i) => this.nomeAbandonado(i.title, caminho));
    if (doArquivo.length === 1 && !abandonados.includes(doArquivo[0])) {
      return { achado: doArquivo[0], ambiguo: false, abandonados };
    }
    return { achado: undefined, ambiguo: doArquivo.length > 0, abandonados };
  }

  private abandonar(caminho: string): void {
    this.abandonadas.push({ caminho, nomes: nomesDoArquivo(caminho), em: Date.now() });
  }

  /**
   * O título é o nome de uma carga abandonada de **outro** arquivo (outra pasta, mesmo nome). A do mesmo arquivo não
   * conta: a nova tentativa depois de um vMix sem resposta pode ficar com qualquer input dele, porque o conteúdo é o
   * mesmo (o input que chegou tarde fica de fora, sem ser tocado).
   */
  private nomeAbandonado(titulo: string, caminho: string): boolean {
    const agora = Date.now();
    this.abandonadas = this.abandonadas.filter((a) => agora - a.em < this.lembrarAbandonoMs);
    const nome = titulo.trim().toLowerCase();
    return this.abandonadas.some((a) => a.caminho !== caminho && a.nomes.includes(nome));
  }

  /**
   * Tenta até dar certo (valor definido) ou até `esperaCargaMs`. Tentativa que lança conta como "ainda não" e vai para o
   * log; `erro` é o da última tentativa (indefinido se ela não lançou).
   */
  private async esperarAte<T>(tentar: () => Promise<T | undefined>): Promise<{ valor?: T; erro?: unknown }> {
    const limite = Date.now() + this.esperaCargaMs;
    for (;;) {
      let erro: unknown;
      try {
        const valor = await tentar();
        if (valor !== undefined) return { valor };
      } catch (e) {
        erro = e;
        this.log.erro(`vMix: ${mensagem(e)}; tento de novo`);
      }
      const restante = limite - Date.now();
      if (restante <= 0) return { erro };
      await dormir(Math.min(this.intervaloMs, restante));
    }
  }

  /**
   * Espera o input (por key) ter duração > 0. `leitura` só vem quando a última tentativa leu o estado: é o único caso
   * em que se sabe o que há no vMix agora (com a leitura falhando, nada de decidir remoção por dado velho); sem ela,
   * `erro` é o da última tentativa.
   */
  private async esperarAbrir(key: string): Promise<{ aberto?: InputVmix; leitura?: Leitura; erro?: unknown }> {
    const ultima: { leitura?: Leitura } = {};
    const { valor, erro } = await this.esperarAte(async () => {
      ultima.leitura = undefined;
      const estado = await this.cliente.estado();
      const input = estado.inputs.find((i) => i.key === key);
      ultima.leitura = { input, ativo: estado.ativo };
      return input && input.duracaoMs > 0 ? input : undefined;
    });
    return { aberto: valor, leitura: ultima.leitura, erro };
  }

  /** Só o nosso: `PO·`, ou o input que criamos e que ainda tem o título da criação (rename que falhou). */
  private podeRemover(input: InputVmix): boolean {
    return ehPlayout(input) || this.proprios.get(input.key) === input.title;
  }

  /**
   * Remove o input que não abriu, só com leitura atual do estado, input do playout e fora do programa. Em qualquer
   * outra situação (estado desconhecido, programa desconhecido, no ar, título que não é nosso) deixa como está e
   * registra. Falha de remoção só vai para o log.
   */
  private async removerSeSeguro(leitura: Leitura | undefined, motivo: string): Promise<void> {
    const input = leitura?.input;
    if (!leitura || !input) {
      this.log.erro(`vMix: não removi o input que não abriu: o estado atual do vMix não é conhecido`);
      return;
    }
    if (leitura.ativo === null) {
      this.log.erro(`vMix: não removi o input "${input.title}" (${motivo}): o XML não diz qual input está no programa`);
      return;
    }
    if (leitura.ativo === input.number) {
      this.log.erro(`vMix: não removi o input "${input.title}" (${motivo}): está no programa`);
      return;
    }
    if (!this.podeRemover(input)) {
      this.log.erro(`vMix: não removi o input "${input.title}" (${motivo}): o título não é do playout`);
      return;
    }
    try {
      await this.cliente.funcao('RemoveInput', { Input: input.key });
      this.log.erro(`vMix: removi o input "${input.title}" (${motivo})`);
    } catch (e) {
      this.log.erro(`vMix: não consegui remover o input "${input.title}" (${motivo}): ${mensagem(e)}`);
    }
  }

  private async descarregarAgora(chave: string): Promise<void> {
    const guardada = this.guardados.get(chave);
    const estado = await this.cliente.estado();

    // Alvos: o input guardado da chave (só se ainda é nosso: `PO·`, ou criado por esta instância e ainda com o título da
    // criação) e qualquer `PO·<chave>·hash8`.
    const alvos = new Map<string, InputVmix>();
    const meu = guardada === undefined ? undefined : estado.inputs.find((i) => i.key === guardada);
    if (meu && this.podeRemover(meu)) alvos.set(meu.key, meu);
    for (const input of estado.inputs) if (ehDaChave(input, chave)) alvos.set(input.key, input);
    if (alvos.size === 0) {
      this.guardados.delete(chave);
      return;
    }

    if (estado.ativo === null) {
      this.log.erro(`vMix: não removi o input de ${chave}: o XML não diz qual input está no programa`);
      return;
    }
    for (const input of alvos.values()) {
      if (estado.ativo === input.number) {
        // O motor acha que ele não está no ar, mas o vMix diz que está: o ar vale mais que a memória.
        this.log.erro(`vMix: não removi o input "${input.title}" de ${chave}: está no programa`);
        // Sem a chave guardada, `removerOrfaos` o limpa quando sair do programa.
        this.guardados.delete(chave);
        continue;
      }
      await this.cliente.funcao('RemoveInput', { Input: input.key });
      this.proprios.delete(input.key);
      this.log.info(`vMix: removi o input "${input.title}" de ${chave}`);
    }
    if (this.guardados.get(chave) === guardada) this.guardados.delete(chave);
  }

  private async removerOrfaosAgora(): Promise<string[]> {
    const estado = await this.cliente.estado();
    const meus = new Set(this.guardados.values());
    const orfaos = estado.inputs.filter((i) => ehPlayout(i) && !meus.has(i.key));
    if (orfaos.length > 0 && estado.ativo === null) {
      this.log.erro('vMix: não removi órfãos: o XML não diz qual input está no programa');
      return [];
    }
    const removidos: string[] = [];
    for (const input of orfaos) {
      if (estado.ativo === input.number) continue;
      try {
        await this.cliente.funcao('RemoveInput', { Input: input.key });
        removidos.push(input.title);
        this.log.info(`vMix: removi o input órfão "${input.title}"`);
      } catch (e) {
        this.log.erro(`vMix: não consegui remover o input órfão "${input.title}": ${mensagem(e)}`);
      }
    }
    return removidos;
  }
}
