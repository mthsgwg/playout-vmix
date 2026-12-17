import { fireEvent, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { Toaster } from 'sonner';
import { describe, expect, it } from 'vitest';
import type {
  EstadoDosServicos,
  GcPadrao,
  ItemModelo,
  ModeloDoDia,
  ResumoDaGrade,
  SituacaoDoVmix,
  SituacaoNoAr,
} from '@/api/tipos';
import { instante } from '@/lib/tempo';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, falhaDeRede, instalarApiFalsa, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaNoAr } from './TelaNoAr';

const HOJE = '2026-12-12'; // sábado
const t = (horario: string, data = HOJE): number => instante(data, horario);

const SERVICOS: EstadoDosServicos = {
  vmix: { ok: true, motivo: null },
  ntvGc: { ok: true, motivo: null },
  avisos: { ok: true, texto: 'ok', motivo: null },
};
const GCS: GcPadrao[] = [{ id: 'gc1', nome: 'Programa C', ativo: true }];

const PULADO = '"Extra" não cabe antes do próximo fixo e vai ser pulado';

const LISTA: SituacaoNoAr['lista'] = [
  { tipo: 'item', itemId: 'abertura', nome: 'Abertura', inicio: t('09:30'), fim: t('10:00'), desfecho: 'ok', conflito: null },
  { tipo: 'item', itemId: 'missa', nome: 'Missa', inicio: t('10:00'), fim: t('10:30'), desfecho: 'ok', conflito: null },
  { tipo: 'contingencia', itemId: null, nome: null, inicio: t('10:30'), fim: t('10:40'), desfecho: null, conflito: null },
  { tipo: 'item', itemId: 'programa', nome: 'Programa', inicio: t('10:40'), fim: t('11:40'), desfecho: 'ok', conflito: null },
  { tipo: 'item', itemId: 'extra', nome: 'Extra', inicio: t('11:40'), fim: t('11:40'), desfecho: 'pulado', conflito: PULADO },
  { tipo: 'item', itemId: 'fim', nome: 'Encerramento', inicio: t('11:40'), fim: t('12:00'), desfecho: 'ok', conflito: null },
];

/** A grade em andamento, com motor: 10:10, Missa no ar (10:00–10:30), gravando, um GC no ar até 10:10:30. */
function noAr(extra: Partial<SituacaoNoAr> = {}): SituacaoNoAr {
  return {
    agora: t('10:10'),
    fase: 'noAr',
    data: HOJE,
    inicioDaGrade: t('09:30'),
    fimDaGrade: t('12:00'),
    manual: false,
    manualDesde: null,
    noAr: 'Missa no ar',
    atual: { itemId: 'missa', nome: 'Missa', fonte: 'gravado', inicio: t('10:00'), fim: t('10:30') },
    proximo: { itemId: 'programa', nome: 'Programa', inicio: t('10:40') },
    lista: LISTA,
    sinais: [],
    gravando: true,
    gcsNoAr: [{ gcPadraoId: 'gc1', ate: t('10:10:30') }],
    vmix: null,
    ...extra,
  };
}

/** A grade armada de hoje sem motor (antes, preparo ou encerrada): nada está no ar por ela. */
function semMotor(extra: Partial<SituacaoNoAr>): SituacaoNoAr {
  return noAr({
    manual: false,
    manualDesde: null,
    noAr: null,
    atual: null,
    proximo: null,
    sinais: [],
    gravando: null,
    gcsNoAr: [],
    ...extra,
  });
}

/** A tela com as `rotas` falsas; `avisos` é o `Toaster` (um com outra duração, para ver o aviso que não some). */
function abrir(rotas: Record<string, RotaFalsa>, avisos: ReactElement = <Toaster />) {
  const falsa = instalarApiFalsa({ 'GET /servicos': () => SERVICOS, 'GET /gcs': () => GCS, ...rotas });
  const user = userEvent.setup();
  renderizar(
    <>
      <TelaNoAr />
      {avisos}
    </>,
    { rota: '/no-ar' },
  );
  return { falsa, user };
}

const cartaoNoAr = () => screen.findByRole('region', { name: 'No ar' });

/** A linha da "Grade de hoje" que tem o texto. */
const linhaCom = (lista: HTMLElement, texto: string): HTMLElement => within(lista).getByText(texto).closest('li')!;

