import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { TEMPOS_PADRAO } from '../motor';
import { camposObsoletos, lerConfig, nomeDoProcesso, textoDoCampoObsoleto } from './config';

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
  it('só com os inputs fixos: URLs padrão, tempos padrão', () => {
    expect(lerConfig(minima())).toEqual({
      vmix: { url: 'http://127.0.0.1:8088', inputs: INPUTS, pastaSnapshots: 'snapshots', pastaGravacoes: null, reabrir: null },
      ntvGc: { url: 'http://localhost:3100/api' },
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
      tempos: {},
    });
    expect(config.vmix).toEqual({
      url: 'http://10.0.0.5:8088',
      inputs: INPUTS,
      pastaSnapshots: 'C:\\playout\\snapshots',
      pastaGravacoes: null,
      reabrir: null,
    });
    expect(config.ntvGc).toEqual({ url: 'http://localhost:3200/api' });
    expect(config.tempos).toEqual(TEMPOS_PADRAO);
  });

  // Toda configuração instalada tem os dois campos (o `criar-config` antigo os escrevia como `null`): sem aceitá-los, o
  // serviço não subiria depois do `atualizar`. Qualquer valor é ignorado.
  it.each([
    ['null', { telegram: null, sinalDeVida: null }],
    ['com valor', { telegram: { token: 'x', chatId: '1' }, sinalDeVida: { url: 'https://x' } }],
    ['malformado', { telegram: 42, sinalDeVida: 'texto' }],
  ])('a configuração com telegram e sinalDeVida %s sobe e os ignora', (_n, campos) => {
    const config = lerConfig({ ...minima(), ...campos });
    expect(config).not.toHaveProperty('telegram');
    expect(config).not.toHaveProperty('sinalDeVida');
  });

  it('camposObsoletos diz quais existem e se têm valor', () => {
    expect(camposObsoletos({ telegram: { token: 'x' }, sinalDeVida: null })).toEqual([
      { campo: 'telegram', comValor: true }, { campo: 'sinalDeVida', comValor: false },
    ]);
  });

  it('camposObsoletos: sem os campos, ou com uma raiz que não é objeto, nenhum', () => {
    expect(camposObsoletos(minima())).toEqual([]);
    expect(camposObsoletos({ ...minima(), telegram: 'qualquer' })).toEqual([{ campo: 'telegram', comValor: true }]);
    for (const raiz of [null, 'config', 42, [{ telegram: null }]]) expect(camposObsoletos(raiz)).toEqual([]);
  });

  it('textoDoCampoObsoleto diz que o campo não vale mais e, com valor, manda apagá-lo; nunca repete o valor', () => {
    expect(textoDoCampoObsoleto({ campo: 'telegram', comValor: false })).toBe(
      'o campo "telegram" não é mais usado (os avisos vão pela central de avisos)',
    );
    expect(textoDoCampoObsoleto({ campo: 'telegram', comValor: true })).toBe(
      'o campo "telegram" não é mais usado (os avisos vão pela central de avisos) e guarda um segredo velho: apague-o',
    );
    expect(textoDoCampoObsoleto({ campo: 'sinalDeVida', comValor: true })).toBe(
      'o campo "sinalDeVida" não é mais usado (o sinal de vida vai pela central de avisos) e guarda um segredo velho: apague-o',
    );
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

  describe('vmix.reabrir', () => {
    const PROGRAMA = 'C:\\Program Files (x86)\\vMix\\vMix64.exe';
    const PRESET = 'D:\\vMix\\playout.vmix';

    it('ausente ou null vale null: o playout não reabre o vMix', () => {
      expect(lerConfig(minima()).vmix.reabrir).toBeNull();
      expect(ler((c) => (c.vmix.reabrir = null)).vmix.reabrir).toBeNull();
    });

    it('completo: o que foi escrito', () => {
      const config = ler((c) => (c.vmix.reabrir = { tarefa: 'MinhaTarefa', programa: PROGRAMA, preset: PRESET }));
      expect(config.vmix.reabrir).toEqual({ tarefa: 'MinhaTarefa', programa: PROGRAMA, preset: PRESET });
    });

    it('sem tarefa: PlayoutReabrirVmix', () => {
      const config = ler((c) => (c.vmix.reabrir = { programa: PROGRAMA, preset: PRESET }));
      expect(config.vmix.reabrir).toEqual({ tarefa: 'PlayoutReabrirVmix', programa: PROGRAMA, preset: PRESET });
    });

    it.each([
      ['sem preset', 'vmix.reabrir.preset', { programa: PROGRAMA }],
      ['sem programa', 'vmix.reabrir.programa', { preset: PRESET }],
      ['preset vazio', 'vmix.reabrir.preset', { programa: PROGRAMA, preset: ' ' }],
      ['programa que não é texto', 'vmix.reabrir.programa', { programa: 5, preset: PRESET }],
      ['tarefa vazia', 'vmix.reabrir.tarefa', { tarefa: '', programa: PROGRAMA, preset: PRESET }],
      ['campo a mais', 'vmix.reabrir.extra', { programa: PROGRAMA, preset: PRESET, extra: 1 }],
      ['reabrir que não é objeto', 'vmix.reabrir', 'vMix64.exe'],
    ])('%s: erro com o caminho do campo', (_nome, caminho, reabrir) => {
      const alterar = (c: any): void => {
        c.vmix.reabrir = reabrir;
      };
      expect(() => ler(alterar)).toThrow(caminho);
    });

    it.each([
      ['sem .exe', 'C:\\Program Files (x86)\\vMix\\vMix64'],
      ['termina em .exe.bat', 'C:\\vMix\\vMix64.exe.bat'],
      ['só a pasta', 'C:\\Program Files (x86)\\vMix\\'],
      ['só o .exe, sem nome', 'C:\\vMix\\.exe'],
      ['aspa simples no nome do processo', "C:\\vMix\\vMix'64.exe"],
    ])('programa inválido (%s): diz como escrever', (_nome, programa) => {
      const alterar = (c: any): void => {
        c.vmix.reabrir = { programa, preset: PRESET };
      };
      expect(() => ler(alterar)).toThrow(
        'vmix.reabrir.programa: deve ser o caminho do .exe do vMix (por exemplo "C:\\\\Program Files (x86)\\\\vMix\\\\vMix64.exe")',
      );
    });

    it('programa: .exe sem diferença de maiúsculas, caminho com / e aspa simples numa pasta (não no nome)', () => {
      expect(ler((c) => (c.vmix.reabrir = { programa: 'C:\\vMix\\VMIX64.EXE', preset: PRESET })).vmix.reabrir?.programa).toBe(
        'C:\\vMix\\VMIX64.EXE',
      );
      expect(ler((c) => (c.vmix.reabrir = { programa: 'C:/vMix/vMix64.exe', preset: PRESET })).vmix.reabrir?.programa).toBe(
        'C:/vMix/vMix64.exe',
      );
      expect(ler((c) => (c.vmix.reabrir = { programa: "D:\\Joe's vMix\\vMix64.exe", preset: PRESET })).vmix.reabrir).not.toBeNull();
    });

    const COM_REABRIR = (c: any): void => {
      c.vmix.reabrir = { programa: PROGRAMA, preset: PRESET };
    };
    const ERRO_DA_MAQUINA =
      'vmix.reabrir: com ele, vmix.url precisa apontar para esta máquina (127.0.0.1, localhost ou o nome dela): ' +
      'o playout não fecha nem abre o vMix de outra máquina';

    it('com reabrir, vmix.url de outra máquina é recusada; sem reabrir, é aceita', () => {
      const outra = (c: any): void => {
        c.vmix.url = 'http://outra-maquina:8088';
      };
      expect(() =>
        ler((c) => {
          outra(c);
          COM_REABRIR(c);
        }),
      ).toThrow(ERRO_DA_MAQUINA);
      expect(ler(outra).vmix.url).toBe('http://outra-maquina:8088');
      expect(
        ler((c) => {
          outra(c);
          c.vmix.reabrir = null;
        }).vmix.url,
      ).toBe('http://outra-maquina:8088');
    });

    it.each([
      'http://127.0.0.1:8088',
      'http://localhost:8088',
      'http://LOCALHOST:8088',
      'http://[::1]:8088',
      `http://${hostname()}:8088`,
      `http://${hostname().toUpperCase()}:8088`,
    ])('com reabrir, vmix.url %s aponta para esta máquina', (url) => {
      const config = ler((c) => {
        COM_REABRIR(c);
        c.vmix.url = url;
      });
      expect(config.vmix.url).toBe(url);
      expect(config.vmix.reabrir).not.toBeNull();
    });

    it.each(['http://192.168.0.10:8088', 'http://localhost.exemplo.com:8088', 'http://127.0.0.2:8088'])(
      'com reabrir, vmix.url %s não é esta máquina',
      (url) => {
        expect(() =>
          ler((c) => {
            COM_REABRIR(c);
            c.vmix.url = url;
          }),
        ).toThrow(ERRO_DA_MAQUINA);
      },
    );

    it('a mensagem do erro de URL não repete o endereço escrito (pode ter usuário e senha)', () => {
      const alterar = (c: any): void => {
        c.vmix.url = 'http://usuario:SENHA-SECRETA@outra-maquina:8088';
        c.vmix.reabrir = { programa: PROGRAMA, preset: PRESET };
      };
      try {
        ler(alterar);
        throw new Error('devia ter recusado');
      } catch (erro) {
        expect((erro as Error).message).toBe(ERRO_DA_MAQUINA);
        expect((erro as Error).message).not.toContain('SENHA-SECRETA');
      }
    });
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

    it('com o token e a URL do monitor nos campos velhos, o erro de outro campo não repete nenhum dos dois', () => {
      const segredos = ['123456:TOKEN-SECRETO', 'https://monitor.exemplo/ping/CHAVE-SECRETA'];
      const mensagens: string[] = [];
      for (const alterar of [
        (c: any) => (c.servico = { porta: '3200' }),
        (c: any) => (c.ntvGc = { url: 'CHAVE-SECRETA' }),
        (c: any) => (c.telgram = { token: segredos[0] }),
      ]) {
        try {
          ler((c) => {
            c.telegram = { token: segredos[0], chatId: '-100123' };
            c.sinalDeVida = { url: segredos[1] };
            alterar(c);
          });
        } catch (erro) {
          mensagens.push((erro as Error).message);
        }
      }
      expect(mensagens).toHaveLength(3);
      for (const mensagem of mensagens) for (const segredo of [...segredos, 'CHAVE-SECRETA']) expect(mensagem).not.toContain(segredo);
    });
  });
});

