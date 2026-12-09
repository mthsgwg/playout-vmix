import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ConteudoDePasta, VideoDaPasta } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { nomeDoCaminho } from '@/lib/texto';
import { falhaDaApi, instalarApiFalsa, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { SeletorDeArquivo } from './SeletorDeArquivo';

const MIN = 60_000;
const MB = 1024 * 1024;

function video(pasta: string, nome: string, modificado: string, extra: Partial<VideoDaPasta> = {}): VideoDaPasta {
  return {
    caminho: `${pasta}\\${nome}`,
    nome,
    modificadoEm: instante(modificado.slice(0, 10), `${modificado.slice(11)}:00`),
    tamanho: 850 * MB,
    duracaoMs: null,
    maisNovo: false,
    ...extra,
  };
}

const RAIZES = ['D:\\Programas', 'E:\\Reservas'];
const MISSA = 'D:\\Programas\\Missa';
const ANTIGOS = 'D:\\Programas\\Missa\\Antigos';

/**
 * O disco da máquina do vMix, como a rota de arquivos o devolve (`arquivos.controller.spec.ts`): `pastas` e `acima` com o
 * caminho inteiro, os vídeos com o `caminho` inteiro e o `nome`, do mais novo para o mais velho.
 */
const PASTAS: Record<string, ConteudoDePasta> = {
  'D:\\Programas': { pasta: 'D:\\Programas', acima: null, pastas: [MISSA, 'D:\\Programas\\Novela'], videos: [] },
  [MISSA]: {
    pasta: MISSA,
    acima: 'D:\\Programas',
    pastas: [ANTIGOS],
    videos: [
      video(MISSA, 'ep3.mp4', '2026-12-12 08:00', { maisNovo: true }),
      video(MISSA, 'ep2.mp4', '2026-12-05 08:00'),
      video(MISSA, 'ep1.mp4', '2026-11-28 08:00'),
    ],
  },
  [ANTIGOS]: {
    pasta: ANTIGOS,
    acima: MISSA,
    pastas: [],
    videos: [video(ANTIGOS, 'ep0.mp4', '2026-11-21 08:00', { maisNovo: true })],
  },
  'D:\\Programas\\Novela': {
    pasta: 'D:\\Programas\\Novela',
    acima: 'D:\\Programas',
    pastas: [],
    videos: [
      video('D:\\Programas\\Novela', 'cap9.mp4', '2026-12-11 20:00', { maisNovo: true, duracaoMs: 45 * MIN }),
      video('D:\\Programas\\Novela', 'cap8.mp4', '2026-12-10 20:00', { tamanho: Math.round(1.2 * 1024 * MB) }),
    ],
  },
  'E:\\Reservas': { pasta: 'E:\\Reservas', acima: null, pastas: [], videos: [] },
};

/** `GET /arquivos`: sem `pasta`, as raízes; pasta que não está no disco, 404. */
function rotaDeArquivos(raizes: string[] = RAIZES): RotaFalsa {
  return ({ params }) => {
    if (params.pasta === undefined) return { pasta: null, acima: null, pastas: raizes, videos: [] };
    const conteudo = PASTAS[params.pasta];
    if (conteudo === undefined) throw falhaDaApi(404, [`a pasta "${params.pasta}" não existe`]);
    return conteudo;
  };
}

/**
 * `GET /arquivos/duracao` que só responde quando o teste solta, na ordem dos pedidos: 30 min para todo vídeo, ou a
 * falha que `falhas` der para o nome.
 */
function duracoesNaMao(falhas: Record<string, string> = {}) {
  const pendentes: Array<() => void> = [];
  const rota: RotaFalsa = ({ params }) =>
    new Promise((ok, falha) => {
      pendentes.push(() => {
        const motivo = falhas[nomeDoCaminho(params.caminho)];
        if (motivo === undefined) ok({ duracaoMs: 30 * MIN });
        else falha(falhaDaApi(422, [motivo]));
      });
    });
  return {
    rota,
    soltar: () => {
      const proxima = pendentes.shift();
      if (proxima === undefined) throw new Error('nenhum pedido de duração esperando');
      proxima();
    },
  };
}

/** Deixa o que estiver pendente acontecer (pedidos, respostas, renders), para ver que nada mais foi pedido. */
const esperarUmPouco = () => new Promise((ok) => setTimeout(ok, 50));

function abrir({
  modo = 'arquivo',
  inicial = '',
  rotas = {},
}: { modo?: 'pasta' | 'arquivo'; inicial?: string; rotas?: Record<string, RotaFalsa> } = {}) {
  const duracoes = duracoesNaMao();
  const falsa = instalarApiFalsa({ 'GET /arquivos': rotaDeArquivos(), 'GET /arquivos/duracao': duracoes.rota, ...rotas });
  const onEscolher = vi.fn();
  const onFechar = vi.fn();
  const user = userEvent.setup();
  renderizar(<SeletorDeArquivo modo={modo} inicial={inicial} onEscolher={onEscolher} onFechar={onFechar} />);
  const pedidosDeDuracao = () =>
    falsa.chamadas.filter((c) => c.url === '/arquivos/duracao').map((c) => nomeDoCaminho(c.params.caminho));
  const pastasPedidas = () => falsa.chamadas.filter((c) => c.url === '/arquivos').map((c) => c.params.pasta ?? null);
  return { falsa, user, onEscolher, onFechar, soltar: duracoes.soltar, pedidosDeDuracao, pastasPedidas };
}

const pastaAtual = () => screen.getByLabelText('Pasta atual').textContent;

/** A linha do vídeo (ou da pasta) na lista. */
const linha = (nome: string): HTMLElement => {
  const item = screen.getByText(nome).closest('li');
  if (item === null) throw new Error(`"${nome}" não está numa linha da lista`);
  return item;
};

describe('SeletorDeArquivo', () => {
  it('entra na subpasta e volta por ↑ ..; acima da raiz, a lista de raízes', async () => {
    const { user, pastasPedidas } = abrir();
    expect(await screen.findByRole('button', { name: 'D:\\Programas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'E:\\Reservas' })).toBeInTheDocument();
    expect(pastaAtual()).toBe('Pastas liberadas');
    expect(screen.queryByRole('button', { name: '↑ ..' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'D:\\Programas' }));
    await user.click(await screen.findByRole('button', { name: 'Missa' }));
    expect(await screen.findByText('ep3.mp4')).toBeInTheDocument();
    expect(pastaAtual()).toBe(MISSA);
    expect(screen.getByRole('button', { name: 'Antigos' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '↑ ..' }));
    expect(await screen.findByRole('button', { name: 'Novela' })).toBeInTheDocument();
    expect(pastaAtual()).toBe('D:\\Programas');

    // 'D:\Programas' é uma raiz: acima dela, a lista de raízes.
    await user.click(screen.getByRole('button', { name: '↑ ..' }));
    expect(await screen.findByRole('button', { name: 'E:\\Reservas' })).toBeInTheDocument();
    expect(pastaAtual()).toBe('Pastas liberadas');
    expect(pastasPedidas()).toEqual([null, 'D:\\Programas', MISSA, 'D:\\Programas', null]);
  });

  it('duas pastas abaixo da raiz: pede o caminho inteiro que a API deu e mostra só o nome', async () => {
    const { user, onEscolher, pastasPedidas } = abrir({ modo: 'pasta' });
    await user.click(await screen.findByRole('button', { name: 'D:\\Programas' }));
    // Dentro de uma pasta, o rótulo é o nome, não o caminho inteiro que a API manda.
    await user.click(await screen.findByRole('button', { name: 'Missa' }));
    expect(screen.queryByRole('button', { name: MISSA })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Antigos' }));
    expect(screen.queryByRole('button', { name: ANTIGOS })).toBeNull();

    expect(await screen.findByText('ep0.mp4')).toBeInTheDocument();
    expect(pastaAtual()).toBe(ANTIGOS);
    expect(pastasPedidas()).toEqual([null, 'D:\\Programas', MISSA, ANTIGOS]);
    await user.click(screen.getByRole('button', { name: 'Usar esta pasta' }));
    expect(onEscolher).toHaveBeenCalledWith(ANTIGOS);

    // ↑ .. volta pelo `acima` da API.
    await user.click(screen.getByRole('button', { name: '↑ ..' }));
    await screen.findByText('ep3.mp4');
    expect(pastaAtual()).toBe(MISSA);
    expect(pastasPedidas()).toEqual([null, 'D:\\Programas', MISSA, ANTIGOS, MISSA]);
  });

  it('modo arquivo: abre na pasta de cima do arquivo, e clicar no vídeo escolhe', async () => {
    const { user, onEscolher, pastasPedidas } = abrir({ modo: 'arquivo', inicial: `${MISSA}\\ep2.mp4` });
    await user.click(await screen.findByRole('button', { name: /ep2\.mp4/ }));
    expect(onEscolher).toHaveBeenCalledWith(`${MISSA}\\ep2.mp4`);
    expect(pastasPedidas()).toEqual([MISSA]);
    expect(screen.getByRole('dialog', { name: 'Escolher o arquivo' })).toBeInTheDocument();
  });

  it('mostra nome, data, tamanho e duração; a duração que já veio não é pedida de novo', async () => {
    const { pedidosDeDuracao } = abrir({ modo: 'arquivo', inicial: 'D:\\Programas\\Novela\\cap9.mp4' });
    expect(await screen.findByRole('button', { name: /cap9\.mp4/ })).toHaveTextContent(/11\/12 20:00 · 850 MB · 45 min$/);
    expect(linha('cap8.mp4')).toHaveTextContent(/10\/12 20:00 · 1,2 GB · …$/);
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['cap8.mp4']));
  });

  it('pede uma duração por vez, na ordem', async () => {
    const { soltar, pedidosDeDuracao } = abrir({ modo: 'arquivo', inicial: `${MISSA}\\ep3.mp4` });
    expect(await screen.findByText('ep3.mp4')).toBeInTheDocument();
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4']));
    await esperarUmPouco();
    // A segunda só sai depois que a primeira chega.
    expect(pedidosDeDuracao()).toEqual(['ep3.mp4']);
    expect(linha('ep3.mp4')).toHaveTextContent(/· …$/);
    expect(linha('ep2.mp4')).toHaveTextContent(/· …$/);

    soltar();
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4']));
    expect(linha('ep3.mp4')).toHaveTextContent(/· 30 min$/);
    expect(linha('ep2.mp4')).toHaveTextContent(/· …$/);
    await esperarUmPouco();
    expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4']);

    soltar();
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4', 'ep1.mp4']));
    soltar();
    await waitFor(() => expect(linha('ep1.mp4')).toHaveTextContent(/· 30 min$/));
    await esperarUmPouco();
    expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4', 'ep1.mp4']);
  });

  it('no StrictMode (o do main.tsx) o mesmo vídeo não é pedido duas vezes', async () => {
    const duracoes = duracoesNaMao();
    const falsa = instalarApiFalsa({ 'GET /arquivos': rotaDeArquivos(), 'GET /arquivos/duracao': duracoes.rota });
    const pedidos = () => falsa.chamadas.filter((c) => c.url === '/arquivos/duracao').map((c) => nomeDoCaminho(c.params.caminho));
    renderizar(
      <StrictMode>
        <SeletorDeArquivo modo="arquivo" inicial={`${MISSA}\\ep3.mp4`} onEscolher={() => {}} onFechar={() => {}} />
      </StrictMode>,
    );
    await waitFor(() => expect(pedidos()).toEqual(['ep3.mp4']));
    await esperarUmPouco();
    expect(pedidos()).toEqual(['ep3.mp4']);
    duracoes.soltar();
    await waitFor(() => expect(pedidos()).toEqual(['ep3.mp4', 'ep2.mp4']));
    await esperarUmPouco();
    expect(pedidos()).toEqual(['ep3.mp4', 'ep2.mp4']);
  });

  it('a duração que falha fica "—" com o motivo no title, e a fila segue', async () => {
    const duracoes = duracoesNaMao({ 'ep3.mp4': 'não deu para ler a duração de "ep3.mp4": arquivo corrompido' });
    const { pedidosDeDuracao } = abrir({
      modo: 'arquivo',
      inicial: `${MISSA}\\ep3.mp4`,
      rotas: { 'GET /arquivos/duracao': duracoes.rota },
    });
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4']));
    duracoes.soltar();
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep2.mp4']));
    const falhou = within(linha('ep3.mp4')).getByText('—');
    expect(falhou).toHaveAttribute('title', 'não deu para ler a duração de "ep3.mp4": arquivo corrompido');
  });

  it('trocar de pasta para de pedir as durações da pasta de antes', async () => {
    const { user, soltar, pedidosDeDuracao } = abrir({ modo: 'arquivo', inicial: `${MISSA}\\ep3.mp4` });
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4']));

    // Com a de ep3 ainda pendente, vai para Antigos.
    await user.click(screen.getByRole('button', { name: 'Antigos' }));
    expect(await screen.findByText('ep0.mp4')).toBeInTheDocument();
    await waitFor(() => expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep0.mp4']));

    soltar(); // a de ep3, que chega tarde
    soltar(); // a de ep0
    await waitFor(() => expect(linha('ep0.mp4')).toHaveTextContent(/· 30 min$/));
    await esperarUmPouco();
    expect(pedidosDeDuracao()).toEqual(['ep3.mp4', 'ep0.mp4']);
  });

  it('fechar o diálogo para de pedir durações', async () => {
    const duracoes = duracoesNaMao();
    const falsa = instalarApiFalsa({ 'GET /arquivos': rotaDeArquivos(), 'GET /arquivos/duracao': duracoes.rota });
    const pedidosDeDuracao = () => falsa.chamadas.filter((c) => c.url === '/arquivos/duracao');
    function ComSeletor() {
      const [aberto, setAberto] = useState(true);
      return aberto ? (
        <SeletorDeArquivo modo="arquivo" inicial={`${MISSA}\\ep3.mp4`} onEscolher={() => {}} onFechar={() => setAberto(false)} />
      ) : (
        <p>fechado</p>
      );
    }
    const user = userEvent.setup();
    const erros = vi.spyOn(console, 'error');
    renderizar(<ComSeletor />);
    await waitFor(() => expect(pedidosDeDuracao()).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByText('fechado')).toBeInTheDocument();
    duracoes.soltar();
    await esperarUmPouco();
    expect(pedidosDeDuracao()).toHaveLength(1);
    expect(erros).not.toHaveBeenCalled();
    erros.mockRestore();
  });

  it('modo pasta: selo no mais novo e "Usar esta pasta" devolve o caminho', async () => {
    const { user, onEscolher } = abrir({ modo: 'pasta', inicial: MISSA });
    expect(screen.getByRole('dialog', { name: 'Escolher a pasta do programa' })).toBeInTheDocument();
    await screen.findByText('ep3.mp4');
    expect(within(linha('ep3.mp4')).getByText('o playout escolhe este')).toBeInTheDocument();
    expect(within(linha('ep2.mp4')).queryByText('o playout escolhe este')).toBeNull();
    // No modo pasta, os vídeos só informam: clicar não escolhe.
    expect(screen.queryByRole('button', { name: /ep2\.mp4/ })).toBeNull();
    expect(screen.getByText(/o playout usa o vídeo mais recente/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Usar esta pasta' }));
    expect(onEscolher).toHaveBeenCalledWith(MISSA);
  });

  it('modo pasta: na lista de raízes, "Usar esta pasta" fica desabilitado', async () => {
    const { user, onEscolher } = abrir({ modo: 'pasta' });
    expect(await screen.findByRole('button', { name: 'D:\\Programas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Usar esta pasta' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'D:\\Programas' }));
    await screen.findByRole('button', { name: 'Missa' });
    expect(screen.getByRole('button', { name: 'Usar esta pasta' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Usar esta pasta' }));
    expect(onEscolher).toHaveBeenCalledWith('D:\\Programas');
  });

  it.each([
    [404, 'D:\\Programas\\Sumiu', 'a pasta "D:\\Programas\\Sumiu" não existe'],
    [403, 'C:\\Windows', 'a pasta "C:\\Windows" está fora das pastas liberadas (midia.pastas)'],
  ])('%i: abre na lista de raízes, dizendo por quê', async (status, inicial, motivo) => {
    const { pastasPedidas } = abrir({
      modo: 'pasta',
      inicial,
      rotas: {
        'GET /arquivos': (pedido) => {
          if (pedido.params.pasta === inicial) throw falhaDaApi(status, [motivo]);
          return rotaDeArquivos()(pedido);
        },
      },
    });
    expect(await screen.findByRole('button', { name: 'D:\\Programas' })).toBeInTheDocument();
    expect(pastaAtual()).toBe('Pastas liberadas');
    expect(screen.getByText(`${motivo}; mostrando as pastas liberadas.`)).toBeInTheDocument();
    expect(pastasPedidas()).toEqual([inicial, null]);
  });

  it('outra falha ao abrir a pasta: a mensagem, e ↑ .. volta às raízes', async () => {
    const { user } = abrir({
      inicial: MISSA,
      modo: 'pasta',
      rotas: {
        'GET /arquivos': (pedido) => {
          if (pedido.params.pasta === MISSA) throw falhaDaApi(500, ['erro lendo o disco']);
          return rotaDeArquivos()(pedido);
        },
      },
    });
    expect(await screen.findByText('Não deu para abrir a pasta: erro lendo o disco')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Usar esta pasta' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '↑ ..' }));
    expect(await screen.findByRole('button', { name: 'D:\\Programas' })).toBeInTheDocument();
  });

  it('sem raízes: a mensagem de midia.pastas', async () => {
    abrir({ rotas: { 'GET /arquivos': rotaDeArquivos([]) } });
    expect(
      await screen.findByText('Nenhuma pasta liberada. Peça para configurar midia.pastas, ou digite o caminho no campo.'),
    ).toBeInTheDocument();
  });

  it('pasta vazia', async () => {
    abrir({ modo: 'pasta', inicial: 'E:\\Reservas' });
    expect(await screen.findByText('Pasta vazia')).toBeInTheDocument();
  });

  it('Cancelar fecha sem escolher', async () => {
    const { user, onEscolher, onFechar } = abrir({ modo: 'pasta', inicial: MISSA });
    await screen.findByText('ep3.mp4');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onFechar).toHaveBeenCalledTimes(1);
    expect(onEscolher).not.toHaveBeenCalled();
  });
});
