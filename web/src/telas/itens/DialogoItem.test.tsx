import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { enviar } from '@/api/cliente';
import { chaves } from '@/api/consultas';
import type { ConteudoDePasta, GcPadrao, InputDoVmix, InputFixo, ItemModelo, PapelFixo, PreviaDeOrigem } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { falhaDaApi, instalarApiFalsa, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { DialogoItem } from './DialogoItem';

const DATA = '2026-12-12';
const MIN = 60_000;

const GCS: GcPadrao[] = [
  { id: 'gc1', nome: 'Programa C', ativo: true },
  { id: 'gc2', nome: 'Antigo', ativo: false },
];

const INPUTS: InputDoVmix[] = [
  { numero: 1, key: 'k1', titulo: 'Câmera 1', tipo: 'Capture' },
  { numero: 2, key: 'k2', titulo: 'SRT-1', tipo: 'SRT' },
  { numero: 3, key: 'k3', titulo: 'SRT-2', tipo: 'SRT' },
];

/**
 * `GET /api/vmix/fixos` como o `VmixController.fixos` o responde: os três papéis, cada um com o número que o vMix tem
 * (`null` se não tem). Estes não são de nenhuma entrada de `INPUTS`.
 */
const fixosNos = (redeMinas: number | null, contingencia: number | null, telaSeguranca: number | null): InputFixo[] =>
  (
    [
      ['redeMinas', 'Rede Minas', redeMinas],
      ['contingencia', 'Contingência', contingencia],
      ['telaSeguranca', 'Tela', telaSeguranca],
    ] satisfies [PapelFixo, string, number | null][]
  ).map(([papel, titulo, numero]) => ({
    papel,
    ref: titulo,
    numero,
    titulo: numero === null ? null : titulo,
    problema: null,
  }));

const PREVIA: PreviaDeOrigem = {
  arquivo: { caminho: 'D:\\P\\Missa\\ep2.mp4', modificadoEm: instante(DATA, '08:00:00'), tamanho: 850 * 1024 * 1024 },
  duracaoMs: 30 * MIN,
  antigo: false,
  erro: null,
};

const GRAVADO: ItemModelo = {
  id: 'missa',
  nome: 'Missa',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '10:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
};

const LIVE: ItemModelo = {
  id: 'culto',
  nome: 'Culto',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '19:00:00' },
  transicao: { tipo: 'fade', duracaoMs: 1000 },
  gravar: true,
  input: 'SRT-9',
  limite: '21:00:00',
  reserva: { tipo: 'pasta', caminho: 'E:\\Reservas\\Culto' },
  gcs: [],
};

function abrir({
  inicial = null,
  inicioPadrao,
  rotas = {},
  onSalvar = vi.fn(async (_item: ItemModelo) => {}),
}: {
  inicial?: ItemModelo | null;
  inicioPadrao?: 'fixo' | 'emSeguida';
  rotas?: Record<string, RotaFalsa>;
  onSalvar?: (item: ItemModelo) => Promise<void>;
} = {}) {
  const falsa = instalarApiFalsa({
    'GET /gcs': () => GCS,
    'GET /vmix/inputs': () => INPUTS,
    'GET /vmix/fixos': () => fixosNos(101, 102, 103),
    'GET /arquivos/origem': () => PREVIA,
    ...rotas,
  });
  const onFechar = vi.fn();
  const user = userEvent.setup();
  const { queryClient } = renderizar(
    <DialogoItem
      titulo={inicial === null ? 'Novo item' : 'Editar item'}
      inicial={inicial}
      inicioPadrao={inicioPadrao}
      data={DATA}
      onSalvar={onSalvar}
      onFechar={onFechar}
    />,
  );
  const pedidos = (url: string) => falsa.chamadas.filter((c) => c.url === url);
  return { falsa, user, onSalvar, onFechar, pedidos, queryClient };
}

const salvar = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Salvar' }));

/** Os textos das opções de um `<select>`, e quais estão desabilitadas. */
const opcoes = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((o) => ((o as HTMLOptionElement).disabled ? `${o.textContent} [desabilitado]` : o.textContent));