describe('Tela No ar — grade em andamento', () => {
  it('no ar: item, restante, REC e GC', async () => {
    abrir({ 'GET /no-ar': () => noAr() });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Missa')).toBeInTheDocument();
    expect(within(cartao).getByText('20:00')).toBeInTheDocument();
    expect(within(cartao).getByText('● REC')).toBeInTheDocument();
    expect(await within(cartao).findByText(/GC "Programa C" até 10:10:30/)).toBeInTheDocument();
    expect(within(cartao).getByText('Missa no ar · 10:00 → 10:30')).toBeInTheDocument();
    expect(within(cartao).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
    // O relógio e a data são os do serviço, não os do navegador.
    expect(screen.getByText('10:10:00')).toBeInTheDocument();
    expect(screen.getByText('Sábado, 12/12/2026')).toBeInTheDocument();
  });

  it('GC sem "até" (saindo ou preso): só "no ar", nunca erro; GC que o NTV-GC não tem aparece pelo id', async () => {
    abrir({
      'GET /no-ar': () =>
        noAr({ gcsNoAr: [{ gcPadraoId: 'gc1', ate: null }, { gcPadraoId: 'gc-sumido', ate: t('10:11') }] }),
    });
    expect(await screen.findByText('GC "Programa C" no ar')).toBeInTheDocument();
    expect(screen.getByText('GC "gc-sumido" até 10:11:00')).toBeInTheDocument();
    expect(screen.queryByText(/preso|erro/i)).toBeNull();
  });

  it('REC só quando o vMix está gravando', async () => {
    for (const gravando of [false, null]) {
      instalarApiFalsa({ 'GET /servicos': () => SERVICOS, 'GET /gcs': () => GCS, 'GET /no-ar': () => noAr({ gravando }) });
      const { unmount } = renderizar(<TelaNoAr />);
      await cartaoNoAr();
      expect(screen.queryByText('● REC')).toBeNull();
      unmount();
    }
  });

  it('próximo com o quanto falta; sinais das lives', async () => {
    abrir({
      'GET /no-ar': () =>
        noAr({
          sinais: [
            { input: 'SRT1', presente: true },
            { input: 'SRT2', presente: false },
            { input: 'SRT3', presente: null },
          ],
        }),
    });
    expect(await screen.findByText('10:40 · em 30:00')).toBeInTheDocument();
    expect(screen.getByText('SRT1 com sinal')).toBeInTheDocument();
    expect(screen.getByText('SRT2 sem sinal')).toBeInTheDocument();
    expect(screen.getByText('SRT3 sinal desconhecido')).toBeInTheDocument();
  });

  it('sem próximo: Rede Minas depois do último item; sem lives: nenhuma', async () => {
    abrir({ 'GET /no-ar': () => noAr({ proximo: null, sinais: [] }) });
    expect(await screen.findByText('Rede Minas depois do último item')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma live hoje.')).toBeInTheDocument();
  });

  it('a contingência da live sem sinal e a reserva dizem o que está no ar', async () => {
    abrir({
      'GET /no-ar': () =>
        noAr({
          noAr: 'contingência no ar até 10h15 (reserva de Culto)',
          atual: { itemId: 'culto', nome: 'Culto', fonte: 'contingencia', inicio: t('10:00'), fim: t('10:15') },
          gcsNoAr: [],
        }),
    });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Contingência (Culto sem sinal)')).toBeInTheDocument();
    expect(within(cartao).getByText('contingência no ar até 10h15 (reserva de Culto) · 10:00 → 10:15')).toBeInTheDocument();
    expect(within(cartao).getByText('05:00')).toBeInTheDocument();
  });

  it('estado dos serviços: verde ou vermelho com o motivo', async () => {
    abrir({
      'GET /no-ar': () => noAr(),
      'GET /servicos': () => ({
        vmix: { ok: true, motivo: null },
        ntvGc: { ok: false, motivo: 'não respondeu (tempo esgotado)' },
        avisos: { ok: true, texto: 'ok', motivo: null },
      }),
    });
    const vmix = await screen.findByText('vMix ok');
    expect(vmix).not.toHaveAttribute('title');
    expect(vmix.querySelector('.bg-green-500')).not.toBeNull();
    const ntvGc = screen.getByText('NTV-GC sem resposta');
    expect(ntvGc).toHaveAttribute('title', 'não respondeu (tempo esgotado)');
    expect(ntvGc.querySelector('.bg-red-500')).not.toBeNull();
  });

  it('o ponto Avisos aparece sempre: verde "ok", sem motivo, e é o terceiro e último dos serviços', async () => {
    abrir({ 'GET /no-ar': () => noAr() });
    const avisos = await screen.findByText('Avisos ok');
    expect(avisos).not.toHaveAttribute('title');
    expect(avisos.querySelector('.bg-green-500')).not.toBeNull();
    expect([...avisos.parentElement!.children].map((servico) => servico.textContent?.trim())).toEqual([
      'vMix ok',
      'NTV-GC ok',
      'Avisos ok',
    ]);
  });

  it('o ponto Avisos vermelho mostra o texto e, ao passar o mouse, o motivo', async () => {
    const motivo = 'a central recusou a AVISOS_CHAVE: rode deploy\\avisos.bat com a chave certa';
    abrir({
      'GET /no-ar': () => noAr(),
      'GET /servicos': () => ({ ...SERVICOS, avisos: { ok: false, texto: 'chave recusada', motivo } }),
    });
    const avisos = await screen.findByText(/Avisos chave recusada/);
    expect(avisos).toHaveAttribute('title', motivo);
    expect(avisos.querySelector('.bg-red-500')).not.toBeNull();
  });

  it('o ponto Avisos com a central sem resposta diz desde quando', async () => {
    abrir({
      'GET /no-ar': () => noAr(),
      'GET /servicos': () => ({
        ...SERVICOS,
        avisos: {
          ok: false,
          texto: 'sem resposta desde 10h47',
          motivo: 'sem internet, proxy errado ou a central fora; os relatos esperam (até 100)',
        },
      }),
    });
    const avisos = await screen.findByText('Avisos sem resposta desde 10h47');
    expect(avisos).toHaveAttribute('title', 'sem internet, proxy errado ou a central fora; os relatos esperam (até 100)');
    expect(avisos.querySelector('.bg-red-500')).not.toBeNull();
  });

  it('avisos desligada ou aguardando: ponto cinza, o texto e o motivo', async () => {
    const casos = [
      { texto: 'desligada', motivo: 'sem AVISOS_URL ou AVISOS_CHAVE no serviço: rode deploy\\avisos.bat' },
      { texto: 'aguardando', motivo: 'nenhum pedido à central ainda' },
    ];
    for (const { texto, motivo } of casos) {
      instalarApiFalsa({
        'GET /servicos': () => ({ ...SERVICOS, avisos: { ok: null, texto, motivo } }),
        'GET /gcs': () => GCS,
        'GET /no-ar': () => noAr(),
      });
      const { unmount } = renderizar(<TelaNoAr />);
      const avisos = await screen.findByText(`Avisos ${texto}`);
      expect(avisos).toHaveAttribute('title', motivo);
      expect(avisos.querySelector('.bg-gray-400')).not.toBeNull();
      expect(avisos.querySelector('.bg-green-500')).toBeNull();
      expect(avisos.querySelector('.bg-red-500')).toBeNull();
      unmount();
    }
  });

  it('grade de hoje: a linha no ar destacada, as que acabaram esmaecidas, pulado, conflito e contingência com a duração', async () => {
    abrir({ 'GET /no-ar': () => noAr() });
    const lista = await screen.findByRole('list', { name: 'Grade de hoje' });
    expect(screen.getByText('Grade de hoje (sábado)')).toBeInTheDocument();

    const missa = linhaCom(lista, 'Missa');
    expect(missa).toHaveClass('font-semibold');
    expect(within(missa).getByText('no ar')).toBeInTheDocument();
    expect(within(missa).getByText('10:00–10:30')).toBeInTheDocument();

    expect(linhaCom(lista, 'Abertura')).toHaveClass('text-muted-foreground');
    expect(linhaCom(lista, 'Programa')).not.toHaveClass('text-muted-foreground');
    expect(within(linhaCom(lista, 'Programa')).queryByText('no ar')).toBeNull();

    const contingencia = linhaCom(lista, 'contingência · 10 min');
    expect(within(contingencia).getByText('10:30–10:40')).toBeInTheDocument();

    const extra = linhaCom(lista, 'Extra');
    expect(within(extra).getByText('✕ será pulado')).toBeInTheDocument();
    expect(within(extra).getByText(`⚠ ${PULADO}`)).toHaveClass('bg-amber-100');
  });

  it('assumir manual pede confirmação e chama a API com JSON; a resposta troca a tela na hora', async () => {
    let leituras = 0;
    const { falsa, user } = abrir({
      // Depois da primeira leitura o GET fica sem resposta: só a resposta do POST pode mudar a tela.
      'GET /no-ar': () => (leituras++ === 0 ? noAr() : new Promise(() => {})),
      'POST /no-ar/assumir-manual': () => noAr({ agora: t('10:10:05'), manual: true, manualDesde: t('10:10:05') }),
    });
    await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
    const dialogo = screen.getByRole('dialog', { name: 'Assumir manual?' });
    await user.click(within(dialogo).getByRole('button', { name: 'Assumir manual' }));

    expect(await screen.findByText('Automação parada — operação manual desde 10:10:05')).toBeInTheDocument();
    expect(await screen.findByText('Operação manual: a automação parou')).toBeInTheDocument();
    const chamada = falsa.chamadas.find((c) => c.metodo === 'POST' && c.url === '/no-ar/assumir-manual');
    expect(chamada?.headers['Content-Type']).toContain('application/json');
    expect(chamada?.corpo).toEqual({});
  });

  it('uma leitura que saiu antes do comando e chega depois não desfaz o manual', async () => {
    const pendentes: Array<(s: SituacaoNoAr) => void> = [];
    let leituras = 0;
    const { user } = abrir({
      'GET /no-ar': () => (leituras++ === 0 ? noAr() : new Promise((responder) => pendentes.push(responder))),
      'POST /no-ar/assumir-manual': () => noAr({ agora: t('10:10:05'), manual: true, manualDesde: t('10:10:05') }),
    });
    const botao = await screen.findByRole('button', { name: 'Assumir manual' });
    // A segunda leitura já saiu (de antes do comando) e ainda não voltou.
    await waitFor(() => expect(pendentes).toHaveLength(1));
    await user.click(botao);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assumir manual' }));
    await screen.findByText('Automação parada — operação manual desde 10:10:05');

    pendentes[0](noAr()); // ela chega agora, com o automático de antes
    await new Promise((esperar) => setTimeout(esperar, 100));
    expect(screen.getByText('Automação parada — operação manual desde 10:10:05')).toBeInTheDocument();
  });

  it('cancelar a confirmação não chama a API', async () => {
    const { falsa, user } = abrir({ 'GET /no-ar': () => noAr() });
    await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(falsa.chamadas.some((c) => c.metodo === 'POST')).toBe(false);
  });

  it('assumir recusado: a mensagem da API num toast, e a tela segue no automático', async () => {
    const { user } = abrir({
      'GET /no-ar': () => noAr(),
      'POST /no-ar/assumir-manual': () => {
        throw falhaDaApi(409, ['nenhuma grade no ar']);
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assumir manual' }));
    expect(await screen.findByText('nenhuma grade no ar')).toBeInTheDocument();
    expect(screen.queryByText(/Automação parada/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Assumir manual' })).toBeEnabled();
  });

  describe('o comando que valeu mas não foi gravado (500), ou sem resposta: o aviso fica até o operador fechar', () => {
    const MANUAL_SEM_GRAVAR = 'o manual vale agora, mas não foi gravado: se o serviço reiniciar, ele volta ao automático';
    const RETOMADA_SEM_GRAVAR =
      'a automação foi retomada agora, mas isso não foi gravado: se o serviço reiniciar, ele volta ao manual';
    // Aqui os avisos comuns somem em 200 ms: o que não pode sumir tem que ficar bem depois disso.
    const AVISO_CURTO = <Toaster duration={200} />;
    const esperar = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

    it.each([
      ['assumir manual, 500', 'Assumir manual', false, 'POST /no-ar/assumir-manual', falhaDaApi(500, [MANUAL_SEM_GRAVAR]), MANUAL_SEM_GRAVAR],
      ['retomar, 500', 'Retomar', true, 'POST /no-ar/retomar', falhaDaApi(500, [RETOMADA_SEM_GRAVAR]), RETOMADA_SEM_GRAVAR],
      ['assumir manual, sem resposta', 'Assumir manual', false, 'POST /no-ar/assumir-manual', falhaDeRede(), 'o serviço do playout não respondeu'],
    ])('%s', async (_nome, botao, manual, rota, falha, texto) => {
      const { user } = abrir(
        {
          'GET /no-ar': () => noAr(manual ? { manual: true, manualDesde: t('10:05') } : {}),
          [rota]: () => {
            throw falha;
          },
        },
        AVISO_CURTO,
      );
      await user.click((await screen.findAllByRole('button', { name: botao }))[0]);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: botao }));

      const aviso = (await screen.findByText(texto)).closest<HTMLElement>('[data-sonner-toast]')!;
      await esperar(800);
      expect(screen.getByText(texto)).toBeInTheDocument();
      // Só o clique: o `pointerdown` do sonner pede `setPointerCapture`, que o jsdom não tem.
      fireEvent.click(within(aviso).getByRole('button', { name: 'Close toast' }));
      await waitFor(() => expect(screen.queryByText(texto)).toBeNull());
    });

    it('a recusa (409) é um aviso comum: some sozinho', async () => {
      const { user } = abrir(
        {
          'GET /no-ar': () => noAr(),
          'POST /no-ar/assumir-manual': () => {
            throw falhaDaApi(409, ['nenhuma grade no ar']);
          },
        },
        AVISO_CURTO,
      );
      await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assumir manual' }));
      const aviso = (await screen.findByText('nenhuma grade no ar')).closest<HTMLElement>('[data-sonner-toast]')!;
      expect(within(aviso).queryByRole('button', { name: 'Close toast' })).toBeNull();
      await waitFor(() => expect(screen.queryByText('nenhuma grade no ar')).toBeNull(), { timeout: 2000 });
    });
  });

  describe('a pergunta fecha se o estado muda com ela aberta (outra pessoa, a grade que acaba), sem mandar nada', () => {
    it('"Assumir manual?" aberta e o serviço passa ao manual', async () => {
      let manual = false;
      const { falsa, user } = abrir({
        'GET /no-ar': () => noAr(manual ? { manual: true, manualDesde: t('10:10') } : {}),
        'POST /no-ar/assumir-manual': () => noAr({ manual: true, manualDesde: t('10:10') }),
      });
      await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));
      expect(screen.getByRole('dialog', { name: 'Assumir manual?' })).toBeInTheDocument();

      manual = true;
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
      expect(screen.getByText('Automação parada — operação manual desde 10:10:00')).toBeInTheDocument();
      expect(falsa.chamadas.some((c) => c.metodo === 'POST')).toBe(false);
    });

    it('"Assumir manual?" aberta e a grade acaba: a pergunta não volta quando o estado volta', async () => {
      let estado = noAr();
      const { falsa, user } = abrir({ 'GET /no-ar': () => estado });
      await user.click(await screen.findByRole('button', { name: 'Assumir manual' }));

      estado = semMotor({ fase: 'encerrada', agora: t('12:01') });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
      estado = noAr();
      await screen.findByRole('button', { name: 'Assumir manual' }, { timeout: 3000 });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(falsa.chamadas.some((c) => c.metodo === 'POST')).toBe(false);
    });

    it('"Retomar a automação?" aberta e o serviço volta ao automático', async () => {
      let manual = true;
      const { falsa, user } = abrir({
        'GET /no-ar': () => noAr(manual ? { manual: true, manualDesde: t('10:05') } : {}),
        'POST /no-ar/retomar': () => noAr(),
      });
      await user.click((await screen.findAllByRole('button', { name: 'Retomar' }))[0]);
      expect(screen.getByRole('dialog', { name: 'Retomar a automação?' })).toBeInTheDocument();

      manual = false;
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
      expect(screen.getByRole('button', { name: 'Assumir manual' })).toBeInTheDocument();
      expect(falsa.chamadas.some((c) => c.metodo === 'POST')).toBe(false);
    });
  });

  it('manual: faixa com o desde, cartão esmaecido com "Pelo relógio, agora seria:" e Retomar', async () => {
    abrir({ 'GET /no-ar': () => noAr({ manual: true, manualDesde: t('10:05') }) });
    expect(await screen.findByText('Automação parada — operação manual desde 10:05:00')).toBeInTheDocument();
    const cartao = await cartaoNoAr();
    expect(cartao).toHaveClass('opacity-60');
    expect(within(cartao).getByText('Pelo relógio, agora seria:')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retomar' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Assumir manual' })).toBeNull();
  });

  it('manual sem saber desde quando (o serviço reiniciou): a faixa sem a hora', async () => {
    abrir({ 'GET /no-ar': () => noAr({ manual: true, manualDesde: null }) });
    expect(await screen.findByText('Automação parada — operação manual')).toBeInTheDocument();
  });

  it('retomar pede confirmação, chama a API com JSON e volta ao automático', async () => {
    let manual = true;
    const { falsa, user } = abrir({
      'GET /no-ar': () => noAr(manual ? { manual: true, manualDesde: t('10:05') } : {}),
      'POST /no-ar/retomar': () => {
        manual = false;
        return noAr();
      },
    });
    await screen.findByText(/Automação parada/);
    await user.click(screen.getAllByRole('button', { name: 'Retomar' })[0]);
    const dialogo = screen.getByRole('dialog', { name: 'Retomar a automação?' });
    await user.click(within(dialogo).getByRole('button', { name: 'Retomar' }));

    await waitFor(() => expect(screen.queryByText(/Automação parada/)).toBeNull());
    expect(screen.getByRole('button', { name: 'Assumir manual' })).toBeInTheDocument();
    expect(await screen.findByText('Automação retomada')).toBeInTheDocument();
    const chamada = falsa.chamadas.find((c) => c.metodo === 'POST' && c.url === '/no-ar/retomar');
    expect(chamada?.headers['Content-Type']).toContain('application/json');
  });
});

