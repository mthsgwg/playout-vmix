import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPOS_PADRAO } from '../motor';
import { lerConfig } from './config';

const INPUTS = { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' };

/** Config mínima: só o que não tem padrão. */
function minima(): Record<string, any> {
  return { vmix: { inputs: { ...INPUTS } } };
}

function ler(alterar: (config: Record<string, any>) => void = () => undefined): ReturnType<typeof lerConfig> {
  const config = minima();
  alterar(config);
  return lerConfig(config);
}

describe('lerConfig', () => {
  it('só com os inputs fixos: URLs padrão, sem Telegram, sem sinal de vida, tempos padrão', () => {
    expect(lerConfig(minima())).toEqual({
      vmix: { url: 'http://127.0.0.1:8088', inputs: INPUTS, pastaSnapshots: 'snapshots', pastaGravacoes: null },
      ntvGc: { url: 'http://localhost:3100/api' },
      telegram: null,
      sinalDeVida: null,
      tempos: TEMPOS_PADRAO,
      servico: { porta: 3200, banco: 'dados/playout.sqlite' },
      midia: { ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: [] },
      conferencia: { semanal: { diaSemana: 5, horario: '18:00' }, espacoMinimoGb: 50 },
    });
  });

  it('campos novos têm padrão', () => {
    const config = lerConfig(minima());
    expect(config.servico).toEqual({ porta: 3200, banco: 'dados/playout.sqlite' });
    expect(config.midia).toEqual({ ffprobe: 'ffprobe', ffmpeg: 'ffmpeg', pastas: [] });
    expect(config.vmix.pastaGravacoes).toBeNull();
    expect(config.conferencia).toEqual({ semanal: { diaSemana: 5, horario: '18:00' }, espacoMinimoGb: 50 });
  });

  it('campos novos escritos valem; pastaGravacoes null vale "não configurada"', () => {
    const config = ler((c) => {
      c.vmix.pastaGravacoes = 'D:\\gravacoes';
      c.servico = { porta: 8080, banco: 'D:\\playout\\banco.sqlite' };
      c.midia = { ffprobe: 'C:\\ffmpeg\\ffprobe.exe', ffmpeg: 'C:\\ffmpeg\\ffmpeg.exe', pastas: ['D:\\Programas'] };
      c.conferencia = { semanal: { diaSemana: 0, horario: '09:30' }, espacoMinimoGb: 0 };
    });
    expect(config.vmix.pastaGravacoes).toBe('D:\\gravacoes');
    expect(config.servico).toEqual({ porta: 8080, banco: 'D:\\playout\\banco.sqlite' });
    expect(config.midia).toEqual({
      ffprobe: 'C:\\ffmpeg\\ffprobe.exe',
      ffmpeg: 'C:\\ffmpeg\\ffmpeg.exe',
      pastas: ['D:\\Programas'],
    });
    expect(config.conferencia).toEqual({ semanal: { diaSemana: 0, horario: '09:30' }, espacoMinimoGb: 0 });
    expect(ler((c) => (c.vmix.pastaGravacoes = null)).vmix.pastaGravacoes).toBeNull();
  });

  it('midia.pastas: padrão lista vazia', () => {
    expect(lerConfig(minima()).midia.pastas).toEqual([]);
  });

  it('midia.pastas: lista de caminhos', () => {
    const config = ler((c) => (c.midia = { pastas: ['D:\\Programas', 'E:\\Institucionais'] }));
    expect(config.midia.pastas).toEqual(['D:\\Programas', 'E:\\Institucionais']);
  });

  it('midia.pastas: recusa o que não é lista de textos, com o caminho', () => {
    expect(() => ler((c) => (c.midia = { pastas: 'D:\\Programas' }))).toThrow('midia.pastas: ');
    expect(() => ler((c) => (c.midia = { pastas: ['D:\\Programas', ''] }))).toThrow('midia.pastas[1]: ');
  });

  it('conferência com só parte dos campos: o resto fica com o padrão', () => {
    expect(ler((c) => (c.conferencia = { espacoMinimoGb: 10 })).conferencia).toEqual({
      semanal: { diaSemana: 5, horario: '18:00' },
      espacoMinimoGb: 10,
    });
    expect(ler((c) => (c.conferencia = { semanal: { horario: '07:05' } })).conferencia).toEqual({
      semanal: { diaSemana: 5, horario: '07:05' },
      espacoMinimoGb: 50,
    });
  });

  it('lê tudo que a configuração do brief traz', () => {
    const config = lerConfig({
      vmix: { url: 'http://10.0.0.5:8088', inputs: INPUTS, pastaSnapshots: 'C:\\playout\\snapshots' },
      ntvGc: { url: 'http://localhost:3200/api' },
      telegram: { token: '123:abc', chatId: '-100123' },
      sinalDeVida: { url: 'https://monitor.exemplo/ping' },
      tempos: {},
    });
    expect(config.vmix).toEqual({
      url: 'http://10.0.0.5:8088',
      inputs: INPUTS,
      pastaSnapshots: 'C:\\playout\\snapshots',
      pastaGravacoes: null,
    });
    expect(config.ntvGc).toEqual({ url: 'http://localhost:3200/api' });
    expect(config.telegram).toEqual({ token: '123:abc', chatId: '-100123' });
    expect(config.sinalDeVida).toEqual({ url: 'https://monitor.exemplo/ping' });
    expect(config.tempos).toEqual(TEMPOS_PADRAO);
  });

  it('telegram e sinalDeVida null ou ausentes valem "desligado"', () => {
    const config = ler((c) => {
      c.telegram = null;
      c.sinalDeVida = null;
    });
    expect(config.telegram).toBeNull();
    expect(config.sinalDeVida).toBeNull();
  });

  it('o chatId do Telegram pode ser número (é como o Telegram o mostra) e vira texto', () => {
    expect(ler((c) => (c.telegram = { token: 't', chatId: -100123 })).telegram).toEqual({ token: 't', chatId: '-100123' });
  });

  it('input fixo pode ser número, key ou título', () => {
    const config = ler((c) => {
      c.vmix.inputs = { redeMinas: 2, contingencia: 'a1b2-key', telaSeguranca: 'Tela  de segurança' };
    });
    expect(config.vmix.inputs).toEqual({ redeMinas: '2', contingencia: 'a1b2-key', telaSeguranca: 'Tela  de segurança' });
  });

  it('"tempos" sobrescreve só os campos dados, os outros ficam como TEMPOS_PADRAO', () => {
    const config = ler((c) => (c.tempos = { quedaParaContingenciaMs: 5000, reservaAposMs: 60_000 }));
    expect(config.tempos).toEqual({ ...TEMPOS_PADRAO, quedaParaContingenciaMs: 5000, reservaAposMs: 60_000 });
  });

  describe('erros dizem o caminho do campo', () => {
    it.each(['redeMinas', 'contingencia', 'telaSeguranca'])('falta vmix.inputs.%s', (papel) => {
      const alterar = (c: Record<string, any>): void => {
        delete c.vmix.inputs[papel];
      };
      expect(() => ler(alterar)).toThrow(Error);
      expect(() => ler(alterar)).toThrow(`vmix.inputs.${papel}`);
    });

    it('sem vmix, o primeiro campo que falta é o do input', () => {
      expect(() => lerConfig({})).toThrow('vmix.inputs.redeMinas');
      expect(() => lerConfig({ vmix: {} })).toThrow('vmix.inputs.redeMinas');
    });

    it.each([
      ['input vazio', 'vmix.inputs.contingencia', (c: any) => (c.vmix.inputs.contingencia = '  ')],
      ['input que não é texto nem número', 'vmix.inputs.telaSeguranca', (c: any) => (c.vmix.inputs.telaSeguranca = true)],
      ['URL do vMix fora do formato', 'vmix.url', (c: any) => (c.vmix.url = 'vmix.local')],
      ['URL do vMix que não é http', 'vmix.url', (c: any) => (c.vmix.url = 'ftp://vmix.local')],
      ['pasta de snapshots vazia', 'vmix.pastaSnapshots', (c: any) => (c.vmix.pastaSnapshots = '')],
      ['URL do NTV-GC ruim', 'ntvGc.url', (c: any) => (c.ntvGc = { url: 'localhost' })],
      ['telegram sem token', 'telegram.token', (c: any) => (c.telegram = { chatId: '1' })],
      ['telegram sem chatId', 'telegram.chatId', (c: any) => (c.telegram = { token: 't' })],
      ['telegram que não é objeto', 'telegram', (c: any) => (c.telegram = 'token')],
      ['sinal de vida sem url', 'sinalDeVida.url', (c: any) => (c.sinalDeVida = {})],
      ['sinal de vida com url ruim', 'sinalDeVida.url', (c: any) => (c.sinalDeVida = { url: 'monitor' })],
      ['tempo desconhecido', 'tempos.quedaParaContingencia', (c: any) => (c.tempos = { quedaParaContingencia: 1 })],
      ['tempo que não é número', 'tempos.avisoSemSinalMs', (c: any) => (c.tempos = { avisoSemSinalMs: '2 min' })],
      ['tempo negativo', 'tempos.avisoSemSinalMs', (c: any) => (c.tempos = { avisoSemSinalMs: -1 })],
      ['tempos que não é objeto', 'tempos', (c: any) => (c.tempos = [])],
      ['campo desconhecido na raiz', 'telgram', (c: any) => (c.telgram = null)],
      ['campo desconhecido em vmix', 'vmix.pastaSnapshot', (c: any) => (c.vmix.pastaSnapshot = 'x')],
      ['pasta de gravações vazia', 'vmix.pastaGravacoes', (c: any) => (c.vmix.pastaGravacoes = ' ')],
      ['pasta de gravações que não é texto', 'vmix.pastaGravacoes', (c: any) => (c.vmix.pastaGravacoes = 5)],
      ['servico que não é objeto', 'servico', (c: any) => (c.servico = 3200)],
      ['campo desconhecido em servico', 'servico.port', (c: any) => (c.servico = { port: 1 })],
      ['banco vazio', 'servico.banco', (c: any) => (c.servico = { banco: '' })],
      ['porta com texto', 'servico.porta', (c: any) => (c.servico = { porta: '3200' })],
      ['porta zero', 'servico.porta', (c: any) => (c.servico = { porta: 0 })],
      ['porta acima de 65535', 'servico.porta', (c: any) => (c.servico = { porta: 65536 })],
      ['porta fracionária', 'servico.porta', (c: any) => (c.servico = { porta: 3200.5 })],
      ['campo desconhecido em midia', 'midia.ffprob', (c: any) => (c.midia = { ffprob: 'x' })],
      ['ffprobe vazio', 'midia.ffprobe', (c: any) => (c.midia = { ffprobe: '' })],
      ['ffmpeg vazio', 'midia.ffmpeg', (c: any) => (c.midia = { ffmpeg: '' })],
      ['pastas que não é lista', 'midia.pastas', (c: any) => (c.midia = { pastas: 'D:\\Programas' })],
      ['pastas null', 'midia.pastas', (c: any) => (c.midia = { pastas: null })],
      ['pasta vazia na lista', 'midia.pastas[1]', (c: any) => (c.midia = { pastas: ['D:\\Programas', ''] })],
      ['pasta que não é texto na lista', 'midia.pastas[0]', (c: any) => (c.midia = { pastas: [5] })],
      ['campo desconhecido em conferencia', 'conferencia.mensal', (c: any) => (c.conferencia = { mensal: {} })],
      ['semanal que não é objeto', 'conferencia.semanal', (c: any) => (c.conferencia = { semanal: '18:00' })],
      ['campo desconhecido em semanal', 'conferencia.semanal.dia', (c: any) => (c.conferencia = { semanal: { dia: 5 } })],
      ['diaSemana negativo', 'conferencia.semanal.diaSemana', (c: any) => (c.conferencia = { semanal: { diaSemana: -1 } })],
      ['diaSemana fracionário', 'conferencia.semanal.diaSemana', (c: any) => (c.conferencia = { semanal: { diaSemana: 1.5 } })],
      ['diaSemana em texto', 'conferencia.semanal.diaSemana', (c: any) => (c.conferencia = { semanal: { diaSemana: 'sexta' } })],
      ['horário sem os dois pontos', 'conferencia.semanal.horario', (c: any) => (c.conferencia = { semanal: { horario: '18h' } })],
      ['horário com uma casa na hora', 'conferencia.semanal.horario', (c: any) => (c.conferencia = { semanal: { horario: '9:00' } })],
      ['horário 25:00', 'conferencia.semanal.horario', (c: any) => (c.conferencia = { semanal: { horario: '25:00' } })],
      ['horário com minuto 60', 'conferencia.semanal.horario', (c: any) => (c.conferencia = { semanal: { horario: '18:60' } })],
      ['horário em número', 'conferencia.semanal.horario', (c: any) => (c.conferencia = { semanal: { horario: 1800 } })],
      ['espaço mínimo negativo', 'conferencia.espacoMinimoGb', (c: any) => (c.conferencia = { espacoMinimoGb: -1 })],
      ['espaço mínimo em texto', 'conferencia.espacoMinimoGb', (c: any) => (c.conferencia = { espacoMinimoGb: '50' })],
    ])('%s', (_nome, caminho, alterar) => {
      expect(() => ler(alterar)).toThrow(Error);
      expect(() => ler(alterar)).toThrow(caminho);
    });

    it('conferencia.semanal.diaSemana 7: erro com o caminho', () => {
      const alterar = (c: any): void => {
        c.conferencia = { semanal: { diaSemana: 7 } };
      };
      expect(() => ler(alterar)).toThrow(Error);
      expect(() => ler(alterar)).toThrow('conferencia.semanal.diaSemana');
      expect(() => ler(alterar)).toThrow('0 (domingo) a 6');
    });

    it('servico.porta inválida: erro', () => {
      for (const porta of [0, -1, 65536, 3200.5, '3200', null]) {
        const alterar = (c: any): void => {
          c.servico = { porta };
        };
        expect(() => ler(alterar)).toThrow('servico.porta');
      }
      expect(ler((c) => (c.servico = { porta: 65535 })).servico.porta).toBe(65535);
      expect(ler((c) => (c.servico = { porta: 1 })).servico.porta).toBe(1);
    });

    it('a raiz que não é objeto', () => {
      expect(() => lerConfig(null)).toThrow(Error);
      expect(() => lerConfig('config')).toThrow(Error);
    });

    it('nenhuma mensagem de erro repete o token nem a URL do sinal de vida', () => {
      const segredos = ['123456:TOKEN-SECRETO', 'https://monitor.exemplo/ping/CHAVE-SECRETA'];
      const mensagens: string[] = [];
      for (const alterar of [
        (c: any) => (c.telegram = { token: segredos[0], chatId: {} }),
        (c: any) => (c.telegram = { token: segredos[0], chatId: '1', extra: 1 }),
        (c: any) => (c.sinalDeVida = { url: 'CHAVE-SECRETA' }),
        (c: any) => (c.sinalDeVida = { url: segredos[1], extra: 1 }),
        (c: any) => (c.telegram = { token: 42, chatId: '1' }),
      ]) {
        try {
          ler(alterar);
        } catch (erro) {
          mensagens.push((erro as Error).message);
        }
      }
      expect(mensagens).toHaveLength(5);
      for (const mensagem of mensagens) for (const segredo of [...segredos, 'CHAVE-SECRETA']) expect(mensagem).not.toContain(segredo);
    });
  });
});

describe('exemplos/playout.config.json', () => {
  const exemplo = JSON.parse(readFileSync(join(__dirname, '../../exemplos/playout.config.json'), 'utf8')) as unknown;

  it('é lido e não leva segredo: telegram e sinalDeVida em null', () => {
    const config = lerConfig(exemplo);
    expect(config.telegram).toBeNull();
    expect(config.sinalDeVida).toBeNull();
    expect((exemplo as Record<string, unknown>).telegram).toBeNull();
    expect((exemplo as Record<string, unknown>).sinalDeVida).toBeNull();
    expect(config.vmix.inputs).toEqual(INPUTS);
  });

  it('traz os campos do serviço com os valores padrão, menos as pastas de mídia e a de gravações (que dependem da máquina)', () => {
    const config = lerConfig(exemplo);
    const padrao = lerConfig(minima());
    expect(config.servico).toEqual(padrao.servico);
    expect(config.midia).toEqual({ ...padrao.midia, pastas: ['D:\\Programas'] });
    expect(config.conferencia).toEqual(padrao.conferencia);
    expect(config.vmix.pastaGravacoes).toBe('C:\\playout\\gravacoes');
  });
});