describe('DialogoItem', () => {
  it('preenche um gravado de pasta e salva o item certo', async () => {
    const { user, onSalvar, onFechar } = abrir();
    expect(screen.getByRole('dialog', { name: 'Novo item' })).toBeInTheDocument();
    // Item novo: vídeo gravado, em seguida, corte, pasta do programa.
    expect(screen.getByLabelText('Vídeo gravado')).toBeChecked();
    expect(screen.getByLabelText('Em seguida')).toBeChecked();
    expect(screen.getByLabelText('Transição de entrada')).toHaveValue('corte');
    expect(screen.getByLabelText('Pasta do programa (o mais recente)')).toBeChecked();

    await user.type(screen.getByLabelText('Nome'), 'Missa');
    await user.click(screen.getByLabelText('Horário fixo'));
    await user.type(screen.getByLabelText('Horário de início'), '10:00');
    await user.type(screen.getByLabelText('Vídeo'), 'D:\\P\\Missa');
    await salvar(user);

    expect(onSalvar).toHaveBeenCalledWith(
      expect.objectContaining({
        nome: 'Missa',
        tipo: 'gravado',
        inicio: { tipo: 'fixo', horario: '10:00:00' },
        origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      }),
    );
    expect(onSalvar).toHaveBeenCalledWith({
      id: expect.stringMatching(/^[0-9a-f]{12}$/),
      nome: 'Missa',
      tipo: 'gravado',
      inicio: { tipo: 'fixo', horario: '10:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
      gcs: [],
    });
    await waitFor(() => expect(onFechar).toHaveBeenCalledTimes(1));
  });

  it('item novo com início padrão "fixo" (o primeiro do dia): já vem com o horário fixo para preencher', async () => {
    const { user, onSalvar } = abrir({ inicioPadrao: 'fixo' });
    expect(screen.getByLabelText('Horário fixo')).toBeChecked();
    await user.type(screen.getByLabelText('Nome'), 'Abertura');
    await user.type(screen.getByLabelText('Horário de início'), '06:00');
    await user.type(screen.getByLabelText('Vídeo'), 'D:\\P\\Abertura');
    await salvar(user);
    expect(onSalvar).toHaveBeenCalledWith(expect.objectContaining({ inicio: { tipo: 'fixo', horario: '06:00:00' } }));
  });

  it('o início padrão não muda o item que se edita', () => {
    abrir({ inicial: { ...GRAVADO, inicio: { tipo: 'emSeguida' } }, inicioPadrao: 'fixo' });
    expect(screen.getByLabelText('Em seguida')).toBeChecked();
  });

  it('editar e salvar sem mudar nada devolve o mesmo item', async () => {
    const { user, onSalvar } = abrir({ inicial: GRAVADO });
    expect(screen.getByLabelText('Nome')).toHaveValue('Missa');
    expect(screen.getByLabelText('Horário de início')).toHaveValue('10:00:00');
    await salvar(user);
    expect(onSalvar).toHaveBeenCalledWith(GRAVADO);
  });

  it('erro de preenchimento fica no diálogo', async () => {
    const { user, onSalvar, onFechar } = abrir();
    await salvar(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Dê um nome ao item.');
    expect(onSalvar).not.toHaveBeenCalled();
    expect(onFechar).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Nome'), 'Missa');
    await salvar(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Escolha a pasta do programa.');
    expect(onSalvar).not.toHaveBeenCalled();
  });

  it('a API recusa: mensagens no diálogo, que não fecha', async () => {
    const mensagens = ['itens[0].limite: o limite precisa ser depois do início (nada passa da meia-noite)', 'outra coisa'];
    const onSalvar = vi.fn((item: ItemModelo) => enviar<unknown>('put', '/modelos/6', { itens: [item] }).then(() => undefined));
    const { user, onFechar, pedidos } = abrir({
      inicial: GRAVADO,
      onSalvar,
      rotas: {
        'PUT /modelos/6': () => {
          throw falhaDaApi(400, mensagens);
        },
      },
    });
    await salvar(user);
    const alerta = await screen.findByRole('alert');
    expect(within(alerta).getByText(mensagens[0])).toBeInTheDocument();
    expect(within(alerta).getByText(mensagens[1])).toBeInTheDocument();
    expect(pedidos('/modelos/6')).toHaveLength(1);
    expect(onFechar).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Editar item' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('prévia "hoje entraria": um pedido só, 400 ms depois da última tecla', async () => {
    const { user, pedidos } = abrir();
    await user.type(screen.getByLabelText('Vídeo'), 'D:\\P\\Missa');
    await waitFor(() =>
      expect(screen.getByText(/Hoje entraria/)).toHaveTextContent('Hoje entraria: ep2.mp4 · 30 min · 12/12 08:00'),
    );
    expect(pedidos('/arquivos/origem').map((c) => c.params)).toEqual([{ tipo: 'pasta', caminho: 'D:\\P\\Missa', data: DATA }]);
    expect(screen.queryByText(/mais de 7 dias/)).toBeNull();
  });

  it('prévia: episódio antigo em âmbar', async () => {
    abrir({ inicial: GRAVADO, rotas: { 'GET /arquivos/origem': () => ({ ...PREVIA, antigo: true }) } });
    const selo = await screen.findByText('⚠ mais de 7 dias');
    expect(selo.className).toContain('bg-amber-100');
    expect(screen.getByText(/Hoje entraria/)).toHaveTextContent('ep2.mp4');
  });

  it('prévia: o erro em vermelho', async () => {
    const erro = 'a pasta "D:\\P\\Missa" não tem nenhum vídeo';
    abrir({
      inicial: GRAVADO,
      rotas: { 'GET /arquivos/origem': () => ({ arquivo: null, duracaoMs: null, antigo: false, erro }) },
    });
    const selo = await screen.findByText(`✕ ${erro}`);
    expect(selo.className).toContain('bg-red-100');
    expect(screen.queryByText(/Hoje entraria/)).toBeNull();
  });

  it('Escolher… navega e preenche o caminho', async () => {
    const pastas: Record<string, ConteudoDePasta> = {
      // Como a API: as subpastas com o caminho inteiro.
      'D:\\Programas': { pasta: 'D:\\Programas', acima: null, pastas: ['D:\\Programas\\Missa'], videos: [] },
      'D:\\Programas\\Missa': { pasta: 'D:\\Programas\\Missa', acima: 'D:\\Programas', pastas: [], videos: [] },
    };
    const { user, pedidos, onFechar } = abrir({
      rotas: {
        'GET /arquivos': ({ params }) => {
          if (params.pasta === undefined) return { pasta: null, acima: null, pastas: ['D:\\Programas'], videos: [] };
          const conteudo = pastas[params.pasta];
          if (conteudo === undefined) throw falhaDaApi(404, [`a pasta "${params.pasta}" não existe`]);
          return conteudo;
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Escolher…' }));
    expect(await screen.findByRole('dialog', { name: 'Escolher a pasta do programa' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'D:\\Programas' }));
    await user.click(await screen.findByRole('button', { name: 'Missa' }));
    await screen.findByText('Pasta vazia');
    await user.click(screen.getByRole('button', { name: 'Usar esta pasta' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Escolher a pasta do programa' })).toBeNull());
    expect(screen.getByLabelText('Vídeo')).toHaveValue('D:\\Programas\\Missa');
    await waitFor(() => expect(pedidos('/arquivos/origem').at(-1)?.params.caminho).toBe('D:\\Programas\\Missa'));
    // Escolher dentro do seletor não fecha o diálogo do item.
    expect(onFechar).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Novo item' })).toBeInTheDocument();
  });

  it('live: as entradas do vMix com o tipo; a do item fica na lista mesmo se o vMix não a tem', async () => {
    const { user, onSalvar } = abrir({ inicial: LIVE });
    const input = await screen.findByLabelText('Entrada do vMix');
    expect(screen.getByText('Uma entrada SRT ou SDI do vMix.')).toBeInTheDocument();
    await waitFor(() => expect(opcoes(input)).toContain('SRT-1 (SRT)'));
    expect(opcoes(input)).toEqual([
      '— escolha a entrada —',
      'Câmera 1 (Capture)',
      'SRT-1 (SRT)',
      'SRT-2 (SRT)',
      'SRT-9 (não está no vMix)',
    ]);
    expect(input).toHaveValue('SRT-9');
    expect(screen.getByLabelText('Horário limite')).toHaveValue('21:00:00');
    expect(screen.getByLabelText('Duração do fade (s)')).toHaveValue(1);
    expect(screen.getByLabelText('Gravar este item (o vMix grava a saída do programa enquanto ele está no ar)')).toBeChecked();
    expect(screen.getByLabelText('Programa reserva (entra se o sinal não vier)')).toHaveValue('E:\\Reservas\\Culto');

    await user.selectOptions(input, 'SRT-2');
    await salvar(user);
    expect(onSalvar).toHaveBeenCalledWith({ ...LIVE, input: 'SRT-2' });
  });

  describe('com as três fixas no vMix', () => {
    /** O vMix do playout: as fixas nos números 1, 2 e 3, e depois um SRT, uma placa SDI e uma vinheta; fora de ordem. */
    const NO_VMIX: InputDoVmix[] = [
      { numero: 21, key: 'k21', titulo: 'Vinheta', tipo: 'Video' },
      { numero: 3, key: 'k3', titulo: 'Tela', tipo: 'Image' },
      { numero: 19, key: 'k19', titulo: 'SRT 5000', tipo: 'SRT' },
      { numero: 1, key: 'k1', titulo: 'Rede Minas', tipo: 'Colour' },
      { numero: 20, key: 'k20', titulo: 'Sinal do ar', tipo: 'Capture' },
      { numero: 2, key: 'k2', titulo: 'Contingência', tipo: 'Video' },
    ];
    const SEM_ENTRADA: ItemModelo = { ...LIVE, input: '' };
    const rotas = (fixos: RotaFalsa): Record<string, RotaFalsa> => ({
      'GET /vmix/inputs': () => NO_VMIX,
      'GET /vmix/fixos': fixos,
    });

    it('a lista da live tem as entradas SRT e SDI com o tipo, sem as fixas', async () => {
      abrir({ inicial: SEM_ENTRADA, rotas: rotas(() => fixosNos(1, 2, 3)) });
      const input = await screen.findByLabelText('Entrada do vMix');
      await waitFor(() =>
        expect(opcoes(input)).toEqual([
          '— escolha a entrada —',
          'SRT 5000 (SRT)',
          'Sinal do ar (Capture)',
          'Vinheta (Video)',
        ]),
      );
      expect(screen.queryByText(/nenhum input SRT achado/)).toBeNull();
    });

    it('a fixa que o vMix não tem (número nulo) não tira nenhuma entrada', async () => {
      abrir({ inicial: SEM_ENTRADA, rotas: rotas(() => fixosNos(1, null, 3)) });
      const input = await screen.findByLabelText('Entrada do vMix');
      await waitFor(() =>
        expect(opcoes(input)).toEqual([
          '— escolha a entrada —',
          'Contingência (Video)',
          'SRT 5000 (SRT)',
          'Sinal do ar (Capture)',
          'Vinheta (Video)',
        ]),
      );
    });

    it('uma fixa com o título diferente do input de mesmo número não tira o input (as listas se leem em ritmos diferentes)', async () => {
      // O número 2 no vMix é "Contingência", mas os fixos (lidos de novo) dizem que o 2 agora é outro título.
      const fixos = fixosNos(1, 2, 3).map((fixo) => (fixo.numero === 2 ? { ...fixo, titulo: 'Outro título' } : fixo));
      abrir({ inicial: SEM_ENTRADA, rotas: rotas(() => fixos) });
      const input = await screen.findByLabelText('Entrada do vMix');
      await waitFor(() =>
        expect(opcoes(input)).toEqual([
          '— escolha a entrada —',
          'Contingência (Video)',
          'SRT 5000 (SRT)',
          'Sinal do ar (Capture)',
          'Vinheta (Video)',
        ]),
      );
    });

    it('sem a resposta dos fixos, a lista não tira nenhuma', async () => {
      const TODAS = [
        '— escolha a entrada —',
        'Rede Minas (Colour)',
        'Contingência (Video)',
        'Tela (Image)',
        'SRT 5000 (SRT)',
        'Sinal do ar (Capture)',
        'Vinheta (Video)',
      ];
      // Carregando: os fixos só respondem quando o teste solta (com o vMix fora, a API responde 422).
      let soltar!: () => void;
      const solto = new Promise<void>((resolve) => {
        soltar = resolve;
      });
      const { pedidos } = abrir({
        inicial: SEM_ENTRADA,
        rotas: rotas(async () => {
          await solto;
          return fixosNos(1, 2, 3);
        }),
      });
      const input = await screen.findByLabelText('Entrada do vMix');
      await waitFor(() => expect(opcoes(input)).toEqual(TODAS));
      expect(pedidos('/vmix/fixos')).toHaveLength(1);
      // Respondeu: agora tira as três.
      soltar();
      await waitFor(() => expect(opcoes(input)).toHaveLength(4));
    });

    it('com erro nos fixos, a lista não tira nenhuma', async () => {
      const { queryClient } = abrir({
        inicial: SEM_ENTRADA,
        rotas: rotas(() => {
          throw falhaDaApi(422, ['vMix não respondeu (tempo esgotado)']);
        }),
      });
      const input = await screen.findByLabelText('Entrada do vMix');
      // Só confere depois que a consulta dos fixos assentou no erro.
      await waitFor(() => expect(queryClient.getQueryState(chaves.inputsFixos)?.status).toBe('error'));
      expect(opcoes(input)).toEqual([
        '— escolha a entrada —',
        'Rede Minas (Colour)',
        'Contingência (Video)',
        'Tela (Image)',
        'SRT 5000 (SRT)',
        'Sinal do ar (Capture)',
        'Vinheta (Video)',
      ]);
    });

    it('o item cuja entrada é uma fixa continua com ela no campo', async () => {
      const { user, onSalvar } = abrir({
        inicial: { ...LIVE, input: 'Contingência' },
        rotas: rotas(() => fixosNos(1, 2, 3)),
      });
      const input = await screen.findByLabelText('Entrada do vMix');
      await waitFor(() => expect(opcoes(input)).toContain('Vinheta (Video)'));
      expect(opcoes(input)).toEqual([
        '— escolha a entrada —',
        'SRT 5000 (SRT)',
        'Sinal do ar (Capture)',
        'Vinheta (Video)',
        'Contingência',
      ]);
      expect(input).toHaveValue('Contingência');
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith({ ...LIVE, input: 'Contingência' });
    });
  });

  it('sem nenhum SRT no vMix, a lista mostra as entradas que há, sem nota', async () => {
    abrir({ inicial: LIVE, rotas: { 'GET /vmix/inputs': () => [INPUTS[0]] } });
    const input = await screen.findByLabelText('Entrada do vMix');
    await waitFor(() => expect(opcoes(input)).toContain('Câmera 1 (Capture)'));
    expect(opcoes(input)).toEqual(['— escolha a entrada —', 'Câmera 1 (Capture)', 'SRT-9 (não está no vMix)']);
    expect(screen.queryByText(/nenhum input SRT achado/)).toBeNull();
  });

  it('vMix fora: o input do item continua, com o aviso', async () => {
    abrir({ inicial: LIVE, rotas: { 'GET /vmix/inputs': () => { throw falhaDaApi(422, ['vMix não respondeu (tempo esgotado)']); } } });
    expect(await screen.findByText('vMix não respondeu; a lista mostra só a entrada que o item já tem.')).toBeInTheDocument();
    expect(opcoes(screen.getByLabelText('Entrada do vMix'))).toEqual(['— escolha a entrada —', 'SRT-9']);
    expect(screen.getByLabelText('Entrada do vMix')).toHaveValue('SRT-9');
  });

  it('live nova: input, limite e sem reserva', async () => {
    const { user, onSalvar, pedidos } = abrir();
    await user.type(screen.getByLabelText('Nome'), 'Culto');
    await user.click(screen.getByLabelText('Ao vivo'));
    await user.click(screen.getByLabelText('Horário fixo'));
    await user.type(screen.getByLabelText('Horário de início'), '19:00');
    const input = screen.getByLabelText('Entrada do vMix');
    await waitFor(() => expect(opcoes(input)).toContain('SRT-1 (SRT)'));
    await user.selectOptions(input, 'SRT-1');
    await user.type(screen.getByLabelText('Horário limite'), '21:00');
    expect(screen.getByLabelText('Sem reserva')).toBeChecked();
    await salvar(user);

    expect(onSalvar).toHaveBeenCalledWith({
      id: expect.stringMatching(/^[0-9a-f]{12}$/),
      nome: 'Culto',
      tipo: 'live',
      inicio: { tipo: 'fixo', horario: '19:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      input: 'SRT-1',
      limite: '21:00:00',
      reserva: null,
      gcs: [],
    });
    // Sem reserva, nada para prever.
    expect(pedidos('/arquivos/origem')).toHaveLength(0);
  });

  it('live: limite antes do início é erro no diálogo', async () => {
    const { user, onSalvar } = abrir({ inicial: LIVE });
    const limite = screen.getByLabelText('Horário limite');
    await user.clear(limite);
    await user.type(limite, '18:00');
    await salvar(user);
    expect(screen.getByRole('alert')).toHaveTextContent('O limite precisa ser depois do início.');
    expect(onSalvar).not.toHaveBeenCalled();
  });

  it('transição: fade com a duração em segundos; stinger de 1 a 4', async () => {
    const { user, onSalvar } = abrir({ inicial: GRAVADO });
    await user.selectOptions(screen.getByLabelText('Transição de entrada'), 'stinger');
    expect(opcoes(screen.getByLabelText('Stinger'))).toEqual(['Stinger 1', 'Stinger 2', 'Stinger 3', 'Stinger 4']);
    await user.selectOptions(screen.getByLabelText('Stinger'), '4');
    await salvar(user);
    expect(onSalvar).toHaveBeenLastCalledWith({ ...GRAVADO, transicao: { tipo: 'stinger', numero: 4 } });

    await user.selectOptions(screen.getByLabelText('Transição de entrada'), 'fade');
    const fade = screen.getByLabelText('Duração do fade (s)');
    expect(fade).toHaveValue(1);
    await user.clear(fade);
    await user.type(fade, '1.5');
    await salvar(user);
    expect(onSalvar).toHaveBeenLastCalledWith({ ...GRAVADO, transicao: { tipo: 'fade', duracaoMs: 1500 } });
  });

  describe('cortes do gravado', () => {
    it('os campos aparecem só no gravado, vazios, com a dica; "No ar" só com algum corte', async () => {
      const { user } = abrir();
      const pular = screen.getByLabelText('Pular no começo');
      const cortar = screen.getByLabelText('Cortar no fim');
      expect(pular).toHaveValue('');
      expect(pular).toHaveAttribute('placeholder', 'mm:ss');
      expect(cortar).toHaveAttribute('placeholder', 'mm:ss');
      expect(screen.getAllByText('Vazio: sem corte.')).toHaveLength(2);
      expect(screen.queryByText(/No ar:/)).toBeNull();

      await user.click(screen.getByLabelText('Ao vivo'));
      expect(screen.queryByLabelText('Pular no começo')).toBeNull();
      expect(screen.queryByLabelText('Cortar no fim')).toBeNull();
    });

    it('o item com cortes abre com os campos preenchidos', async () => {
      abrir({ inicial: { ...GRAVADO, cortes: { inicioMs: 10_000, fimMs: 90_000 } } });
      expect(screen.getByLabelText('Pular no começo')).toHaveValue('00:10');
      expect(screen.getByLabelText('Cortar no fim')).toHaveValue('01:30');
      expect(await screen.findByText('No ar: 28:20 (arquivo: 30:00)')).toBeInTheDocument();
    });

    it('com o arquivo de 30:00 e 00:10 + 00:20, mostra No ar: 29:30 (arquivo: 30:00)', async () => {
      const { user } = abrir({ inicial: GRAVADO });
      await screen.findByText(/Hoje entraria/);
      await user.type(screen.getByLabelText('Pular no começo'), '00:10');
      await user.type(screen.getByLabelText('Cortar no fim'), '00:20');
      expect(screen.getByText('No ar: 29:30 (arquivo: 30:00)')).toBeInTheDocument();
      expect(screen.queryByText('Os cortes são maiores que o vídeo.')).toBeNull();
    });

    it('a duração a partir de 1 h aparece em hh:mm:ss', async () => {
      const { user } = abrir({
        inicial: GRAVADO,
        rotas: { 'GET /arquivos/origem': () => ({ ...PREVIA, duracaoMs: 90 * MIN }) },
      });
      await screen.findByText(/Hoje entraria/);
      await user.type(screen.getByLabelText('Pular no começo'), '10:00');
      expect(screen.getByText('No ar: 01:20:00 (arquivo: 01:30:00)')).toBeInTheDocument();
    });

    it('com cortes ≥ duração, mostra Os cortes são maiores que o vídeo. (e não o No ar); salvar continua livre', async () => {
      const { user, onSalvar } = abrir({ inicial: GRAVADO });
      await screen.findByText(/Hoje entraria/);
      await user.type(screen.getByLabelText('Pular no começo'), '15:00');
      expect(screen.getByText('No ar: 15:00 (arquivo: 30:00)')).toBeInTheDocument();
      expect(screen.queryByText('Os cortes são maiores que o vídeo.')).toBeNull();
      await user.type(screen.getByLabelText('Cortar no fim'), '15:00');
      expect(screen.getByText('Os cortes são maiores que o vídeo.')).toBeInTheDocument();
      expect(screen.queryByText(/No ar:/)).toBeNull();

      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith({ ...GRAVADO, cortes: { inicioMs: 900_000, fimMs: 900_000 } });
    });

    it('sem a duração do arquivo, não há "No ar" nem aviso', async () => {
      const { user } = abrir({
        inicial: GRAVADO,
        rotas: { 'GET /arquivos/origem': () => ({ ...PREVIA, duracaoMs: null }) },
      });
      await screen.findByText(/Hoje entraria/);
      await user.type(screen.getByLabelText('Pular no começo'), '00:10');
      expect(screen.queryByText(/No ar:/)).toBeNull();
      expect(screen.queryByText(/Os cortes são maiores/)).toBeNull();
    });

    it('um corte que não se lê não mostra "No ar"', async () => {
      const { user } = abrir({ inicial: GRAVADO });
      await screen.findByText(/Hoje entraria/);
      await user.type(screen.getByLabelText('Pular no começo'), 'abc');
      expect(screen.queryByText(/No ar:/)).toBeNull();
      expect(screen.queryByText(/Os cortes são maiores/)).toBeNull();
    });

    it('salvar manda cortes { inicioMs: 10000, fimMs: 20000 }', async () => {
      const { user, onSalvar } = abrir({ inicial: GRAVADO });
      await user.type(screen.getByLabelText('Pular no começo'), '00:10');
      await user.type(screen.getByLabelText('Cortar no fim'), '0:20');
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith({ ...GRAVADO, cortes: { inicioMs: 10_000, fimMs: 20_000 } });
    });

    it('apagar os cortes: o item salvo volta sem a chave cortes', async () => {
      const { user, onSalvar } = abrir({ inicial: { ...GRAVADO, cortes: { inicioMs: 10_000, fimMs: 0 } } });
      await user.clear(screen.getByLabelText('Pular no começo'));
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledTimes(1);
      expect(vi.mocked(onSalvar).mock.calls[0][0]).toStrictEqual(GRAVADO);
    });

    it('corte inválido é erro no diálogo e nada é salvo', async () => {
      const { user, onSalvar } = abrir({ inicial: GRAVADO });
      await user.type(screen.getByLabelText('Cortar no fim'), '61:00');
      await salvar(user);
      expect(await screen.findByRole('alert')).toHaveTextContent('Corte inválido (use mm:ss ou hh:mm:ss).');
      expect(onSalvar).not.toHaveBeenCalled();
    });
  });

  it('GCs: inativos desabilitados; incluir e tirar', async () => {
    const { user, onSalvar } = abrir({ inicial: { ...GRAVADO, gcs: [] } });
    expect(screen.getByText('Nenhum GC.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ GC' }));
    const gc = screen.getByLabelText('GC');
    await waitFor(() => expect(opcoes(gc)).toEqual(['— GC do NTV-GC —', 'Programa C', 'Antigo (inativo) [desabilitado]']));
    expect(screen.getByLabelText('Referência do GC')).toHaveValue('inicio');
    expect(screen.getByLabelText('Deslocamento do GC')).toHaveValue('00:00:05');
    expect(screen.getByLabelText('Duração do GC (s)')).toHaveValue(8);

    await salvar(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Escolha o GC.');

    await user.selectOptions(gc, 'gc1');
    await user.selectOptions(screen.getByLabelText('Referência do GC'), 'fim');
    const deslocamento = screen.getByLabelText('Deslocamento do GC');
    await user.clear(deslocamento);
    await user.type(deslocamento, '00:01:00');
    const duracao = screen.getByLabelText('Duração do GC (s)');
    await user.clear(duracao);
    await user.type(duracao, '6');
    await salvar(user);
    expect(onSalvar).toHaveBeenLastCalledWith({
      ...GRAVADO,
      gcs: [{ gcPadraoId: 'gc1', referencia: 'fim', deslocamentoMs: 60_000, duracaoMs: 6000 }],
    });

    await user.click(screen.getByRole('button', { name: 'Tirar o GC' }));
    expect(screen.getByText('Nenhum GC.')).toBeInTheDocument();
    await salvar(user);
    expect(onSalvar).toHaveBeenLastCalledWith({ ...GRAVADO, gcs: [] });
  });

  it('NTV-GC fora: "NTV-GC não respondeu" e os GCs do item continuam', async () => {
    const { user, onSalvar } = abrir({
      inicial: GRAVADO,
      rotas: { 'GET /gcs': () => { throw falhaDaApi(422, ['NTV-GC não respondeu (recusou a conexão)']); } },
    });
    expect(await screen.findByText(/NTV-GC não respondeu/)).toBeInTheDocument();
    const gc = screen.getByLabelText('GC');
    expect(gc).toHaveValue('gc1');
    expect(opcoes(gc)).toEqual(['— GC do NTV-GC —', 'gc1']);
    await salvar(user);
    expect(onSalvar).toHaveBeenCalledWith(GRAVADO);
  });

  it('a escolha do tipo diz Ao vivo', () => {
    abrir();
    expect(screen.getByLabelText('Vídeo gravado')).toBeChecked();
    expect(screen.getByLabelText('Ao vivo')).not.toBeChecked();
    expect(screen.queryByLabelText('Live SRT')).toBeNull();
  });

  it('trocar de tipo e voltar não perde o que foi preenchido', async () => {
    const { user, onSalvar } = abrir({ inicial: GRAVADO });
    await user.click(screen.getByLabelText('Ao vivo'));
    expect(screen.queryByLabelText('Vídeo')).toBeNull();
    await user.click(screen.getByLabelText('Vídeo gravado'));
    expect(screen.getByLabelText('Vídeo')).toHaveValue('D:\\P\\Missa');
    await salvar(user);
    expect(onSalvar).toHaveBeenCalledWith(GRAVADO);
  });

  describe('escolher Rede Minas', () => {
    const AJUDA = 'A Rede Minas fica no ar até o próximo item com horário fixo. Se for o último item, a grade acaba nele.';
    const REDE: ItemModelo = {
      id: 'rede1',
      nome: 'Rede Minas da tarde',
      tipo: 'rede',
      inicio: { tipo: 'fixo', horario: '09:00:00' },
      transicao: { tipo: 'corte' },
      gravar: false,
      gcs: [],
    };

    it('a opção vem depois de Ao vivo, e o item novo preenche o nome e mostra só a ajuda', async () => {
      const { user, onSalvar } = abrir();
      const tipos = screen.getAllByRole('radio').slice(0, 3).map((r) => r.parentElement?.textContent);
      expect(tipos).toEqual(['Vídeo gravado', 'Ao vivo', 'Rede Minas']);

      await user.click(screen.getByLabelText('Rede Minas'));
      expect(screen.getByLabelText('Rede Minas')).toBeChecked();
      expect(screen.getByLabelText('Nome')).toHaveValue('Rede Minas');
      expect(screen.getByText(AJUDA)).toBeInTheDocument();
      // Somem o vídeo, a entrada da live, os GCs e o "Gravar".
      expect(screen.queryByLabelText('Vídeo')).toBeNull();
      expect(screen.queryByLabelText('Pasta do programa (o mais recente)')).toBeNull();
      expect(screen.queryByLabelText('Pular no começo')).toBeNull();
      expect(screen.queryByLabelText('Entrada do vMix')).toBeNull();
      expect(screen.queryByLabelText('Horário limite')).toBeNull();
      expect(screen.queryByText('GCs')).toBeNull();
      expect(screen.queryByRole('button', { name: '+ GC' })).toBeNull();
      expect(screen.queryByText(/Gravar este item/)).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
      // Ficam o nome, o tipo, o início e a transição.
      expect(screen.getByLabelText('Transição de entrada')).toBeInTheDocument();
      expect(screen.getByLabelText('Horário fixo')).toBeInTheDocument();

      await user.click(screen.getByLabelText('Horário fixo'));
      await user.type(screen.getByLabelText('Horário de início'), '09:00');
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith(
        expect.objectContaining({ tipo: 'rede', nome: 'Rede Minas', gravar: false, gcs: [] }),
      );
      expect(onSalvar).toHaveBeenCalledWith({
        id: expect.stringMatching(/^[0-9a-f]{12}$/),
        nome: 'Rede Minas',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: '09:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      });
    });

    it('o nome digitado fica; o nome só de espaços é trocado', async () => {
      const { user } = abrir();
      await user.type(screen.getByLabelText('Nome'), 'Rede da tarde');
      await user.click(screen.getByLabelText('Rede Minas'));
      expect(screen.getByLabelText('Nome')).toHaveValue('Rede da tarde');

      await user.click(screen.getByLabelText('Vídeo gravado'));
      await user.clear(screen.getByLabelText('Nome'));
      await user.type(screen.getByLabelText('Nome'), '   ');
      await user.click(screen.getByLabelText('Rede Minas'));
      expect(screen.getByLabelText('Nome')).toHaveValue('Rede Minas');
    });

    it('abre com o item que existe e salva o mesmo item, sem GC nem Gravar', async () => {
      const { user, onSalvar } = abrir({ inicial: REDE });
      expect(screen.getByLabelText('Rede Minas')).toBeChecked();
      expect(screen.getByLabelText('Nome')).toHaveValue('Rede Minas da tarde');
      expect(screen.getByText(AJUDA)).toBeInTheDocument();
      expect(screen.queryByText('GCs')).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith(REDE);
    });

    it('um gravado com GC e "gravar" que vira Rede Minas sai sem os dois', async () => {
      const { user, onSalvar } = abrir({ inicial: { ...GRAVADO, gravar: true } });
      await user.click(screen.getByLabelText('Rede Minas'));
      // O nome do item fica.
      expect(screen.getByLabelText('Nome')).toHaveValue('Missa');
      await salvar(user);
      expect(onSalvar).toHaveBeenCalledWith({
        id: 'missa',
        nome: 'Missa',
        tipo: 'rede',
        inicio: { tipo: 'fixo', horario: '10:00:00' },
        transicao: { tipo: 'corte' },
        gravar: false,
        gcs: [],
      });
    });

    it('não pede vídeo nem entrada: o horário fixo inválido ainda é erro', async () => {
      const { user, onSalvar } = abrir();
      await user.click(screen.getByLabelText('Rede Minas'));
      await user.click(screen.getByLabelText('Horário fixo'));
      await user.type(screen.getByLabelText('Horário de início'), '9h');
      await salvar(user);
      expect(screen.getByRole('alert')).toHaveTextContent('Horário de início inválido');
      expect(onSalvar).not.toHaveBeenCalled();
    });

    it('trocar de volta para Vídeo gravado traz o vídeo e o Gravar de novo', async () => {
      const { user } = abrir({ inicial: { ...GRAVADO, gravar: true } });
      await user.click(screen.getByLabelText('Rede Minas'));
      await user.click(screen.getByLabelText('Vídeo gravado'));
      expect(screen.getByLabelText('Vídeo')).toHaveValue('D:\\P\\Missa');
      expect(screen.getByRole('checkbox')).toBeChecked();
      expect(screen.queryByText(AJUDA)).toBeNull();
    });
  });

  it('origem: trocar para arquivo fixo limpa o caminho', async () => {
    const { user } = abrir({ inicial: GRAVADO });
    await user.click(screen.getByLabelText('Arquivo fixo'));
    expect(screen.getByLabelText('Vídeo')).toHaveValue('');
    await salvar(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Escolha o arquivo.');
  });

  it('Cancelar fecha sem salvar', async () => {
    const { user, onSalvar, onFechar } = abrir({ inicial: GRAVADO });
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onFechar).toHaveBeenCalledTimes(1);
    expect(onSalvar).not.toHaveBeenCalled();
  });
});
