import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { GcPadrao, ItemModelo, PlanoPrevisto, Previa } from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { ListaDeItens } from './ListaDeItens';

const DATA = '2026-12-12';
const MIN = 60_000;
const t = (horario: string, data = DATA): number => instante(data, horario);

const GCS: GcPadrao[] = [{ id: 'gc1', nome: 'Programa C', ativo: true }];

const MISSA: ItemModelo = {
  id: 'missa',
  nome: 'Missa',
  tipo: 'gravado',
  inicio: { tipo: 'fixo', horario: '10:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'pasta', caminho: 'D:\\P\\Missa' },
  gcs: [],
};
const NOVELA: ItemModelo = {
  id: 'novela',
  nome: 'Novela',
  tipo: 'gravado',
  inicio: { tipo: 'emSeguida' },
  transicao: { tipo: 'corte' },
  gravar: false,
  origem: { tipo: 'arquivo', caminho: 'D:\\P\\novela.mp4' },
  gcs: [],
};
const CULTO: ItemModelo = {
  id: 'culto',
  nome: 'Culto',
  tipo: 'live',
  inicio: { tipo: 'fixo', horario: '11:00:00' },
  transicao: { tipo: 'corte' },
  gravar: false,
  input: 'SRT-1',
  limite: '12:00:00',
  reserva: { tipo: 'pasta', caminho: 'E:\\Reservas\\Culto' },
  gcs: [],
};
const ITENS = [MISSA, NOVELA, CULTO];

/** Como o `GET /api/grades/:data/plano` responde (`api/src/grades/plano.ts`). */
const PLANO: PlanoPrevisto = {
  data: DATA,
  itens: [
    {
      itemId: 'missa',
      inicio: t('10:00'),
      fim: t('10:30'),
      desfecho: 'ok',
      arquivo: { caminho: 'D:\\P\\Missa\\ep2.mp4', modificadoEm: t('08:00', '2026-12-11'), tamanho: 1000, duracaoMs: 30 * MIN, antigo: false },
      reserva: null,
    },
    {
      itemId: 'novela',
      inicio: t('10:30'),
      fim: t('10:50'),
      desfecho: 'ok',
      arquivo: { caminho: 'D:\\P\\novela.mp4', modificadoEm: t('09:00', '2026-12-10'), tamanho: 1000, duracaoMs: 20 * MIN, antigo: false },
      reserva: null,
    },
    {
      itemId: 'culto',
      inicio: t('11:00'),
      fim: t('12:00'),
      desfecho: 'ok',
      arquivo: null,
      reserva: { caminho: 'E:\\Reservas\\Culto\\r1.mp4', modificadoEm: t('09:00', '2026-12-11'), tamanho: 1000, duracaoMs: 50 * MIN, antigo: false },
    },
  ],
  contingencias: [{ inicio: t('10:50'), fim: t('11:00') }],
  conflitos: [],
  problemas: [],
};

/** O vídeo da Missa tem 30 min e 23 s: a Novela, em seguida, começa no segundo em que ela termina. */
const PLANO_COM_SEGUNDOS: PlanoPrevisto = {
  ...PLANO,
  itens: [
    { ...PLANO.itens[0], fim: t('10:30:23') },
    { ...PLANO.itens[1], inicio: t('10:30:23'), fim: t('10:50:23') },
    PLANO.itens[2],
  ],
  contingencias: [{ inicio: t('10:50:23'), fim: t('11:00') }],
};

/** O episódio da Missa congelado ao armar (o mesmo do plano). */
const EP2_CONGELADO = { caminho: 'D:\\P\\Missa\\ep2.mp4', modificadoEm: t('08:00', '2026-12-11'), tamanho: 1000 };

/** Como o `GET /api/grades/:data` responde a prévia (`api/src/grades/tipos.ts`). */
const previaDe = (itemId: string, extra: Partial<Previa> = {}): Previa => ({
  itemId,
  arquivo: null,
  antigo: false,
  erro: null,
  maisNovo: null,
  reserva: null,
  ...extra,
});

type Props = ComponentProps<typeof ListaDeItens>;

function desenhar(props: Partial<Props> = {}) {
  const acoes = {
    onSubir: vi.fn(),
    onDescer: vi.fn(),
    onEditar: vi.fn(),
    onTirar: vi.fn(),
    onTrocarEpisodio: vi.fn(),
  };
  render(<ListaDeItens itens={ITENS} plano={PLANO} modo="data" dia="12/12/2026" gcs={GCS} {...acoes} {...props} />);
  return { ...acoes, user: userEvent.setup() };
}

const linha = (nome: string) => screen.getByRole('listitem', { name: nome });

describe('ListaDeItens — modo data', () => {
  it('horário previsto HH:MM:SS–HH:MM:SS, "vai entrar", a reserva da live e a contingência entre itens', () => {
    desenhar();
    expect(within(linha('Missa')).getByText('10:00:00–10:30:00')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('FIXO')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('10:30:00–10:50:00')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('EM SEGUIDA')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('vai entrar')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('ep2.mp4')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('· 30 min · 11/12 08:00')).toBeInTheDocument();
    expect(within(linha('Culto')).getByText('· Ao vivo · corte')).toBeInTheDocument();
    expect(linha('Culto')).toHaveTextContent('Input SRT-1 · limite 12:00');
    expect(linha('Culto')).toHaveTextContent('Reserva: pasta Culto → r1.mp4 (11/12 09:00)');
    expect(screen.getByText('contingência · 10 min')).toBeInTheDocument();
    expect(screen.queryByText('congelado')).toBeNull();
  });

  describe('gravado com cortes', () => {
    const cortado = (inicioMs: number, fimMs: number): ItemModelo => ({ ...MISSA, cortes: { inicioMs, fimMs } });

    it('o gravado de 30 min cortado em 1 min mostra 29:00 no ar (arquivo 30:00)', () => {
      desenhar({ itens: [cortado(30_000, 30_000), NOVELA, CULTO] });
      expect(within(linha('Missa')).getByText('· 29:00 no ar (arquivo 30:00) · 11/12 08:00')).toBeInTheDocument();
      expect(within(linha('Missa')).queryByText('· 30 min · 11/12 08:00')).toBeNull();
      // Sem cortes, a duração do arquivo, como sempre.
      expect(within(linha('Novela')).getByText('· 20 min · 10/12 09:00')).toBeInTheDocument();
    });

    it('só o começo, ou só o fim, também', () => {
      desenhar({ itens: [cortado(60_000, 0), NOVELA, CULTO] });
      expect(within(linha('Missa')).getByText(/· 29:00 no ar \(arquivo 30:00\)/)).toBeInTheDocument();
      cleanup();
      desenhar({ itens: [cortado(0, 10 * MIN), NOVELA, CULTO] });
      expect(within(linha('Missa')).getByText(/· 20:00 no ar \(arquivo 30:00\)/)).toBeInTheDocument();
    });

    it('um corte de 15 s aparece (ao minuto, seria 30 min dos dois lados): 29:45 no ar (arquivo 30:00)', () => {
      desenhar({ itens: [cortado(10_000, 5000), NOVELA, CULTO] });
      expect(within(linha('Missa')).getByText('· 29:45 no ar (arquivo 30:00) · 11/12 08:00')).toBeInTheDocument();
    });

    it('cortes que não deixam nada no ar: a duração do arquivo, sem "no ar" (o plano já avisa do problema)', () => {
      desenhar({ itens: [cortado(15 * MIN, 15 * MIN), NOVELA, CULTO] });
      expect(within(linha('Missa')).getByText('· 30 min · 11/12 08:00')).toBeInTheDocument();
      expect(linha('Missa')).not.toHaveTextContent('no ar (arquivo');
    });

    it('sem a duração do arquivo (ffprobe não leu), só a data', () => {
      const plano: PlanoPrevisto = {
        ...PLANO,
        itens: PLANO.itens.map((p) =>
          p.itemId === 'missa' && p.arquivo !== null ? { ...p, arquivo: { ...p.arquivo, duracaoMs: null } } : p,
        ),
      };
      desenhar({ itens: [cortado(30_000, 30_000), NOVELA, CULTO], plano });
      expect(within(linha('Missa')).getByText('· 11/12 08:00')).toBeInTheDocument();
    });
  });

  it('o segundo de cada item e da contingência, como o plano previu', () => {
    desenhar({ plano: PLANO_COM_SEGUNDOS });
    expect(within(linha('Missa')).getByText('10:00:00–10:30:23')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('10:30:23–10:50:23')).toBeInTheDocument();
    expect(screen.getByText('10:50:23–11:00:00')).toBeInTheDocument();
  });

  it('as exceções da data: selo no item e "Tirados só nesta data"', () => {
    desenhar({ excecoes: { itens: { novela: 'incluido', culto: 'alterado' }, tirados: ['Jornal', 'Angelus'] } });
    expect(within(linha('Novela')).getByText('incluído só nesta data')).toBeInTheDocument();
    expect(within(linha('Culto')).getByText('alterado só nesta data')).toBeInTheDocument();
    expect(within(linha('Missa')).queryByText(/só nesta data/)).toBeNull();
    expect(screen.getByText('Tirados só nesta data: Jornal, Angelus')).toBeInTheDocument();
  });

  it('armada: o arquivo vem com o selo "congelado"; chegou episódio mais novo → Trocar para este', async () => {
    const maisNovo = { caminho: 'D:\\P\\Missa\\ep3.mp4', modificadoEm: t('07:00'), tamanho: 1000 };
    const { user, onTrocarEpisodio } = desenhar({
      armada: true,
      previa: [previaDe('missa', { arquivo: EP2_CONGELADO, maisNovo }), previaDe('novela')],
    });
    expect(within(linha('Missa')).getByText('congelado')).toBeInTheDocument();
    expect(within(linha('Missa')).queryByText('vai entrar')).toBeNull();
    expect(linha('Missa')).toHaveTextContent('Chegou episódio mais novo: ep3.mp4 (12/12 07:00)');
    expect(within(linha('Novela')).queryByText(/Chegou episódio/)).toBeNull();
    await user.click(within(linha('Missa')).getByRole('button', { name: 'Trocar para este' }));
    expect(onTrocarEpisodio).toHaveBeenCalledWith(0);
  });

  it('armada: o congelado saiu da pasta e ela escolheria um mais velho → diz isso, com Trocar para este', async () => {
    const maisVelho = { caminho: 'D:\\P\\Missa\\ep1.mp4', modificadoEm: t('08:00', '2026-12-05'), tamanho: 900 };
    const { user, onTrocarEpisodio } = desenhar({
      armada: true,
      previa: [previaDe('missa', { arquivo: EP2_CONGELADO, maisNovo: maisVelho })],
    });
    expect(linha('Missa')).toHaveTextContent(
      'O episódio congelado não está mais na pasta; o playout escolheria: ep1.mp4 (05/12 08:00)',
    );
    expect(screen.queryByText(/Chegou episódio/)).toBeNull();
    await user.click(within(linha('Missa')).getByRole('button', { name: 'Trocar para este' }));
    expect(onTrocarEpisodio).toHaveBeenCalledWith(0);
  });

  it('armada: a reserva da live também avisa (mais novo, ou o congelado que saiu da pasta) → Trocar para este', async () => {
    const r1 = { caminho: 'E:\\Reservas\\Culto\\r1.mp4', modificadoEm: t('09:00', '2026-12-11'), tamanho: 1000 };
    const r2 = { caminho: 'E:\\Reservas\\Culto\\r2.mp4', modificadoEm: t('06:00'), tamanho: 1000 };
    const r0 = { caminho: 'E:\\Reservas\\Culto\\r0.mp4', modificadoEm: t('09:00', '2026-12-04'), tamanho: 1000 };
    const reservaDe = (maisNovo: typeof r1) => previaDe('culto', { reserva: { arquivo: r1, antigo: false, erro: null, maisNovo } });

    const { user, onTrocarEpisodio } = desenhar({ armada: true, previa: [reservaDe(r2)] });
    expect(linha('Culto')).toHaveTextContent('Reserva: chegou episódio mais novo: r2.mp4 (12/12 06:00)');
    await user.click(within(linha('Culto')).getByRole('button', { name: 'Trocar para este' }));
    expect(onTrocarEpisodio).toHaveBeenCalledWith(2);
    cleanup();

    desenhar({ armada: true, previa: [reservaDe(r0)] });
    expect(linha('Culto')).toHaveTextContent(
      'Reserva: o episódio congelado não está mais na pasta; o playout escolheria: r0.mp4 (04/12 09:00)',
    );
    expect(within(linha('Culto')).getByRole('button', { name: 'Trocar para este' })).toBeEnabled();
  });

  it('item que já foi ao ar (semAcoes): nem o aviso do episódio, nem o Trocar para este', () => {
    const maisNovo = { caminho: 'D:\\P\\Missa\\ep3.mp4', modificadoEm: t('07:00'), tamanho: 1000 };
    const r2 = { caminho: 'E:\\Reservas\\Culto\\r2.mp4', modificadoEm: t('06:00'), tamanho: 1000 };
    desenhar({
      armada: true,
      semAcoes: new Set(['missa', 'culto']),
      previa: [
        previaDe('missa', { arquivo: EP2_CONGELADO, maisNovo }),
        previaDe('culto', { reserva: { arquivo: null, antigo: false, erro: null, maisNovo: r2 } }),
      ],
    });
    for (const nome of ['Missa', 'Culto']) {
      expect(within(linha(nome)).queryByText(/episódio/)).toBeNull();
      expect(within(linha(nome)).queryByRole('button', { name: 'Trocar para este' })).toBeNull();
    }
  });

  it('não armada: o "mais novo" da prévia não aparece', () => {
    const maisNovo = { caminho: 'D:\\P\\Missa\\ep3.mp4', modificadoEm: t('07:00'), tamanho: 1000 };
    desenhar({ previa: [previaDe('missa', { maisNovo })] });
    expect(screen.queryByText(/Chegou episódio/)).toBeNull();
  });

  it('item em semAcoes: esmaecido, "já foi ao ar" e sem ações; o seguinte não sobe acima dele', () => {
    desenhar({ semAcoes: new Set(['missa']) });
    expect(linha('Missa').className).toContain('opacity-50');
    expect(within(linha('Missa')).getByText('já foi ao ar')).toBeInTheDocument();
    expect(within(linha('Missa')).queryAllByRole('button')).toEqual([]);
    expect(within(linha('Novela')).getByRole('button', { name: 'Subir' })).toBeDisabled();
    expect(within(linha('Novela')).getByRole('button', { name: 'Editar' })).toBeEnabled();
    expect(within(linha('Culto')).getByRole('button', { name: 'Subir' })).toBeEnabled();
  });

  it('sem plano: "…" no lugar do horário previsto', () => {
    desenhar({ plano: undefined });
    expect(within(linha('Missa')).getByText('…')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('…')).toBeInTheDocument();
    expect(screen.queryByText(/contingência/)).toBeNull();
    expect(screen.queryByText('vai entrar')).toBeNull();
  });

  it('tirar pergunta antes, com o texto da data: Cancelar não tira, Tirar tira', async () => {
    const { user, onTirar } = desenhar();
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Tirar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Tirar o item desta data?' });
    expect(within(dialogo).getByText('"Novela" sai só de 12/12/2026. O modelo não muda.')).toBeInTheDocument();
    await user.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(onTirar).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(within(linha('Novela')).getByRole('button', { name: 'Tirar' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tirar' }));
    expect(onTirar).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a grade de uma data continua existindo sem itens, com as gravações: tirar o último não avisa nada a mais', async () => {
    const { user } = desenhar({ itens: [MISSA], gravacoesSoltas: 2 });
    await user.click(within(linha('Missa')).getByRole('button', { name: 'Tirar' }));
    expect(
      within(screen.getByRole('dialog')).getByText('"Missa" sai só de 12/12/2026. O modelo não muda.'),
    ).toBeInTheDocument();
  });

  it('grade vazia', () => {
    desenhar({ itens: [], plano: { ...PLANO, itens: [], contingencias: [] } });
    expect(screen.getByText('Grade vazia.')).toBeInTheDocument();
  });
});

describe('ListaDeItens — o item Rede Minas', () => {
  const REDE: ItemModelo = {
    id: 'rede1',
    nome: 'Rede Minas da tarde',
    tipo: 'rede',
    inicio: { tipo: 'fixo', horario: '11:00:00' },
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
  };

  it('a linha mostra Rede Minas como tipo e a fonte "até o próximo horário fixo"', () => {
    desenhar({ itens: [MISSA, REDE], plano: { ...PLANO, itens: [PLANO.itens[0]] } });
    expect(within(linha('Rede Minas da tarde')).getByText('· Rede Minas · corte')).toBeInTheDocument();
    expect(within(linha('Rede Minas da tarde')).getByText('Rede Minas até o próximo horário fixo')).toBeInTheDocument();
  });

  it('no modelo também, e sem pasta, arquivo, input nem reserva', () => {
    desenhar({ modo: 'modelo', dia: 'sábado', itens: [REDE], plano: undefined });
    const l = linha('Rede Minas da tarde');
    expect(l).toHaveTextContent('Rede Minas até o próximo horário fixo');
    expect(l).not.toHaveTextContent(/Input|Reserva|📁|🎞|hoje seria/);
  });

  it('armada: o congelado do item não pede o selo "congelado" nem o aviso de episódio', () => {
    desenhar({
      itens: [MISSA, REDE],
      plano: { ...PLANO, itens: [PLANO.itens[0]] },
      armada: true,
      previa: [previaDe('missa'), previaDe('rede1')],
    });
    expect(within(linha('Rede Minas da tarde')).queryByText('congelado')).toBeNull();
    expect(within(linha('Rede Minas da tarde')).queryByRole('button', { name: /Trocar para este/ })).toBeNull();
  });
});

describe('ListaDeItens — modo modelo', () => {
  it('o fixo com o horário dele e o em seguida com o segundo previsto, sem "≈"', () => {
    desenhar({ modo: 'modelo', dia: 'sábado', plano: PLANO_COM_SEGUNDOS });
    expect(within(linha('Missa')).getByText('FIXO')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('10:00:00')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('EM SEGUIDA')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('10:30:23')).toBeInTheDocument();
    expect(screen.getByText('10:50:23–11:00:00')).toBeInTheDocument();
    expect(screen.queryByText(/≈/)).toBeNull();
  });

  it('o fixo com segundos', () => {
    desenhar({ modo: 'modelo', dia: 'sábado', itens: [{ ...MISSA, inicio: { tipo: 'fixo', horario: '10:00:15' } }] });
    expect(within(linha('Missa')).getByText('10:00:15')).toBeInTheDocument();
  });

  it('sem plano: "…" no em seguida, sem "≈"; o fixo continua com o horário', () => {
    desenhar({ modo: 'modelo', dia: 'sábado', plano: undefined });
    expect(within(linha('Novela')).getByText('…')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('10:00:00')).toBeInTheDocument();
    expect(screen.queryByText(/≈/)).toBeNull();
  });
});

describe('ListaDeItens — ações', () => {
  it('subir, descer e editar dizem o índice; o primeiro não sobe e o último não desce', async () => {
    const { user, onSubir, onDescer, onEditar } = desenhar({ modo: 'modelo', dia: 'sábado' });
    expect(within(linha('Missa')).getByRole('button', { name: 'Subir' })).toBeDisabled();
    expect(within(linha('Culto')).getByRole('button', { name: 'Descer' })).toBeDisabled();
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Subir' }));
    await user.click(within(linha('Novela')).getByRole('button', { name: 'Descer' }));
    await user.click(within(linha('Culto')).getByRole('button', { name: 'Editar' }));
    expect(onSubir).toHaveBeenCalledWith(1);
    expect(onDescer).toHaveBeenCalledWith(1);
    expect(onEditar).toHaveBeenCalledWith(2);
  });

  it('ocupado (salvando): nenhuma ação', () => {
    desenhar({ ocupado: true });
    for (const nome of ['Missa', 'Novela', 'Culto']) {
      for (const botao of within(linha(nome)).getAllByRole('button')) expect(botao).toBeDisabled();
    }
  });
});