describe('nomeDoProcesso', () => {
  it('o nome do arquivo depois da última barra invertida', () => {
    expect(nomeDoProcesso('C:\\Program Files (x86)\\vMix\\vMix64.exe')).toBe('vMix64.exe');
  });

  it('o nome do arquivo depois da última barra normal', () => {
    expect(nomeDoProcesso('/opt/vmix/vMix64.exe')).toBe('vMix64.exe');
    expect(nomeDoProcesso('C:/Program Files/vMix/vMix64.exe')).toBe('vMix64.exe');
  });

  it('sem pasta: o próprio nome; barras misturadas: a última vale', () => {
    expect(nomeDoProcesso('vMix64.exe')).toBe('vMix64.exe');
    expect(nomeDoProcesso('C:/vMix\\bin/vMix64.exe')).toBe('vMix64.exe');
  });
});

describe('exemplos/playout.config.json', () => {
  const exemplo = JSON.parse(readFileSync(join(__dirname, '../../exemplos/playout.config.json'), 'utf8')) as unknown;

  it('é lido e não tem telegram nem sinalDeVida (a central de avisos fica no ambiente do serviço)', () => {
    const config = lerConfig(exemplo);
    expect(exemplo).not.toHaveProperty('telegram');
    expect(exemplo).not.toHaveProperty('sinalDeVida');
    expect(camposObsoletos(exemplo)).toEqual([]);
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

  it('traz o vmix.reabrir do vMix instalado no lugar de sempre', () => {
    expect(lerConfig(exemplo).vmix.reabrir).toEqual({
      tarefa: 'PlayoutReabrirVmix',
      programa: 'C:\\Program Files (x86)\\vMix\\vMix64.exe',
      preset: 'D:\\vMix\\playout.vmix',
    });
  });
});
