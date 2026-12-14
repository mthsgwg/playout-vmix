import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { acharInput, EstadoVmix, InputVmix } from '../vmix/estado-vmix';

const DURACAO_PADRAO_MS = 60_000;

const escapar = (texto: string): string =>
  texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/**
 * vMix de mentira em `node:http` (porta 0) com um modelo mínimo do estado, para os testes dos adaptadores.
 * Os campos `inputs`, `ativo`, `externo` e `gravando` são o modelo: o teste os lê e escreve à vontade, e
 * cada `GET /api/` devolve o XML do que estiver lá. Diferenças do vMix de verdade: os números dos inputs
 * não são renumerados quando um é removido; sem `Input` o `Cut`/`Play`/... não faz nada (não há preview).
 */
export class VmixHttpFalso {
  /** Toda função chamada (`GET /api/?Function=...`), em ordem, mesmo as que respondem 500. */
  readonly chamadas: Array<{ nome: string; params: Record<string, string>; em: number }> = [];
  /** Quantas vezes o estado (`GET /api/` sem `Function`) foi lido. */
  leiturasDeEstado = 0;

  inputs: InputVmix[] = [];
  ativo: number | null = null;
  externo = true;
  gravando = false;
  /**
   * Chamado a cada função que chega, antes do efeito (o vMix que responde a umas chamadas e não a outras): devolve um
   * status HTTP para responder sem aplicar o efeito (ex.: 500 só no `Play` de um input) ou nada para seguir normalmente.
   * Pode mexer no falso (ex.: `travar` no `AddInput` de um arquivo).
   */
  aoReceber?: (nome: string, params: Record<string, string>) => number | undefined;

  private servidor: Server | null = null;
  private readonly duracoes = new Map<string, number | null>();
  private readonly imagens = new Map<string, string>();
  private readonly falhas = new Set<string>();
  private atrasoMs = 0;
  private ultimoNumero = 0;
  private readonly adiadas = new Set<{ timer: NodeJS.Timeout; resposta: ServerResponse }>();