describe('Tela No ar — fora da execução', () => {
  it('antes: Rede Minas e a hora de começar, a grade pelo plano, sem os botões', async () => {
    abrir({ 'GET /no-ar': () => semMotor({ fase: 'antes', agora: t('03:00') }) });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Rede Minas')).toBeInTheDocument();
    expect(within(cartao).getByText('a grade começa às 09:30')).toBeInTheDocument();
    expect(within(cartao).queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assumir manual' })).toBeNull();
    const lista = screen.getByRole('list', { name: 'Grade de hoje' });
    expect(within(lista).getByText('Missa')).toBeInTheDocument();
    expect(within(lista).queryByText('no ar')).toBeNull();
  });

  it('preparo sem motor: "preparando", sem os botões', async () => {
    abrir({ 'GET /no-ar': () => semMotor({ fase: 'preparo', agora: t('09:25') }) });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Rede Minas')).toBeInTheDocument();
    expect(within(cartao).getByText('preparando: primeiro item às 09:30')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assumir manual' })).toBeNull();
  });

  it('preparo com motor: Rede Minas até o primeiro item, quanto falta e Assumir manual', async () => {
    abrir({
      'GET /no-ar': () =>
        noAr({
          fase: 'preparo',
          agora: t('09:25'),
          noAr: 'Rede Minas no ar',
          atual: { itemId: null, nome: null, fonte: 'redeMinas', inicio: null, fim: t('09:30') },
          proximo: { itemId: 'abertura', nome: 'Abertura', inicio: t('09:30') },
          gravando: null,
          gcsNoAr: [],
        }),
    });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Rede Minas')).toBeInTheDocument();
    expect(within(cartao).getByText('05:00')).toBeInTheDocument();
    expect(within(cartao).getByText('Rede Minas no ar · até 09:30 · preparando: primeiro item às 09:30')).toBeInTheDocument();
    expect(within(cartao).queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Assumir manual' })).toBeInTheDocument();
  });

  it('encerrada: a hora do fim, a lista toda esmaecida e o link para o Registro', async () => {
    abrir({ 'GET /no-ar': () => semMotor({ fase: 'encerrada', agora: t('12:30') }) });
    const cartao = await cartaoNoAr();
    expect(within(cartao).getByText('Rede Minas')).toBeInTheDocument();
    expect(within(cartao).getByText('grade encerrada às 12:00')).toBeInTheDocument();
    const lista = screen.getByRole('list', { name: 'Grade de hoje' });
    expect(lista).toHaveClass('opacity-60');
    // O item pulado de uma grade que já acabou não "será" pulado.
    expect(within(linhaCom(lista, 'Extra')).getByText('✕ pulado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'o que foi ao ar de fato está no Registro' })).toHaveAttribute(
      'href',
      '/registro?data=2026-12-12',
    );
    expect(screen.queryByRole('button', { name: 'Assumir manual' })).toBeNull();
  });
});

describe('Tela No ar — faixa do vMix', () => {
  const TEXTOS: Array<[SituacaoDoVmix, number, string]> = [
    ['semResposta', 1, 'vMix sem resposta desde 10:47'],
    ['esperandoLogin', 0, 'Esperando o usuário do vMix entrar (desde 10:47)'],
    ['abrindo', 0, 'O vMix está abrindo'],
    ['reabrindo', 2, 'Reabrindo o vMix (tentativa 2)'],
    ['naoReabriu', 3, 'O vMix não reabriu: tentando a cada 2 min (3 tentativas)'],
  ];

  it.each(TEXTOS)('%s: faixa vermelha, acima do cartão do No ar, com o texto exato', async (situacao, tentativas, texto) => {
    abrir({ 'GET /no-ar': () => noAr({ vmix: { situacao, desde: t('10:47'), tentativas } }) });
    const faixa = await screen.findByRole('alert');
    expect(faixa.textContent).toBe(texto);
    expect(faixa).toHaveClass('bg-destructive', 'text-destructive-foreground');
    const cartao = await cartaoNoAr();
    expect(faixa.compareDocumentPosition(cartao) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('o horário é o de Brasília, em HH:MM', async () => {
    abrir({ 'GET /no-ar': () => noAr({ vmix: { situacao: 'semResposta', desde: t('09:05:40'), tentativas: 0 } }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('vMix sem resposta desde 09:05');
  });

  it.each([
    ['null (sem vigia, fora da grade ou em manual)', null],
    ['ok', { situacao: 'ok' as const, desde: 0, tentativas: 0 }],
    ['ok depois de uma falta que fechou', { situacao: 'ok' as const, desde: t('10:47'), tentativas: 2 }],
    // Um serviço de uma versão diferente da das telas (o Ctrl+F5 que ninguém apertou depois de atualizar).
    ['ausente (serviço sem o campo)', undefined],
    ['com uma situação que as telas não conhecem', { situacao: 'outra', desde: t('10:47'), tentativas: 0 }],
  ])('sem faixa com vmix %s', async (_nome, vmix) => {
    abrir({ 'GET /no-ar': () => noAr({ vmix: vmix as SituacaoNoAr['vmix'] }) });
    await cartaoNoAr();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/vMix sem resposta|Esperando o usuário|vMix está abrindo|Reabrindo|não reabriu/)).toBeNull();
  });
});

describe('Tela No ar — sem grade', () => {
  const QUARTA = '2026-12-09';
  const semGrade = (): SituacaoNoAr =>
    semMotor({ fase: 'semGrade', agora: t('10:00', QUARTA), data: null, inicioDaGrade: null, fimDaGrade: null, lista: [] });

  const item = (horario: string): ItemModelo => ({
    id: `i-${horario}`,
    nome: 'Item',
    tipo: 'gravado',
    inicio: { tipo: 'fixo', horario },
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Item' },
  });
  const MODELOS: ModeloDoDia[] = [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({
    diaSemana,
    itens: diaSemana === 6 ? [item('10:00:00')] : diaSemana === 0 ? [item('08:00:00')] : [],
    gravacoes: [],
    versao: diaSemana === 0 || diaSemana === 6 ? 1 : null,
  }));
  const GRADES: ResumoDaGrade[] = [
    // Quinta sem modelo, mas com grade: aparece.
    { data: '2026-12-10', armada: false, itens: 1, primeiro: '15:00:00' },
    { data: '2026-12-12', armada: true, itens: 3, primeiro: '10:00:00' },
    { data: '2026-12-13', armada: false, itens: 2, primeiro: '08:30:00' },
  ];

  it('sem grade: as próximas datas com link para o Fim de semana', async () => {
    const { falsa } = abrir({ 'GET /no-ar': semGrade, 'GET /modelos': () => MODELOS, 'GET /grades': () => GRADES });
    expect(await screen.findByText('Sem grade em andamento')).toBeInTheDocument();
    const lista = await screen.findByRole('list', { name: 'Próximas grades' });
    const linhas = within(lista).getAllByRole('listitem');
    expect(linhas.map((l) => l.textContent)).toEqual([
      'Quinta 10/1215:00gerada, não armadaAbrir',
      'Sábado 12/1210:00armadaAbrir',
      'Domingo 13/1208:30gerada, não armadaAbrir',
      'Sábado 19/1210:00não geradaAbrir',
      'Domingo 20/1208:00não geradaAbrir',
    ]);
    expect(within(lista).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/fim-de-semana?data=2026-12-10',
      '/fim-de-semana?data=2026-12-12',
      '/fim-de-semana?data=2026-12-13',
      '/fim-de-semana?data=2026-12-19',
      '/fim-de-semana?data=2026-12-20',
    ]);
    expect(screen.getByRole('link', { name: 'Abrir Sábado 12/12' })).toHaveAttribute('href', '/fim-de-semana?data=2026-12-12');
    expect(falsa.chamadas.find((c) => c.url === '/grades')?.params).toEqual({ de: QUARTA, ate: '2026-12-23' });
    expect(screen.queryByText(/não está armada/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'No ar' })).toBeNull();
    expect(screen.getByText('10:00:00')).toBeInTheDocument();
  });

  it('hoje com grade não armada: faixa âmbar com link para ela', async () => {
    abrir({
      'GET /no-ar': semGrade,
      'GET /modelos': () => MODELOS,
      'GET /grades': () => [{ data: QUARTA, armada: false, itens: 2, primeiro: '20:00:00' }, ...GRADES],
    });
    expect(await screen.findByText('A grade de hoje não está armada: o playout não mexe no vMix')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir a grade' })).toHaveAttribute('href', `/fim-de-semana?data=${QUARTA}`);
  });

  it('as próximas datas que não carregam dizem o erro', async () => {
    abrir({
      'GET /no-ar': semGrade,
      'GET /modelos': () => MODELOS,
      'GET /grades': () => {
        throw falhaDaApi(500, ['erro lendo o banco']);
      },
    });
    expect(await screen.findByText('Não deu para ler as próximas grades: erro lendo o banco')).toBeInTheDocument();
  });
});

describe('Tela No ar — serviço fora', () => {
  it('serviço que para de responder: faixa vermelha com a hora da última resposta; some quando ele volta', async () => {
    let fora = false;
    abrir({
      'GET /no-ar': () => {
        if (fora) throw falhaDeRede();
        return noAr();
      },
    });
    await cartaoNoAr();
    fora = true;
    const faixa = await screen.findByText(
      'O serviço do playout não responde desde 10:10:00 (o que aparece abaixo pode estar velho)',
      undefined,
      { timeout: 3000 },
    );
    expect((await cartaoNoAr()).closest('.opacity-50')).not.toBeNull();
    fora = false;
    await waitForElementToBeRemoved(faixa, { timeout: 3000 });
    expect((await cartaoNoAr()).closest('.opacity-50')).toBeNull();
  });

  it('a primeira leitura falha: diz o erro e tenta de novo', async () => {
    let fora = true;
    abrir({
      'GET /no-ar': () => {
        if (fora) throw falhaDeRede();
        return noAr();
      },
    });
    expect(await screen.findByText('Não deu para ler o que está no ar: o serviço do playout não respondeu')).toBeInTheDocument();
    fora = false;
    expect(await screen.findByRole('region', { name: 'No ar' }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('a rota /no-ar abre esta tela', async () => {
    instalarApiFalsa({ 'GET /servicos': () => SERVICOS, 'GET /gcs': () => GCS, 'GET /no-ar': () => noAr() });
    renderizar(<RotasDoApp />, { rota: '/no-ar' });
    expect(await cartaoNoAr()).toBeInTheDocument();
  });
});
