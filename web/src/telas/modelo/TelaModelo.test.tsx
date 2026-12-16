import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chaves } from '@/api/consultas';
import type { GcPadrao, GravacaoModelo, ItemModelo, ModeloDoDia, PlanoPrevisto, PreviaDeOrigem } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, instalarApiFalsa, type PedidoFalso, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaModelo } from './TelaModelo';

const SABADO = '2026-12-12';
const MIN = 60_000;
const t = (horario: string, data = SABADO): number => instante(data, horario);

/** Os nomes dos dias como a API os escreve nas mensagens (`api/src/grades/horarios.ts`). */
const NOMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const outraPessoa = (dia: number) => `outra pessoa mudou o modelo de ${NOMES[dia]}; recarregue a tela e refaça a mudança`;

const GCS: GcPadrao[] = [{ id: 'gc1', nome: 'Programa C', ativo: true }];

const MISSA: ItemModelo = {
  id: 'missa',
  nome: 'Missa',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '10:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [{ gcPadraoId: 'gc1', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
};
const NOVELA: ItemModelo = {
  id: 'novela',
  nome: 'Novela',
  tipo: 'gravado',
  inicio: { tipo: 'emSeguida' },
  transicao: { tipo: 'fade', duracaoMs: 1000 },
  gravar: true,
  origem: { tipo: 'arquivo', caminho: 'D:\\P\\novela.mp4' },
  gcs: [],
};
const JORNAL: ItemModelo = {
  id: 'jornal',
  nome: 'Jornal',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '11:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  input: 'SRT-1',
  limite: '12:00:00',
  reserva: { tipo: 'pasta', caminho: 'E:\\Reservas\\Jornal' },
  gcs: [],
};

