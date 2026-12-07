import { createHash } from 'node:crypto';
import { FonteVmix, PortaVmix, rotuloVmix, Transicao } from '../../motor';
import { Registrador, registradorMudo } from '../registrador';
import { ClienteVmix } from './cliente-vmix';
import { acharInput, EstadoVmix, InputVmix } from './estado-vmix';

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

export class AdaptadorVmix implements PortaVmix {
  private readonly esperaCargaMs: number;
  private readonly intervaloMs: number;
  private readonly log: Registrador;
  /** Chave do motor -> key do input no vMix, dos inputs carregados ou adotados por esta instância. */
  private readonly guardados = new Map<string, string>();
  /** Keys dos inputs que esta instância criou com `AddInput` (vale mesmo que o título não tenha virado `PO·`). */
  private readonly proprios = new Set<string>();
  /** Cargas, descargas e limpeza de órfãos em fila: nunca duas ao mesmo tempo. Nunca rejeita. */
  private fila: Promise<void> = Promise.resolve();

  constructor(
    private readonly cliente: ClienteVmix,
    private readonly fixos: InputsFixos,
    opcoes: { esperaCargaMs?: number; intervaloMs?: number; log?: Registrador } = {},
  ) {
    this.esperaCargaMs = opcoes.esperaCargaMs ?? 10_000;
    this.intervaloMs = opcoes.intervaloMs ?? 100;
    this.log = opcoes.log ?? registradorMudo;
  }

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
    if (!jaNoAr) await this.transicionar(input.key, transicao);
  }

  async iniciarGravacao(): Promise<void> {
    if ((await this.cliente.estado()).gravando) return;
    await this.cliente.funcao('StartRecording');
  }

  async pararGravacao(): Promise<void> {
    if (!(await this.cliente.estado()).gravando) return;
    await this.cliente.funcao('StopRecording');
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

  private async carregarAgora(chave: string, caminho: string): Promise<void> {
    const titulo = tituloCarga(chave, caminho);
    const antes = await this.cliente.estado();

    // Reinício do serviço: o input deste arquivo já está no vMix (talvez no ar). Adota, não cria outro.
    const existentes = antes.inputs.filter((i) => i.title === titulo);
    const existente = existentes.find((i) => i.number === antes.ativo) ?? existentes[0];
    if (existente) {
      this.guardados.set(chave, existente.key);
      this.log.info(`vMix: adotei o input "${titulo}" que já estava carregado`);
      return;
    }

    const chavesAntes = new Set(antes.inputs.map((i) => i.key));
    let erroDoAdd: unknown;
    try {
      await this.cliente.funcao('AddInput', { Value: `Video|${caminho}` });
    } catch (e) {
      // Pode ter sido só a resposta que se perdeu (o vMix cria o input e demora a responder): espera ele aparecer.
      erroDoAdd = e;
      this.log.erro(`vMix: AddInput de ${caminho} deu erro (${mensagem(e)}); espero o input aparecer`);
    }

    let ambiguo = false;
    const novo = await this.esperarAte(async () => {
      const achados = this.novosInputs(await this.cliente.estado(), chavesAntes, caminho);
      ambiguo = achados === 'ambiguo';
      return achados === 'ambiguo' ? undefined : achados;
    });
    if (!novo) {
      if (erroDoAdd !== undefined) throw erroDoAdd;
      throw new Error(
        ambiguo
          ? `vMix carregar ${chave}: apareceu input novo, mas não dá para ter certeza de que é o de ${caminho}; não mexi em nenhum`
          : `vMix carregar ${chave}: o input de ${caminho} não apareceu em ${this.esperaCargaMs} ms`,
      );
    }

    // O arquivo precisa abrir (duração > 0). Se não abrir, o input criado agora (pela diferença de keys, com a fila
    // garantindo que é o nosso) é removido: input morto no vMix não pode ir ao ar.
    let visto: InputVmix | undefined = novo;
    let ativo: EstadoVmix['ativo'] = antes.ativo;
    const aberto = await this.esperarAte(async () => {
      const estado = await this.cliente.estado();
      visto = estado.inputs.find((i) => i.key === novo.key);
      ativo = estado.ativo;
      return visto && visto.duracaoMs > 0 ? visto : undefined;
    });
    if (!aberto) {
      if (visto && ativo !== visto.number) await this.removerRecemCriado(visto);
      throw new Error(`vMix carregar ${chave}: o arquivo não abriu (duração 0 em ${this.esperaCargaMs} ms): ${caminho}`);
    }

    this.proprios.add(novo.key);
    this.guardados.set(chave, novo.key);
    try {
      await this.cliente.funcao('SetInputName', { Input: novo.key, Value: titulo });
      this.log.info(`vMix: carreguei ${caminho} como "${titulo}"`);
    } catch (e) {
      this.log.erro(`vMix: não consegui renomear o input de ${caminho} para "${titulo}": ${mensagem(e)}`);
    }
  }

  /**
   * O input que o `AddInput` criou: o único com key que não existia antes e o nome do arquivo (ou, se o vMix o nomeou
   * de outro jeito, o único novo do tipo Video). Com o operador mexendo no vMix ao mesmo tempo, qualquer dúvida é
   * `'ambiguo'`: não é de ninguém que se possa renomear nem remover.
   */
  private novosInputs(
    estado: EstadoVmix,
    chavesAntes: ReadonlySet<string>,
    caminho: string,
  ): InputVmix | 'ambiguo' | undefined {
    const novos = estado.inputs.filter((i) => !chavesAntes.has(i.key));
    if (novos.length === 0) return undefined;
    const nomes = nomesDoArquivo(caminho);
    const doArquivo = novos.filter((i) => nomes.includes(i.title.trim().toLowerCase()));
    if (doArquivo.length > 0) return doArquivo.length === 1 ? doArquivo[0] : 'ambiguo';
    return novos.length === 1 && novos[0].type === 'Video' ? novos[0] : 'ambiguo';
  }

  /** Tenta até achar (ou até `esperaCargaMs`); leitura de estado que falha conta como "ainda não" e vai para o log. */
  private async esperarAte<T>(tentar: () => Promise<T | undefined>): Promise<T | undefined> {
    const limite = Date.now() + this.esperaCargaMs;
    for (;;) {
      try {
        const resultado = await tentar();
        if (resultado !== undefined) return resultado;
      } catch (e) {
        this.log.erro(`vMix: ${mensagem(e)}; tento de novo`);
      }
      const restante = limite - Date.now();
      if (restante <= 0) return undefined;
      await dormir(Math.min(this.intervaloMs, restante));
    }
  }

  /** O input que `carregar` acabou de criar e que não abriu. Falha de remoção só vai para o log. */
  private async removerRecemCriado(input: InputVmix): Promise<void> {
    try {
      await this.cliente.funcao('RemoveInput', { Input: input.key });
      this.log.erro(`vMix: removi o input "${input.title}" (o arquivo não abriu)`);
    } catch (e) {
      this.log.erro(`vMix: não consegui remover o input "${input.title}" que não abriu: ${mensagem(e)}`);
    }
  }

  private async descarregarAgora(chave: string): Promise<void> {
    const guardada = this.guardados.get(chave);
    const estado = await this.cliente.estado();

    // Alvos: o input guardado da chave (só se ainda é nosso: `PO·` ou criado por esta instância) e qualquer `PO·<chave>·hash8`.
    const alvos = new Map<string, InputVmix>();
    const meu = guardada === undefined ? undefined : estado.inputs.find((i) => i.key === guardada);
    if (meu && (ehPlayout(meu) || this.proprios.has(meu.key))) alvos.set(meu.key, meu);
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
