import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ConfiguracaoPublica } from '@/api/tipos';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, falhaDeRede, instalarApiFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaConfiguracoes } from './TelaConfiguracoes';

/**
 * `GET /api/configuracao` como `configuracaoPublica` o monta (`api/src/servico/saude.controller.ts`, `app.spec.ts`): os
 * tempos são os `TEMPOS_PADRAO` do motor (todos, em ms); Telegram e sinal de vida só dizem se estão configurados; a URL
 * já vem sem usuário e senha.
 */
const CONFIG: ConfiguracaoPublica = {
  vmix: {
    url: 'http://127.0.0.1:8088',
    inputs: { redeMinas: 'Rede Minas', contingencia: 'Contingência', telaSeguranca: 'Tela de segurança' },
    pastaSnapshots: 'C:\\playout\\snapshots',
    pastaGravacoes: 'D:\\Gravacoes',
    reabrir: {
      tarefa: 'PlayoutReabrirVmix',
      programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe',
      preset: 'D:\\vMix\\playout.vmix',
    },
  },
  ntvGc: { url: 'http://localhost:3100/api' },
  telegram: { configurado: true },
  sinalDeVida: { configurado: true },
  tempos: {
    avisoSemSinalMs: 120_000,
    reservaAposMs: 300_000,
    quedaParaContingenciaMs: 15_000,
    esperaVoltaMs: 60_000,
    liveEstavelMs: 10_000,
    preCarregarMs: 120_000,
    retomarMinimoRestanteMs: 30_000,
    retentarFonteFixaMs: 30_000,
    retentarGcMs: 5_000,
    retentarArquivoMs: 10_000,
    avisoInstavelIntervaloMs: 600_000,
    voltouEstavelMs: 60_000,
    fimDoVideoMudouMs: 500,
    trocaNoFimMs: 1_000,
    leituraDoVideoMs: 2_000,
    antecipacaoSaidaMs: 300,
    videoMaximoContingenciaMs: 600_000,
  },
  servico: { porta: 3200, banco: 'dados\\playout.sqlite' },
  midia: {
    ffprobe: 'C:\\ffmpeg\\bin\\ffprobe.exe',
    ffmpeg: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
    pastas: ['D:\\Programas', 'E:\\Reservas'],
  },
  conferencia: { semanal: { diaSemana: 5, horario: '18:00' }, espacoMinimoGb: 50 },
};

function abrir(config: ConfiguracaoPublica = CONFIG) {
  const falsa = instalarApiFalsa({ 'GET /configuracao': () => config });
  renderizar(<TelaConfiguracoes />, { rota: '/configuracoes' });
  return falsa;
}

/** O cartão de cada assunto (a seção tem o nome do título). */
const cartao = (nome: string) => screen.findByRole('region', { name: nome });
/** O valor da linha do cartão: o texto do campo e o que vem escrito do lado. */
const valorDe = (cartaoAberto: HTMLElement, campo: string): HTMLElement => {
  const dt = within(cartaoAberto).getByText(campo, { selector: 'dt' });
  return dt.nextElementSibling as HTMLElement;
};