const REDE_DA_TARDE: ItemModelo = {
  id: 'rede-tarde',
  nome: 'Rede Minas',
  tipo: 'rede',
  inicio: { tipo: 'fixo', horario: '11:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  gcs: [],
};

const semModelo = (diaSemana: number): ModeloDoDia => ({ diaSemana, itens: [], gravacoes: [], versao: null });
const doSabado = (itens: ItemModelo[], extra: Partial<ModeloDoDia> = {}): ModeloDoDia => ({
  diaSemana: 6,
  itens,
  gravacoes: [],
  versao: 77,
  ...extra,
});

const EP2 = { caminho: 'D:\\P\\Missa\\ep2.mp4', modificadoEm: t('08:00', '2026-12-09'), tamanho: 1000 };

/** Como o `GET /api/modelos/:dia/plano` responde (`api/src/grades/plano.ts`): Missa 10:00–10:30, Novela até 10:50. */
const PLANO: PlanoPrevisto = {
  data: SABADO,
  itens: [
    { itemId: 'missa', inicio: t('10:00'), fim: t('10:30'), desfecho: 'ok', arquivo: { ...EP2, duracaoMs: 30 * MIN, antigo: false }, reserva: null },
    {
      itemId: 'novela',
      inicio: t('10:30'),
      fim: t('10:50'),
      desfecho: 'ok',
      arquivo: { caminho: 'D:\\P\\novela.mp4', modificadoEm: t('09:00', '2026-12-08'), tamanho: 1000, duracaoMs: 20 * MIN, antigo: false },
      reserva: null,
    },
  ],
  contingencias: [],
  conflitos: [],
  problemas: [],
};

/** Com o Jornal (live) às 11:00: 10 min de contingência entre a Novela e ele. */
const PLANO_COM_JORNAL: PlanoPrevisto = {
  ...PLANO,
  itens: [
    ...PLANO.itens,
    { itemId: 'jornal', inicio: t('11:00'), fim: t('12:00'), desfecho: 'ok', arquivo: null, reserva: null },
  ],
  contingencias: [{ inicio: t('10:50'), fim: t('11:00') }],
};

const PREVIA: PreviaDeOrigem = { arquivo: EP2, duracaoMs: 30 * MIN, antigo: false, erro: null };

interface CorpoDoPut {
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  versao: number | null;
}

/**
 * Os modelos como o `ModelosService` os guarda: `GET /modelos` (os 7), `GET /modelos/:dia`, `GET /modelos/:dia/plano`
 * (404 sem itens) e o `PUT /modelos/:dia` que só troca se a versão é a guardada (senão 409) e, sem itens, deixa o dia
 * sem modelo (gravações junto, versão `null`).
 */
function servidorDeModelos(iniciais: Partial<Record<number, ModeloDoDia>>, planos: Partial<Record<number, PlanoPrevisto>>) {
  const modelos = [0, 1, 2, 3, 4, 5, 6].map((dia) => iniciais[dia] ?? semModelo(dia));
  let proximaVersao = 1000;
  const rotas: Record<string, RotaFalsa> = { 'GET /modelos': () => modelos };
  for (const dia of [0, 1, 2, 3, 4, 5, 6]) {
    rotas[`GET /modelos/${dia}`] = () => modelos[dia];
    rotas[`GET /modelos/${dia}/plano`] = () => {
      if (modelos[dia].itens.length === 0) throw falhaDaApi(404, [`não há modelo para ${NOMES[dia]}`]);
      return planos[dia] ?? { data: SABADO, itens: [], contingencias: [], conflitos: [], problemas: [] };
    };
    rotas[`PUT /modelos/${dia}`] = ({ corpo }) => {
      const { itens, gravacoes, versao } = corpo as CorpoDoPut;
      if (versao !== modelos[dia].versao) throw falhaDaApi(409, [outraPessoa(dia)]);
      modelos[dia] = itens.length === 0 ? semModelo(dia) : { diaSemana: dia, itens, gravacoes, versao: proximaVersao++ };
      return modelos[dia];
    };
  }
  return { modelos, rotas };
}

function abrir({
  modelos = { 6: doSabado([MISSA, NOVELA]) },
  planos = { 6: PLANO },
  rotas = {},
}: {
  modelos?: Partial<Record<number, ModeloDoDia>>;
  planos?: Partial<Record<number, PlanoPrevisto>>;
  rotas?: Record<string, RotaFalsa>;
} = {}) {
  const servidor = servidorDeModelos(modelos, planos);
  const falsa = instalarApiFalsa({
    'GET /gcs': () => GCS,
    'GET /vmix/inputs': () => [],
    'GET /arquivos/origem': () => PREVIA,
    ...servidor.rotas,
    ...rotas,
  });
  const user = userEvent.setup();
  const { queryClient } = renderizar(
    <>
      <TelaModelo />
      <Toaster />
    </>,
    { rota: '/modelo' },
  );
  const chamadas = (rota: string) => falsa.chamadas.filter((c) => `${c.metodo} ${c.url}` === rota);
  const ultimaChamada = (rota: string) => chamadas(rota).at(-1);
  return { user, servidor, falsa, chamadas, ultimaChamada, queryClient };
}

/** Um pedido que só responde quando o teste solta. */
function segurar(rota: RotaFalsa) {
  let soltar!: () => void;
  const solto = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const segurada = async (pedido: PedidoFalso) => {
    await solto;
    return rota(pedido);
  };
  return { segurada, soltar };
}

const linha = (nome: string) => screen.getByRole('listitem', { name: nome });
const achar = (nome: string) => screen.findByRole('listitem', { name: nome });

/** Os nomes dos itens da lista, na ordem (a linha de contingência não tem nome). */
const nomesNaLista = () =>
  within(screen.getByRole('list', { name: 'Itens' }))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))
    .filter((nome) => nome !== null);

const botaoDoDia = (nome: string | RegExp) => screen.getByRole('button', { name: nome });

afterEach(() => {
  vi.useRealTimers();
  // O sonner guarda os avisos num lugar só e o `Toaster` do teste seguinte os mostraria de novo.
  toast.dismiss();
});

