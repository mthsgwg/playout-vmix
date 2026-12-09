import { render, screen, within } from '@testing-library/react';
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
  it('horário previsto HH:MM–HH:MM, "vai entrar", a reserva da live e a contingência entre itens', () => {
    desenhar();
    expect(within(linha('Missa')).getByText('10:00–10:30')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('FIXO')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('10:30–10:50')).toBeInTheDocument();
    expect(within(linha('Novela')).getByText('EM SEGUIDA')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('vai entrar')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('ep2.mp4')).toBeInTheDocument();
    expect(within(linha('Missa')).getByText('· 30 min · 11/12 08:00')).toBeInTheDocument();
    expect(linha('Culto')).toHaveTextContent('Input SRT-1 · limite 12:00');
    expect(linha('Culto')).toHaveTextContent('Reserva: pasta Culto → r1.mp4 (11/12 09:00)');
    expect(screen.getByText('contingência · 10 min')).toBeInTheDocument();
    expect(screen.queryByText('congelado')).toBeNull();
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
    const { user, onTrocarEpisodio } = desenhar({ armada: true, previa: [previaDe('missa', { maisNovo }), previaDe('novela')] });
    expect(within(linha('Missa')).getByText('congelado')).toBeInTheDocument();
    expect(within(linha('Missa')).queryByText('vai entrar')).toBeNull();
    expect(linha('Missa')).toHaveTextContent('Chegou episódio mais novo: ep3.mp4 (12/12 07:00)');
    expect(within(linha('Novela')).queryByText(/Chegou episódio/)).toBeNull();
    await user.click(within(linha('Missa')).getByRole('button', { name: 'Trocar para este' }));
    expect(onTrocarEpisodio).toHaveBeenCalledWith(0);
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