describe('Tela Configurações', () => {
  it('só leitura: para mudar, edita o playout.config.json e reinicia o serviço', async () => {
    abrir();
    await cartao('vMix');
    expect(screen.getByRole('heading', { level: 2, name: 'Configurações' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      'Só leitura. Para mudar, edite o playout.config.json e reinicie o serviço (veja o SERVICO.md).',
    );
  });

  it('vMix: o endereço, os três inputs fixos como a configuração os escreve e as pastas', async () => {
    abrir();
    const vmix = await cartao('vMix');
    expect(valorDe(vmix, 'Endereço')).toHaveTextContent('http://127.0.0.1:8088');
    expect(valorDe(vmix, 'Input da Rede Minas')).toHaveTextContent('Rede Minas');
    expect(valorDe(vmix, 'Input da contingência')).toHaveTextContent('Contingência');
    expect(valorDe(vmix, 'Input da tela de segurança')).toHaveTextContent('Tela de segurança');
    expect(valorDe(vmix, 'Pasta dos snapshots')).toHaveTextContent('C:\\playout\\snapshots');
    expect(valorDe(vmix, 'Pasta das gravações')).toHaveTextContent('D:\\Gravacoes');
  });

  it('vMix sem pasta de gravações: "não configurada"', async () => {
    abrir({ ...CONFIG, vmix: { ...CONFIG.vmix, pastaGravacoes: null } });
    const vmix = await cartao('vMix');
    expect(valorDe(vmix, 'Pasta das gravações')).toHaveTextContent('não configurada');
  });

  it('vMix com reabrir: "pela tarefa PlayoutReabrirVmix", o programa e o preset', async () => {
    abrir();
    const vmix = await cartao('vMix');
    const reabrir = valorDe(vmix, 'Reabrir o vMix');
    expect(reabrir).toHaveTextContent('pela tarefa PlayoutReabrirVmix');
    expect(reabrir).toHaveTextContent('C:\\Program Files (x86)\\vMix\\vMix64.exe');
    expect(reabrir).toHaveTextContent('D:\\vMix\\playout.vmix');
    expect(reabrir).not.toHaveTextContent('desligado');
  });

  it('vMix sem reabrir: "desligado: o playout não reabre o vMix"', async () => {
    abrir({ ...CONFIG, vmix: { ...CONFIG.vmix, reabrir: null } });
    const vmix = await cartao('vMix');
    const reabrir = valorDe(vmix, 'Reabrir o vMix');
    expect(reabrir).toHaveTextContent('desligado: o playout não reabre o vMix');
    expect(reabrir).not.toHaveTextContent('pela tarefa');
  });

  it('NTV-GC: o endereço', async () => {
    abrir();
    expect(valorDe(await cartao('NTV-GC'), 'Endereço')).toHaveTextContent('http://localhost:3100/api');
  });

  it('avisos: Telegram e sinal de vida dizem "configurado", sem o token nem o endereço', async () => {
    abrir();
    const avisos = await cartao('Avisos');
    expect(within(valorDe(avisos, 'Telegram')).getByText('configurado')).toBeInTheDocument();
    expect(valorDe(avisos, 'Telegram')).toHaveTextContent('o token não é mostrado');
    expect(within(valorDe(avisos, 'Sinal de vida externo')).getByText('configurado')).toBeInTheDocument();
    expect(valorDe(avisos, 'Sinal de vida externo')).toHaveTextContent('o endereço não é mostrado');
  });

  it('avisos sem Telegram nem sinal de vida: "não configurado", e os avisos vão só para o log', async () => {
    abrir({ ...CONFIG, telegram: { configurado: false }, sinalDeVida: { configurado: false } });
    const avisos = await cartao('Avisos');
    expect(within(valorDe(avisos, 'Telegram')).getByText('não configurado')).toBeInTheDocument();
    expect(valorDe(avisos, 'Telegram')).toHaveTextContent('os avisos ficam só no log do serviço');
    expect(within(valorDe(avisos, 'Sinal de vida externo')).getByText('não configurado')).toBeInTheDocument();
    expect(within(avisos).queryByText('configurado')).toBeNull();
  });

  it('vídeos: as pastas liberadas, uma por linha, e o ffprobe e o ffmpeg', async () => {
    abrir();
    const videos = await cartao('Vídeos');
    const pastas = valorDe(videos, 'Pastas liberadas para escolher');
    expect(within(pastas).getAllByRole('listitem').map((p) => p.textContent)).toEqual(['D:\\Programas', 'E:\\Reservas']);
    expect(valorDe(videos, 'ffprobe')).toHaveTextContent('C:\\ffmpeg\\bin\\ffprobe.exe');
    expect(valorDe(videos, 'ffmpeg')).toHaveTextContent('C:\\ffmpeg\\bin\\ffmpeg.exe');
  });

  it('vídeos sem pastas liberadas: "nenhuma (só digitando o caminho)"', async () => {
    abrir({ ...CONFIG, midia: { ...CONFIG.midia, pastas: [] } });
    const videos = await cartao('Vídeos');
    expect(valorDe(videos, 'Pastas liberadas para escolher')).toHaveTextContent('nenhuma (só digitando o caminho)');
    expect(within(videos).queryByRole('listitem')).toBeNull();
  });

  it('conferência: o dia e a hora da semanal, e o espaço mínimo', async () => {
    abrir();
    const conferencia = await cartao('Conferência');
    expect(valorDe(conferencia, 'Conferência semanal')).toHaveTextContent('sexta-feira, 18:00');
    expect(valorDe(conferencia, 'Espaço mínimo para gravações')).toHaveTextContent('50 GB');
  });

  it('conferência: o nome de cada dia da semana', async () => {
    const nomes = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
    for (const [dia, nome] of nomes.entries()) {
      instalarApiFalsa({
        'GET /configuracao': () => ({ ...CONFIG, conferencia: { semanal: { diaSemana: dia, horario: '07:30' }, espacoMinimoGb: 5.5 } }),
      });
      const { unmount } = renderizar(<TelaConfiguracoes />);
      expect(valorDe(await cartao('Conferência'), 'Conferência semanal')).toHaveTextContent(`${nome}, 07:30`);
      unmount();
    }
  });

  it('tempos: os doze, cada um na unidade que o lê melhor', async () => {
    abrir();
    const tempos = await cartao('Tempos');
    const linhas = within(tempos)
      .getAllByText(/./, { selector: 'dt' })
      .map((dt) => [dt.textContent, (dt.nextElementSibling as HTMLElement).textContent]);
    expect(linhas).toEqual([
      ['Paciência no começo de uma live', '5 min'],
      ['Queda durante a live', '15 s'],
      ['Live dada como encerrada', '1 min sem sinal'],
      ['Aviso de live sem sinal', '2 min'],
      ['Sinal contínuo para a live contar como começada', '10 s'],
      ['Live estável para avisar que chegou ou voltou', '1 min'],
      ['Antecedência para carregar o vídeo', '2 min'],
      ['Mínimo restante para retomar um vídeo', '30 s'],
      ['Nova tentativa de fonte fixa (com a tela de segurança no ar)', '30 s'],
      ['Nova tentativa de tirar um GC do ar', '5 s'],
      ['Prazo de um arquivo que não entra no ar', '10 s'],
      ['Intervalo entre avisos de live instável', '10 min'],
    ]);
  });

  it('tempos que não são minutos nem segundos redondos não perdem nada ao serem escritos', async () => {
    abrir({
      ...CONFIG,
      tempos: { ...CONFIG.tempos, reservaAposMs: 90_000, quedaParaContingenciaMs: 1_500, retentarGcMs: 500, avisoSemSinalMs: 0 },
    });
    const tempos = await cartao('Tempos');
    expect(valorDe(tempos, 'Paciência no começo de uma live')).toHaveTextContent('90 s');
    expect(valorDe(tempos, 'Queda durante a live')).toHaveTextContent('1,5 s');
    expect(valorDe(tempos, 'Nova tentativa de tirar um GC do ar')).toHaveTextContent('500 ms');
    expect(valorDe(tempos, 'Aviso de live sem sinal')).toHaveTextContent('0 s');
  });

  it('serviço: a porta e o banco', async () => {
    abrir();
    const servico = await cartao('Serviço');
    expect(valorDe(servico, 'Porta')).toHaveTextContent('3200');
    expect(valorDe(servico, 'Banco')).toHaveTextContent('dados\\playout.sqlite');
  });

  it('os cartões, na ordem do protótipo', async () => {
    abrir();
    await cartao('vMix');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'vMix',
      'NTV-GC',
      'Avisos',
      'Vídeos',
      'Conferência',
      'Tempos',
      'Serviço',
    ]);
  });

  it('enquanto lê: "Lendo a configuração…"', async () => {
    abrir();
    expect(screen.getByText('Lendo a configuração…')).toBeInTheDocument();
    await cartao('vMix');
    expect(screen.queryByText('Lendo a configuração…')).toBeNull();
  });

  it('não deu para ler: o motivo que a API deu, sem cartões', async () => {
    instalarApiFalsa({
      'GET /configuracao': () => {
        throw falhaDaApi(500, ['erro interno do serviço']);
      },
    });
    renderizar(<TelaConfiguracoes />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não deu para ler a configuração: erro interno do serviço');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('serviço fora: "o serviço do playout não respondeu"', async () => {
    instalarApiFalsa({
      'GET /configuracao': () => {
        throw falhaDeRede();
      },
    });
    renderizar(<TelaConfiguracoes />);
    expect(await screen.findByRole('alert')).toHaveTextContent('o serviço do playout não respondeu');
  });

  it('a rota /configuracoes abre esta tela, com a aba Configurações marcada', async () => {
    instalarApiFalsa({ 'GET /configuracao': () => CONFIG });
    renderizar(<RotasDoApp />, { rota: '/configuracoes' });
    expect(await cartao('vMix')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Configurações' })).toHaveAttribute('aria-current', 'page');
  });
});