describe('Tela Grade modelo — dias', () => {
  it('um botão por dia com a quantidade de itens; abre no sábado quando ele tem itens', async () => {
    abrir({ modelos: { 2: { ...semModelo(2), itens: [JORNAL], versao: 5 }, 6: doSabado([MISSA, NOVELA]) } });
    expect(await screen.findByRole('button', { name: 'Sáb (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(botaoDoDia('Ter (1)')).toHaveAttribute('aria-pressed', 'false');
    expect(botaoDoDia('Dom')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('button', { pressed: false }).map((b) => b.textContent)).toEqual([
      'Dom',
      'Seg',
      'Ter (1)',
      'Qua',
      'Qui',
      'Sex',
    ]);
    expect(await screen.findByText('Modelo de sábado')).toBeInTheDocument();
    expect(
      screen.getByText(
        'O modelo é o molde das grades deste dia da semana. Mudar o modelo vale para as grades geradas depois; as que já foram geradas não mudam. Os horários "em seguida" e os avisos abaixo usam os episódios que estão hoje nas pastas.',
      ),
    ).toBeInTheDocument();
  });

  it('sábado sem itens: abre no primeiro dia com itens', async () => {
    abrir({ modelos: { 2: { ...semModelo(2), itens: [JORNAL], versao: 5 }, 4: { ...semModelo(4), itens: [MISSA], versao: 6 } } });
    expect(await screen.findByRole('button', { name: 'Ter (1)' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Modelo de terça')).toBeInTheDocument();
    expect(await achar('Jornal')).toBeInTheDocument();
  });

  it('nenhum dia com itens: abre no sábado, sem itens e sem pedir o plano (a API responde 404)', async () => {
    const { chamadas } = abrir({ modelos: {} });
    expect(await screen.findByRole('button', { name: 'Sáb' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Sem itens: neste dia o playout não age.')).toBeInTheDocument();
    expect(chamadas('GET /modelos/6/plano')).toHaveLength(0);
  });

  it('trocar de dia mostra o modelo daquele dia', async () => {
    const { user } = abrir({ modelos: { 2: { ...semModelo(2), itens: [JORNAL], versao: 5 }, 6: doSabado([MISSA]) } });
    await achar('Missa');
    await user.click(botaoDoDia('Ter (1)'));
    expect(await screen.findByText('Modelo de terça')).toBeInTheDocument();
    expect(await achar('Jornal')).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'Missa' })).toBeNull();
    expect(botaoDoDia('Ter (1)')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a rota /modelo abre a tela', async () => {
    instalarApiFalsa({ 'GET /gcs': () => GCS, ...servidorDeModelos({ 6: doSabado([MISSA]) }, { 6: PLANO }).rotas });
    renderizar(<RotasDoApp />, { rota: '/modelo' });
    expect(screen.getByRole('heading', { level: 2, name: 'Grade modelo' })).toBeInTheDocument();
    expect(await achar('Missa')).toBeInTheDocument();
  });
});

describe('Tela Grade modelo — a lista', () => {
  it('em seguida mostra o horário do plano com os segundos; contingência entre itens com a duração', async () => {
    abrir({ modelos: { 6: doSabado([MISSA, NOVELA, JORNAL]) }, planos: { 6: PLANO_COM_JORNAL } });
    const novela = await achar('Novela');
    expect(await within(novela).findByText('10:30:00')).toBeInTheDocument();
    expect(within(novela).getByText('EM SEGUIDA')).toBeInTheDocument();
    expect(screen.getByText('contingência · 10 min')).toBeInTheDocument();
    // A contingência fica entre a Novela e o Jornal.
    const linhas = within(screen.getByRole('list', { name: 'Itens' })).getAllByRole('listitem');
    expect(linhas.map((li) => li.getAttribute('aria-label') ?? li.textContent)).toEqual([
      'Missa',
      'Novela',
      '10:50:00–11:00:00contingência · 10 min',
      'Jornal',
    ]);
  });

  it('a linha do item: fixo, tipo, transição, origem, "hoje seria", GCs e selos', async () => {
    abrir({
      modelos: { 6: doSabado([MISSA, NOVELA, JORNAL]) },
      planos: {
        6: {
          ...PLANO_COM_JORNAL,
          conflitos: [{ itemId: 'novela', texto: '"Novela" passa das 11h00 em 10 min' }],
          problemas: [{ itemId: 'jornal', texto: 'não achei o input "SRT-1" no vMix' }],
        },
      },
    });
    const missa = await achar('Missa');
    expect(within(missa).getByText('FIXO')).toBeInTheDocument();
    expect(within(missa).getByText('10:00:00')).toBeInTheDocument();
    expect(within(missa).getByText('· Gravado · corte')).toBeInTheDocument();
    expect(within(missa).getByText('📁 D:\\P\\Missa')).toBeInTheDocument();
    expect(await within(missa).findByText('hoje seria')).toBeInTheDocument();
    expect(within(missa).getByText('ep2.mp4')).toBeInTheDocument();
    expect(within(missa).getByText('· 30 min · 09/12 08:00')).toBeInTheDocument();
    expect(await within(missa).findByText('+00:00:05 GC "Programa C" por 8 s')).toBeInTheDocument();

    const novela = linha('Novela');
    expect(within(novela).getByText('· Gravado · fade 1 s')).toBeInTheDocument();
    expect(within(novela).getByText('🎞 D:\\P\\novela.mp4')).toBeInTheDocument();
    expect(within(novela).getByText('⚠ "Novela" passa das 11h00 em 10 min')).toBeInTheDocument();
    expect(within(novela).getByText('● gravar')).toBeInTheDocument();

    const jornal = linha('Jornal');
    expect(within(jornal).getByText('· Ao vivo · corte')).toBeInTheDocument();
    expect(jornal).toHaveTextContent('Input SRT-1 · limite 12:00');
    expect(jornal).toHaveTextContent('Reserva: pasta Jornal');
    expect(within(jornal).getByText('✕ não achei o input "SRT-1" no vMix')).toBeInTheDocument();
  });

  it('sem o plano ainda: "…" no em seguida', async () => {
    abrir({ rotas: { 'GET /modelos/6/plano': () => new Promise(() => {}) } });
    const novela = await achar('Novela');
    expect(within(novela).getByText('…')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('10:00:00')).toBeInTheDocument();
  });

  it('o plano falhou: a tela avisa e a lista fica sem os horários previstos', async () => {
    abrir({ rotas: { 'GET /modelos/6/plano': () => { throw falhaDaApi(500, ['o disco não respondeu']); } } });
    expect(
      await screen.findByText('Não deu para calcular os horários e os avisos: o disco não respondeu'),
    ).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('…')).toBeInTheDocument();
  });
});

describe('Tela Grade modelo — cada ação salva o dia inteiro na hora', () => {
  it('subir salva o dia inteiro na hora, com a versão', async () => {
    const { user, ultimaChamada, chamadas } = abrir();
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(ultimaChamada('PUT /modelos/6')).toBeDefined());
    expect(ultimaChamada('PUT /modelos/6')?.corpo).toEqual({ itens: [NOVELA, MISSA], gravacoes: [], versao: 77 });
    expect(ultimaChamada('PUT /modelos/6')?.headers['Content-Type']).toBe('application/json');
    // A lista passa a ser a que o servidor guardou, e o plano é refeito.
    await waitFor(() => expect(nomesNaLista()).toEqual(['Novela', 'Missa']));
    expect(await screen.findByText('Modelo de sábado salvo')).toBeInTheDocument();
    await waitFor(() => expect(chamadas('GET /modelos/6/plano')).toHaveLength(2));
  });

  it('a mudança seguinte vai com a versão nova', async () => {
    const { user, chamadas } = abrir();
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(nomesNaLista()).toEqual(['Novela', 'Missa']));
    await waitFor(() => expect(within(linha('Novela')).getByRole('button', { name: 'Descer' })).toBeEnabled());
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Descer' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(2));
    expect(chamadas('PUT /modelos/6')[1].corpo).toEqual({ itens: [MISSA, NOVELA], gravacoes: [], versao: 1000 });
  });

  it('a API recusa: a mensagem aparece e a lista fica como no servidor', async () => {
    const recusa = 'item "novela": o primeiro item da grade precisa ter horário fixo (não pode ser "emSeguida")';
    const { user, chamadas } = abrir({
      rotas: {
        'PUT /modelos/6': () => {
          throw falhaDaApi(400, [recusa]);
        },
      },
    });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Subir' }));
    expect(await screen.findByText(recusa)).toBeInTheDocument();
    expect(chamadas('PUT /modelos/6')).toHaveLength(1);
    expect(nomesNaLista()).toEqual(['Missa', 'Novela']);
    expect(screen.queryByText('Modelo de sábado salvo')).toBeNull();
  });

  it('outra pessoa mudou: 409, mensagem e recarrega', async () => {
    const { user, servidor, chamadas } = abrir();
    await achar('Novela');
    // Outra pessoa salva o sábado (com o Jornal no fim) depois que esta tela leu.
    servidor.modelos[6] = doSabado([MISSA, NOVELA, JORNAL], { versao: 80 });
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Subir' }));
    expect(await screen.findByText(outraPessoa(6))).toBeInTheDocument();
    // Recarregou: a lista e a contagem são as da outra pessoa; nada desta mudança ficou.
    expect(await achar('Jornal')).toBeInTheDocument();
    expect(nomesNaLista()).toEqual(['Missa', 'Novela', 'Jornal']);
    expect(await screen.findByRole('button', { name: 'Sáb (3)' })).toBeInTheDocument();
    // A mudança seguinte já vai com a versão da outra pessoa.
    await user.click(within(linha('Jornal')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(2));
    expect(chamadas('PUT /modelos/6')[1].corpo).toEqual({ itens: [MISSA, JORNAL, NOVELA], gravacoes: [], versao: 80 });
  });

  it('409: a tela fica ocupada até o modelo novo chegar', async () => {
    const leitura = segurar(() => doSabado([MISSA, NOVELA, JORNAL], { versao: 80 }));
    let releu = false;
    const { user, chamadas } = abrir({
      rotas: {
        'PUT /modelos/6': () => {
          releu = true;
          throw falhaDaApi(409, [outraPessoa(6)]);
        },
        // A primeira leitura responde na hora; a de depois do 409 espera o teste.
        'GET /modelos/6': (pedido) => (releu ? leitura.segurada(pedido) : doSabado([MISSA, NOVELA])),
      },
    });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Subir' }));
    // O 409 já chegou e a tela já pediu o modelo de novo...
    await waitFor(() => expect(chamadas('GET /modelos/6')).toHaveLength(2));
    // ...mas, enquanto o modelo novo não chega, nada de mandar outra mudança com a versão velha.
    expect(within(linha('Missa')).getByRole('button', { name: 'Descer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Item' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Gravação' })).toBeDisabled();
    leitura.soltar();
    expect(await screen.findByText(outraPessoa(6))).toBeInTheDocument();
    expect(await achar('Jornal')).toBeInTheDocument();
    expect(within(linha('Missa')).getByRole('button', { name: 'Descer' })).toBeEnabled();
  });

  it('uma leitura do modelo que saiu antes de salvar e chega depois não põe a versão velha de volta', async () => {
    let segurando = false;
    const antiga = segurar(() => doSabado([MISSA, NOVELA])); // a versão 77, de antes de salvar
    let servidor!: ReturnType<typeof abrir>['servidor'];
    const aberta = abrir({
      rotas: { 'GET /modelos/6': (pedido) => (segurando ? antiga.segurada(pedido) : servidor.modelos[6]) },
    });
    servidor = aberta.servidor;
    const { user, chamadas, queryClient } = aberta;
    await achar('Novela');

    // A leitura sai (outra aba, a janela que volta ao foco...) e fica no caminho.
    segurando = true;
    void queryClient.refetchQueries({ queryKey: chaves.modelo(6), exact: true });
    await waitFor(() => expect(chamadas('GET /modelos/6')).toHaveLength(2));
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Subir' }));
    await waitFor(() => expect(nomesNaLista()).toEqual(['Novela', 'Missa']));

    antiga.soltar(); // ela chega agora, com a versão de antes
    await new Promise((esperar) => setTimeout(esperar, 50));
    expect(nomesNaLista()).toEqual(['Novela', 'Missa']);
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Descer' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(2));
    expect((chamadas('PUT /modelos/6')[1].corpo as CorpoDoPut).versao).toBe(1000);
  });

  it('tirar pede confirmação e salva o dia sem o item', async () => {
    const { user, chamadas } = abrir();
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Tirar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Tirar o item do modelo?' });
    expect(within(dialogo).getByText('"Missa" sai do modelo de sábado. As grades já geradas não mudam.')).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(chamadas('PUT /modelos/6')).toHaveLength(0);

    await user.click(within(linha('Missa')).getByRole('button', { name: 'Tirar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tirar' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    expect(chamadas('PUT /modelos/6')[0].corpo).toEqual({ itens: [NOVELA], gravacoes: [], versao: 77 });
    await waitFor(() => expect(nomesNaLista()).toEqual(['Novela']));
  });

  it('tirar o último item: o dia fica sem modelo', async () => {
    const { user } = abrir({ modelos: { 6: doSabado([MISSA]) } });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Tirar' }));
    // Sem gravações soltas, só o texto do protótipo.
    expect(
      within(screen.getByRole('dialog')).getByText('"Missa" sai do modelo de sábado. As grades já geradas não mudam.'),
    ).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tirar' }));
    expect(await screen.findByText('Sem itens: neste dia o playout não age.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Sáb' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('tirar o último item de um dia com gravações soltas: a pergunta avisa que elas saem junto', async () => {
    const gravacoes: GravacaoModelo[] = [{ horario: '06:00:00', comando: 'iniciar' }];
    const { user, chamadas } = abrir({ modelos: { 6: doSabado([MISSA], { gravacoes }) } });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Tirar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Tirar o item do modelo?' });
    expect(
      within(dialogo).getByText(
        '"Missa" sai do modelo de sábado. As grades já geradas não mudam. As gravações soltas de sábado também saem, porque o dia fica sem modelo.',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Tirar' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    expect(chamadas('PUT /modelos/6')[0].corpo).toEqual({ itens: [], gravacoes, versao: 77 });
    // A API apagou o dia, com as gravações.
    expect(await screen.findByText('Sem itens: neste dia o playout não age.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Horário da gravação')).toBeNull();
  });

  it('com gravações soltas, tirar um item que não é o último: só o texto do protótipo', async () => {
    const { user } = abrir({
      modelos: { 6: doSabado([MISSA, NOVELA], { gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }] }) },
    });
    await user.click(within(await achar('Novela')).getByRole('button', { name: 'Tirar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Tirar o item do modelo?' });
    expect(
      within(dialogo).getByText('"Novela" sai do modelo de sábado. As grades já geradas não mudam.'),
    ).toBeInTheDocument();
    expect(within(dialogo).queryByText(/gravações soltas/)).toBeNull();
  });
});

describe('Tela Grade modelo — o diálogo do item', () => {
  it('editar: salva pelo mesmo PUT, fecha e a lista mostra o item novo', async () => {
    const { user, chamadas } = abrir();
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar "Missa" (modelo de sábado)' });
    await user.clear(within(dialogo).getByLabelText('Nome'));
    await user.type(within(dialogo).getByLabelText('Nome'), 'Missa das 10');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(chamadas('PUT /modelos/6')).toHaveLength(1);
    expect(chamadas('PUT /modelos/6')[0].corpo).toEqual({
      itens: [{ ...MISSA, nome: 'Missa das 10' }, NOVELA],
      gravacoes: [],
      versao: 77,
    });
    expect(await achar('Missa das 10')).toBeInTheDocument();
  });

  it('a recusa da API fica no diálogo, que não fecha; a lista continua a do servidor', async () => {
    const recusa = 'item "missa": horário fixo fora de ordem (precisa ser depois do horário fixo do item anterior)';
    const { user } = abrir({
      rotas: {
        'PUT /modelos/6': () => {
          throw falhaDaApi(400, [recusa]);
        },
      },
    });
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Editar' }));
    const dialogo = screen.getByRole('dialog');
    await user.clear(within(dialogo).getByLabelText('Horário de início'));
    await user.type(within(dialogo).getByLabelText('Horário de início'), '23:00');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    expect(await within(dialogo).findByRole('alert')).toHaveTextContent(recusa);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // Com o diálogo aberto o resto da tela fica fora da árvore acessível: fecha para olhar a lista.
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(linha('Missa')).getByText('10:00:00')).toBeInTheDocument();
  });

  it('+ Item: o item novo vai para o fim do dia', async () => {
    const { user, chamadas } = abrir();
    await achar('Missa');
    await user.click(screen.getByRole('button', { name: '+ Item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo item no modelo de sábado' });
    await user.type(within(dialogo).getByLabelText('Nome'), 'Extra');
    await user.type(within(dialogo).getByLabelText('Vídeo'), 'D:\\P\\Extra');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    const { itens } = chamadas('PUT /modelos/6')[0].corpo as CorpoDoPut;
    expect(itens.slice(0, 2)).toEqual([MISSA, NOVELA]);
    expect(itens[2]).toMatchObject({ nome: 'Extra', inicio: { tipo: 'emSeguida' }, origem: { tipo: 'pasta', caminho: 'D:\\P\\Extra' } });
    expect(await achar('Extra')).toBeInTheDocument();
  });

  it('+ Item depois de um item Rede Minas: o novo já vem com horário fixo (a Rede Minas fica no ar até ele)', async () => {
    const { user } = abrir({ modelos: { 6: doSabado([MISSA, REDE_DA_TARDE]) } });
    await achar('Rede Minas');
    await user.click(screen.getByRole('button', { name: '+ Item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo item no modelo de sábado' });
    expect(within(dialogo).getByLabelText('Horário fixo')).toBeChecked();
    expect(within(dialogo).getByLabelText('Em seguida')).not.toBeChecked();
  });

  it('+ Item num dia sem itens: o primeiro item já vem com horário fixo (o primeiro do dia precisa de um)', async () => {
    const { user, chamadas } = abrir({ modelos: {} });
    await screen.findByText('Sem itens: neste dia o playout não age.');
    await user.click(screen.getByRole('button', { name: '+ Item' }));
    const dialogo = screen.getByRole('dialog', { name: 'Novo item no modelo de sábado' });
    expect(within(dialogo).getByLabelText('Horário fixo')).toBeChecked();
    await user.type(within(dialogo).getByLabelText('Nome'), 'Abertura');
    await user.type(within(dialogo).getByLabelText('Horário de início'), '06:00');
    await user.type(within(dialogo).getByLabelText('Vídeo'), 'D:\\P\\Abertura');
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    const { itens, versao } = chamadas('PUT /modelos/6')[0].corpo as CorpoDoPut;
    expect(versao).toBeNull();
    expect(itens).toEqual([
      expect.objectContaining({
        nome: 'Abertura',
        inicio: { tipo: 'fixo', horario: '06:00:00' },
        origem: { tipo: 'pasta', caminho: 'D:\\P\\Abertura' },
      }),
    ]);
    expect(await achar('Abertura')).toBeInTheDocument();
  });

  it('a prévia do diálogo é a da próxima data do dia', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(instante('2026-12-10', '12:00:00')); // quinta: o próximo sábado é 12/12
    const { user, chamadas } = abrir();
    await user.click(within(await achar('Missa')).getByRole('button', { name: 'Editar' }));
    await waitFor(() => expect(chamadas('GET /arquivos/origem').length).toBeGreaterThan(0));
    expect(chamadas('GET /arquivos/origem')[0].params).toMatchObject({ caminho: 'D:\\P\\Missa', data: SABADO });
  });
});

describe('Tela Grade modelo — gravações soltas', () => {
  it('incluir uma gravação salva o dia com ela; tirar salva sem ela', async () => {
    const { user, chamadas } = abrir();
    await achar('Missa');
    expect(screen.getByText('Nenhuma. Para gravar um item inteiro, marque "gravar" no próprio item.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Gravação' }));
    await user.type(screen.getByLabelText('Horário da gravação'), '06:00{Enter}');

    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    expect(chamadas('PUT /modelos/6')[0].corpo).toEqual({
      itens: [MISSA, NOVELA],
      gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }],
      versao: 77,
    });
    await waitFor(() => expect(screen.getByLabelText('Horário da gravação')).toHaveValue('06:00:00'));

    await user.click(screen.getByRole('button', { name: 'Tirar a gravação' }));
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(2));
    expect(chamadas('PUT /modelos/6')[1].corpo).toEqual({ itens: [MISSA, NOVELA], gravacoes: [], versao: 1000 });
  });

  it('a gravação ainda sem horário fica no dia dela: trocar de dia não a leva junto', async () => {
    const { user, chamadas } = abrir({ modelos: { 2: { ...semModelo(2), itens: [JORNAL], versao: 5 }, 6: doSabado([MISSA]) } });
    // A terça já foi aberta: o modelo dela está no cache e aparece na hora, sem "Lendo…" no meio.
    await achar('Missa');
    await user.click(botaoDoDia('Ter (1)'));
    await achar('Jornal');
    await user.click(botaoDoDia('Sáb (1)'));
    await achar('Missa');
    await user.click(screen.getByRole('button', { name: '+ Gravação' }));
    await user.type(screen.getByLabelText('Horário da gravação'), '06:0');
    await user.click(botaoDoDia('Ter (1)'));
    await achar('Jornal');
    expect(screen.queryByLabelText('Horário da gravação')).toBeNull();
    expect(chamadas('PUT /modelos/6')).toHaveLength(0);
    expect(chamadas('PUT /modelos/2')).toHaveLength(0);
  });

  it('o conflito de gravação do plano (sem item) aparece nas gravações soltas', async () => {
    abrir({
      modelos: { 6: doSabado([MISSA, NOVELA], { gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }] }) },
      planos: { 6: { ...PLANO, conflitos: [{ itemId: null, texto: 'gravação das 06h00: iniciada e nunca parada' }] } },
    });
    expect(await screen.findByText('⚠ gravação das 06h00: iniciada e nunca parada')).toBeInTheDocument();
    for (const nome of ['Missa', 'Novela']) expect(within(linha(nome)).queryByText(/gravação das/)).toBeNull();
  });

  it('mudar o comando salva na hora; horário inválido não salva', async () => {
    const { user, chamadas } = abrir({
      modelos: { 6: doSabado([MISSA, NOVELA], { gravacoes: [{ horario: '06:00:00', comando: 'iniciar' }] }) },
    });
    await achar('Missa');
    await user.selectOptions(screen.getByLabelText('Comando da gravação'), 'parar');
    await waitFor(() => expect(chamadas('PUT /modelos/6')).toHaveLength(1));
    expect((chamadas('PUT /modelos/6')[0].corpo as CorpoDoPut).gravacoes).toEqual([{ horario: '06:00:00', comando: 'parar' }]);

    await waitFor(() => expect(screen.getByLabelText('Horário da gravação')).toBeEnabled());
    await user.clear(screen.getByLabelText('Horário da gravação'));
    await user.type(screen.getByLabelText('Horário da gravação'), '25:00{Enter}');
    expect(screen.getByText('horário inválido')).toBeInTheDocument();
    expect(chamadas('PUT /modelos/6')).toHaveLength(1);
  });
});