  /** Sobe o servidor em uma porta livre e devolve a URL (`http://127.0.0.1:<porta>`). */
  async iniciar(): Promise<string> {
    const servidor = createServer((req, res) => void this.atender(req, res));
    this.servidor = servidor;
    await new Promise<void>((resolve, reject) => {
      servidor.once('error', reject);
      servidor.listen(0, '127.0.0.1', resolve);
    });
    return `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  }

  /** Encerra o servidor, corta as respostas adiadas e fecha as conexões. Pode ser chamado mais de uma vez. */
  async parar(): Promise<void> {
    const servidor = this.servidor;
    if (!servidor) return;
    this.servidor = null;
    for (const adiada of this.adiadas) {
      clearTimeout(adiada.timer);
      adiada.resposta.destroy();
    }
    this.adiadas.clear();
    servidor.closeAllConnections();
    await new Promise<void>((resolve) => servidor.close(() => resolve()));
  }

  /** Duração que o `AddInput` do arquivo vai ter; `null` = arquivo que não abre (o input nasce com duração 0). */
  duracaoDe(caminho: string, ms: number | null): void {
    this.duracoes.set(caminho, ms);
  }

  /** Conteúdo que o `SnapshotInput` do input (por key) grava no arquivo pedido. Sem isso, não grava nada. */
  imagemDe(key: string, conteudo: string): void {
    this.imagens.set(key, conteudo);
  }

  /**
   * As respostas seguintes (funções e estado) demoram `ms`, até chamar `travar(0)`. Só a resposta atrasa: o efeito do
   * comando vale na chegada, como num vMix que executou e demora a responder (o cliente dá timeout, mas o input já foi
   * criado, renomeado, removido...).
   */
  travar(ms: number): void {
    this.atrasoMs = ms;
  }

  /** A função passa a responder 500, sem aplicar o efeito; `falhar(nome, false)` desfaz. */
  falhar(nome: string, falha = true): void {
    if (falha) this.falhas.add(nome);
    else this.falhas.delete(nome);
  }

  private modelo(): EstadoVmix {
    return {
      versao: '29.0.0.49',
      edicao: '4K',
      inputs: this.inputs,
      ativo: this.ativo,
      externo: this.externo,
      gravando: this.gravando,
    };
  }

  private xml(): string {
    const inputs = this.inputs
      .map(
        (i) =>
          // Como o vMix de verdade, sempre com o `shortTitle`: o nome sem o arquivo da vez (lista) ou igual ao título.
          `<input key="${escapar(i.key)}" number="${i.number}" type="${escapar(i.type)}" title="${escapar(i.title)}" ` +
          `shortTitle="${escapar(i.shortTitle ?? i.title)}" ` +
          `state="${escapar(i.state)}" position="${i.posicaoMs}" duration="${i.duracaoMs}" ` +
          `meterF1="${i.meterF1}" meterF2="${i.meterF2}">${escapar(i.title)}</input>`,
      )
      .join('');
    const booleano = (valor: boolean): string => (valor ? 'True' : 'False');
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<vmix><version>29.0.0.49</version><edition>4K</edition><inputs>${inputs}</inputs>` +
      (this.ativo === null ? '' : `<active>${this.ativo}</active>`) +
      `<external>${booleano(this.externo)}</external><recording>${booleano(this.gravando)}</recording></vmix>`
    );
  }

  private async atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://vmix.falso');
    if (url.pathname !== '/api' && url.pathname !== '/api/') {
      this.responder(res, 404, 'não encontrado');
      return;
    }
    const nome = url.searchParams.get('Function');
    if (nome === null) {
      this.leiturasDeEstado += 1;
      this.responder(res, 200, this.xml(), 'text/xml; charset=utf-8');
      return;
    }
    const params: Record<string, string> = {};
    for (const [chave, valor] of url.searchParams) if (chave !== 'Function') params[chave] = valor;
    this.chamadas.push({ nome, params, em: Date.now() });

    const status = this.aoReceber?.(nome, params);
    if (status !== undefined) {
      this.responder(res, status, `Function ${nome} failed`);
      return;
    }
    if (this.falhas.has(nome)) {
      this.responder(res, 500, `Function ${nome} failed`);
      return;
    }
    await this.aplicar(nome, params);
    this.responder(res, 200, 'Function completed successfully.');
  }

  private responder(res: ServerResponse, status: number, corpo: string, tipo = 'text/plain; charset=utf-8'): void {
    if (!this.servidor) {
      res.destroy(); // `parar()` aconteceu enquanto a chamada era aplicada
      return;
    }
    const enviar = (): void => {
      res.writeHead(status, { 'Content-Type': tipo });
      res.end(corpo);
    };
    if (this.atrasoMs <= 0) {
      enviar();
      return;
    }
    const adiada = {
      resposta: res,
      timer: setTimeout(() => {
        this.adiadas.delete(adiada);
        enviar();
      }, this.atrasoMs),
    };
    this.adiadas.add(adiada);
  }

  private async aplicar(nome: string, params: Record<string, string>): Promise<void> {
    const alvo = params.Input === undefined ? undefined : acharInput(this.modelo(), params.Input);
    switch (nome) {
      case 'AddInput':
        this.adicionar(params.Value ?? '');
        break;
      case 'RemoveInput':
        if (alvo) {
          this.inputs = this.inputs.filter((i) => i !== alvo);
          if (this.ativo === alvo.number) this.ativo = null;
        }
        break;
      case 'SetInputName':
        if (alvo && params.Value !== undefined) alvo.title = params.Value;
        break;
      case 'Cut':
      case 'Fade':
      case 'Stinger1':
      case 'Stinger2':
      case 'Stinger3':
      case 'Stinger4':
        if (alvo) this.ativo = alvo.number;
        break;
      case 'Play':
        if (alvo) alvo.state = 'Running';
        break;
      case 'SetPosition':
        if (alvo && Number.isFinite(Number(params.Value))) alvo.posicaoMs = Number(params.Value);
        break;
      case 'StartRecording':
        this.gravando = true;
        break;
      case 'StopRecording':
        this.gravando = false;
        break;
      case 'SnapshotInput': {
        const conteudo = alvo ? this.imagens.get(alvo.key) : undefined;
        // O vMix responde 200 mesmo quando não consegue gravar (pasta sem permissão): o arquivo só não aparece.
        if (conteudo !== undefined && params.Value) await writeFile(params.Value, conteudo).catch(() => undefined);
        break;
      }
    }
  }

  private adicionar(valor: string): void {
    const separador = valor.indexOf('|');
    if (separador < 0) return;
    const tipo = valor.slice(0, separador) || 'Video';
    const caminho = valor.slice(separador + 1);
    const duracao = this.duracoes.has(caminho) ? this.duracoes.get(caminho) : DURACAO_PADRAO_MS;
    this.ultimoNumero = Math.max(this.ultimoNumero, ...this.inputs.map((i) => i.number)) + 1;
    this.inputs.push({
      key: randomUUID(),
      number: this.ultimoNumero,
      title: caminho.split(/[\\/]/).pop() ?? caminho,
      type: tipo,
      state: 'Paused',
      posicaoMs: 0,
      duracaoMs: duracao ?? 0,
      meterF1: 0,
      meterF2: 0,
    });
  }
}
