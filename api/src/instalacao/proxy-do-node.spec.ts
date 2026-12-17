import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/**
 * O proxy da emissora pelas opções do próprio Node (desenho "Proxy da emissora"): com as variáveis que o
 * `deploy\avisos.bat` põe no ambiente do serviço, o `fetch` da central passa pelo proxy (CONNECT) e os pedidos `http://`
 * locais (o axios do vMix e do NTV-GC) seguem direto. Não testa código nosso: confere que o Node desta versão faz o que
 * o desenho supõe. Sem rede de fora: o host da central é falso, e basta o CONNECT chegar ao proxy.
 *
 * `NODE_USE_ENV_PROXY` existe do Node 24 em diante; num Node mais velho, os testes são pulados.
 */

const API = join(__dirname, '..', '..');
const NODE_24_OU_MAIS = Number(process.versions.node.split('.')[0]) >= 24;
const HOST_DA_CENTRAL = 'avisos.teste.invalid';

/** Um servidor ouvindo numa porta livre de 127.0.0.1. */
async function ouvir(servidor: Server): Promise<number> {
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  return (servidor.address() as AddressInfo).port;
}

/** Um proxy que só anota o que chega: o alvo de cada CONNECT e a URL de cada pedido comum, e fecha. */
async function proxyLocal(): Promise<{ url: string; conexoes: string[]; fechar(): Promise<void> }> {
  const conexoes: string[] = [];
  const servidor = createServer((pedido, resposta) => {
    conexoes.push(pedido.url ?? '');
    resposta.statusCode = 502;
    resposta.end();
  });
  servidor.on('connect', (pedido, socket) => {
    conexoes.push(pedido.url ?? '');
    socket.destroy();
  });
  const porta = await ouvir(servidor);
  return {
    url: `http://127.0.0.1:${porta}`,
    conexoes,
    fechar: () => new Promise<void>((fechado) => servidor.close(() => fechado())),
  };
}

/** Um servidor http local (o lugar do vMix) que anota o caminho de cada pedido. */
async function servidorLocal(): Promise<{ porta: number; caminhos: string[]; fechar(): Promise<void> }> {
  const caminhos: string[] = [];
  const servidor = createServer((pedido, resposta) => {
    caminhos.push(pedido.url ?? '');
    resposta.setHeader('Connection', 'close');
    resposta.end('ok');
  });
  const porta = await ouvir(servidor);
  return { porta, caminhos, fechar: () => new Promise<void>((fechado) => servidor.close(() => fechado())) };
}

/**
 * Roda o script num processo filho do Node, com a pasta `api` como atual (para o `require('axios')`) e só o ambiente
 * dado (mais o PATH): o proxy de quem roda os testes não entra.
 */
function rodarNode(script: string, ambiente: Record<string, string>): Promise<void> {
  return new Promise((pronto, falhou) => {
    execFile(
      process.execPath,
      ['-e', script],
      { cwd: API, env: { PATH: process.env.PATH ?? '', ...ambiente }, timeout: 15_000 },
      (erro, _saida, saidaDeErro) => (erro ? falhou(new Error(`${erro.message}\n${saidaDeErro}`)) : pronto()),
    );
  });
}

/** O pedido à central (erro ignorado: o proxy fecha a conexão), um `fetch` e um axios para o servidor local. */
const scriptDoServico = (portaLocal: number): string => `
  (async () => {
    await fetch('https://${HOST_DA_CENTRAL}/v1/sinais/servico', {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
    await fetch('http://127.0.0.1:${portaLocal}/fetch');
    await require('axios').get('http://127.0.0.1:${portaLocal}/axios');
    process.exit(0);
  })().catch((erro) => {
    console.error(erro);
    process.exit(1);
  });
`;

(NODE_24_OU_MAIS ? describe : describe.skip)('o proxy da emissora pelas opções do Node', () => {
  let proxy: Awaited<ReturnType<typeof proxyLocal>>;
  let local: Awaited<ReturnType<typeof servidorLocal>>;

  beforeEach(async () => {
    proxy = await proxyLocal();
    local = await servidorLocal();
  });

  afterEach(async () => {
    await proxy.fechar();
    await local.fechar();
  });

  it('com as variáveis do avisos.bat, o fetch HTTPS passa pelo proxy e o http local não', async () => {
    await rodarNode(scriptDoServico(local.porta), {
      NODE_USE_ENV_PROXY: '1',
      HTTPS_PROXY: proxy.url,
      NO_PROXY: 'localhost,127.0.0.1',
      NODE_USE_SYSTEM_CA: '1',
    });
    expect(proxy.conexoes).toEqual([`${HOST_DA_CENTRAL}:443`]);
    expect(local.caminhos.sort()).toEqual(['/axios', '/fetch']);
  }, 20_000);

  it('sem NODE_USE_ENV_PROXY, o fetch ignora o HTTPS_PROXY', async () => {
    await rodarNode(scriptDoServico(local.porta), {
      HTTPS_PROXY: proxy.url,
      NO_PROXY: 'localhost,127.0.0.1',
      NODE_USE_SYSTEM_CA: '1',
    });
    expect(proxy.conexoes).toEqual([]);
    expect(local.caminhos.sort()).toEqual(['/axios', '/fetch']);
  }, 20_000);
});
