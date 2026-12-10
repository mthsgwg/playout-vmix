import { registradorMudo } from '../adaptadores/registrador';
import { Instante } from '../motor';
import { grade, gravado } from '../motor/testes/fabricas';
import { AvisosFalsos, GcFalso, VmixFalso } from '../motor/testes/portas-falsas';
import { h } from '../motor/testes/tempo';
import { lerConfig } from './config';
import { Adaptadores, montarRuntime } from './montagem';

// O Windows entra por `execFile`: nenhum processo de verdade (nem PowerShell, nem schtasks).
jest.mock('node:child_process', () => ({ execFile: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const execFileFalso = jest.mocked(require('node:child_process').execFile as jest.Mock);

const INPUTS = { redeMinas: '2', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' };
const PROGRAMA = 'C:\\Program Files (x86)\\vMix\\vMix64.exe';

const configSem = () => lerConfig({ vmix: { inputs: INPUTS } });
const configCom = () => lerConfig({ vmix: { inputs: INPUTS, reabrir: { programa: PROGRAMA, preset: 'D:\\vMix\\p.vmix' } } });

/** Os adaptadores de mentira: o vMix que cala (e depois volta sem a saída externa) e as portas do motor. */
function adaptadoresFalsos() {
  const cliente = { respondendo: false, externo: false, funcoes: [] as string[] } as {
    respondendo: boolean;
    externo: boolean;
    funcoes: string[];
    estado(): Promise<unknown>;
    funcao(nome: string): Promise<void>;
  };
  cliente.estado = async () => {
    if (!cliente.respondendo) throw new Error('vMix sem resposta');
    return { versao: '29.0.0.0', edicao: '4K', inputs: [], ativo: 1, externo: cliente.externo, gravando: false };
  };
  cliente.funcao = async (nome) => {
    cliente.funcoes.push(nome);
    if (nome === 'StartExternal') cliente.externo = true;
  };
  const esquecimentos: string[] = [];
  const vmix = Object.assign(new VmixFalso(), {
    removerOrfaos: async () => [] as string[],
    esquecerInputs: async () => void esquecimentos.push('esquecerInputs'),
  });
  const adaptadores = { cliente, vmix, gc: new GcFalso(), avisos: new AvisosFalsos() } as unknown as Adaptadores;
  return { adaptadores, cliente, esquecimentos };
}

describe('montarRuntime — o vigia', () => {
  const g = () => grade([gravado('A', 30, '10:00')]);

  beforeEach(() => {
    execFileFalso.mockReset();
    // O PowerShell vê o vMix aberto desde as 9h (processo 100) e o usuário no console; a tarefa roda sem erro.
    const inicio = h('09:00');
    execFileFalso.mockImplementation((programa: string, _args: string[], _opcoes: unknown, fim: Function) => {
      const saida = programa === 'powershell.exe' ? `usuario=PC\\vmix\nprocesso=100 ${inicio}\n` : 'SUCCESS\n';
      setImmediate(() => fim(null, saida, ''));
      return { stdin: { end: () => undefined } };
    });
  });

  it('sem vmix.reabrir: ninguém vigia, e nada é chamado no Windows', async () => {
    const { adaptadores } = adaptadoresFalsos();
    const runtime = montarRuntime(configSem(), adaptadores, { gradeEm: g }, {}, registradorMudo);
    await runtime.ciclo(h('09:50'));
    expect(runtime.motor).not.toBeNull();
    expect(runtime.estadoDoVigia()).toBeNull();
    await runtime.vigiar(h('09:50') + 500);
    await runtime.vigiar(h('10:30'));
    expect(execFileFalso).not.toHaveBeenCalled();
  });

  it('com vmix.reabrir: o processo e a tarefa vêm da configuração, a SDI é o StartExternal e o adaptador esquece os inputs', async () => {
    const { adaptadores, cliente, esquecimentos } = adaptadoresFalsos();
    const runtime = montarRuntime(configCom(), adaptadores, { gradeEm: g }, {}, registradorMudo);
    // Como os laços reais: a leitura do estado (que dá a "última resposta") e o vigia.
    const passo = async (t: Instante) => {
      await runtime.lerSinais(t);
      await runtime.vigiar(t);
    };
    await runtime.ciclo(h('09:50'));
    expect(runtime.estadoDoVigia()).toEqual({ situacao: 'ok', desde: 0, tentativas: 0 });

    // O vMix não responde a este motor: o vigia olha o Windows pelo nome do processo da configuração.
    await passo(h('09:50') + 500);
    const olhar = execFileFalso.mock.calls[0];
    expect(olhar[0]).toBe('powershell.exe');
    expect(olhar[1].at(-1)).toContain("Name='vMix64.exe'");
    expect(execFileFalso.mock.calls.filter(([programa]) => programa === 'schtasks.exe')).toEqual([]);

    // Aos 30 s mudo (do começo do motor, menos os 2 s), dispara a tarefa da configuração.
    await passo(h('09:50:28'));
    await passo(h('09:50:30'));
    const tarefa = execFileFalso.mock.calls.filter(([programa]) => programa === 'schtasks.exe');
    expect(tarefa).toHaveLength(1);
    expect(tarefa[0][1]).toEqual(['/run', '/tn', 'PlayoutReabrirVmix']);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'reabrindo', tentativas: 1 });

    // O vMix volta (a API responde) sem a saída externa: o vigia manda StartExternal e depois o adaptador esquece.
    cliente.respondendo = true;
    await passo(h('09:50:31'));
    await passo(h('09:50:31') + 500);
    await passo(h('09:50:32'));
    expect(cliente.funcoes).toEqual(['StartExternal']);
    expect(esquecimentos).toEqual(['esquecerInputs']);
    expect(runtime.estadoDoVigia()).toMatchObject({ situacao: 'ok', tentativas: 0 });
  });
});
