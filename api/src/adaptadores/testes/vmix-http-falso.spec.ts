import { mkdtemp, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ClienteVmix } from '../vmix/cliente-vmix';
import { InputVmix } from '../vmix/estado-vmix';
import { VmixHttpFalso } from './vmix-http-falso';

function input(parcial: Partial<InputVmix>): InputVmix {
  return {
    key: 'k',
    number: 1,
    title: 't',
    type: 'Video',
    state: 'Paused',
    posicaoMs: 0,
    duracaoMs: 0,
    meterF1: 0,
    meterF2: 0,
    ...parcial,
  };
}

describe('VmixHttpFalso', () => {
  let falso: VmixHttpFalso;
  let url: string;
  let cliente: ClienteVmix;

  beforeEach(async () => {
    falso = new VmixHttpFalso();
    url = await falso.iniciar();
    cliente = new ClienteVmix({ url, timeoutMs: 2000 });
  });

  afterEach(async () => {
    await falso.parar();
  });

  it('AddInput Video|<caminho>: input novo com key aleatória, título do arquivo, tipo Video e duração padrão', async () => {
    falso.inputs = [input({ key: 'k1', number: 4, title: 'SRT  5000', type: 'SRT' })];

    await cliente.funcao('AddInput', { Value: 'Video|D:\\Gravados\\programa.mp4' });
    await cliente.funcao('AddInput', { Value: 'Video|/media/outro.mp4' });

    const novos = (await cliente.estado()).inputs.slice(1);
    expect(novos.map((i) => i.title)).toEqual(['programa.mp4', 'outro.mp4']);
    expect(novos.map((i) => i.type)).toEqual(['Video', 'Video']);
    expect(novos.map((i) => i.duracaoMs)).toEqual([60000, 60000]);
    expect(novos.map((i) => i.number)).toEqual([5, 6]);
    expect(novos[0].key).not.toBe(novos[1].key);
    expect(novos[0].key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('duracaoDe: usa a duração configurada; null é arquivo que não abre (duração 0)', async () => {
    falso.duracaoDe('/media/a.mp4', 90_000);
    falso.duracaoDe('/media/quebrado.mp4', null);

    await cliente.funcao('AddInput', { Value: 'Video|/media/a.mp4' });
    await cliente.funcao('AddInput', { Value: 'Video|/media/quebrado.mp4' });

    const { inputs } = await cliente.estado();
    expect(inputs.map((i) => i.duracaoMs)).toEqual([90_000, 0]);
  });

  it('Input por número, key ou título: SetInputName, SetPosition, Play e RemoveInput', async () => {
    falso.inputs = [
      input({ key: 'k1', number: 1, title: 'a.mp4', duracaoMs: 60000 }),
      input({ key: 'k2', number: 2, title: 'b.mp4', duracaoMs: 60000 }),
    ];

    await cliente.funcao('SetInputName', { Input: 'k1', Value: 'PO·G:1·aaaaaaaa' });
    await cliente.funcao('SetPosition', { Input: '2', Value: 12_000 });
    await cliente.funcao('Play', { Input: 'b.mp4' });

    let { inputs } = await cliente.estado();
    expect(inputs[0].title).toBe('PO·G:1·aaaaaaaa');
    expect(inputs[1]).toMatchObject({ posicaoMs: 12_000, state: 'Running' });

    await cliente.funcao('RemoveInput', { Input: 'k1' });
    inputs = (await cliente.estado()).inputs;
    expect(inputs.map((i) => i.key)).toEqual(['k2']);
  });

  it('Cut, Fade e Stinger1..4 põem o input no programa (ativo = número)', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 }), input({ key: 'k2', number: 2 }), input({ key: 'k3', number: 3 })];

    await cliente.funcao('Cut', { Input: 'k1' });
    expect((await cliente.estado()).ativo).toBe(1);
    await cliente.funcao('Fade', { Input: 'k2', Duration: 500 });
    expect((await cliente.estado()).ativo).toBe(2);
    await cliente.funcao('Stinger2', { Input: 'k3' });
    expect((await cliente.estado()).ativo).toBe(3);
    await cliente.funcao('Stinger4', { Input: '1' });
    expect(falso.ativo).toBe(1);
  });

  it('Cut de input que não existe não muda o programa, mas a chamada fica registrada', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 })];
    falso.ativo = 1;

    await cliente.funcao('Cut', { Input: 'nada' });

    expect(falso.ativo).toBe(1);
    expect(falso.chamadas.map((c) => c.nome)).toEqual(['Cut']);
  });

  it('RemoveInput do input que está no programa deixa ativo null', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 })];
    falso.ativo = 1;

    await cliente.funcao('RemoveInput', { Input: 'k1' });

    expect(falso.ativo).toBeNull();
  });

  it('StartRecording e StopRecording mudam gravando', async () => {
    await cliente.funcao('StartRecording');
    expect((await cliente.estado()).gravando).toBe(true);
    await cliente.funcao('StopRecording');
    expect((await cliente.estado()).gravando).toBe(false);
  });

  it('função desconhecida: registra e responde 200', async () => {
    await expect(cliente.funcao('FuncaoQueNaoExiste', { A: 'b' })).resolves.toBeUndefined();

    expect(falso.chamadas[0]).toMatchObject({ nome: 'FuncaoQueNaoExiste', params: { A: 'b' } });
  });

  it('falhar: a função responde 500 e não aplica o efeito, mas outras funções seguem', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 })];
    falso.falhar('Cut');

    await expect(cliente.funcao('Cut', { Input: 'k1' })).rejects.toThrow(/Cut/);
    await cliente.funcao('StartRecording');

    expect(falso.ativo).toBeNull();
    expect(falso.gravando).toBe(true);
    expect(falso.chamadas.map((c) => c.nome)).toEqual(['Cut', 'StartRecording']);
  });

  it('falhar(nome, false) desfaz a falha: a função volta a funcionar e aplicar o efeito', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 })];
    falso.falhar('Cut');
    await expect(cliente.funcao('Cut', { Input: 'k1' })).rejects.toThrow(/Cut/);

    falso.falhar('Cut', false);
    await expect(cliente.funcao('Cut', { Input: 'k1' })).resolves.toBeUndefined();

    expect(falso.ativo).toBe(1);
  });

  it('aoReceber: o status devolvido responde sem aplicar o efeito; sem status, a função segue normalmente', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 }), input({ key: 'k2', number: 2 })];
    falso.aoReceber = (nome, params) => (nome === 'Play' && params.Input === 'k1' ? 500 : undefined);

    await expect(cliente.funcao('Play', { Input: 'k1' })).rejects.toThrow(/HTTP 500/);
    await cliente.funcao('Play', { Input: 'k2' });

    expect(falso.inputs.map((i) => i.state)).toEqual(['Paused', 'Running']);
    expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
      ['Play', 'k1'],
      ['Play', 'k2'],
    ]);
  });

  it('travar: o efeito vale na chegada do comando e só a resposta demora', async () => {
    falso.inputs = [input({ key: 'k1', number: 1 })];
    falso.travar(500);
    const curto = new ClienteVmix({ url, timeoutMs: 100 });

    await expect(curto.funcao('Cut', { Input: 'k1' })).rejects.toThrow(/Cut/);

    expect(falso.ativo).toBe(1);
  });

  it('o XML do estado leva o título com & e aspas sem quebrar', async () => {
    falso.inputs = [input({ key: 'k1', number: 1, title: 'Tom & "Jerry" <1>' })];

    expect((await cliente.estado()).inputs[0].title).toBe('Tom & "Jerry" <1>');
  });

  it('o que o teste altera nos campos aparece na próxima leitura do estado', async () => {
    falso.externo = false;
    falso.gravando = true;
    falso.ativo = null;

    const estado = await cliente.estado();

    expect(estado).toMatchObject({ externo: false, gravando: true, ativo: null });
  });

  describe('SnapshotInput', () => {
    let pasta: string;

    beforeEach(async () => {
      pasta = await mkdtemp(join(tmpdir(), 'vmix-falso-'));
    });

    afterEach(async () => {
      await rm(pasta, { recursive: true, force: true });
    });

    it('grava no caminho de Value o conteúdo de imagemDe(key)', async () => {
      falso.inputs = [input({ key: 'k1', number: 1 })];
      falso.imagemDe('k1', 'conteudo-da-imagem');
      const arquivo = join(pasta, 'snap.jpg');

      await cliente.funcao('SnapshotInput', { Input: 'k1', Value: arquivo });

      expect(await readFile(arquivo, 'utf8')).toBe('conteudo-da-imagem');
      expect(falso.chamadas[0]).toMatchObject({ nome: 'SnapshotInput', params: { Input: 'k1', Value: arquivo } });
    });

    it('acha o input por número ou título para escolher a imagem', async () => {
      falso.inputs = [input({ key: 'k1', number: 7, title: 'SRT  5000' })];
      falso.imagemDe('k1', 'x');
      const arquivo = join(pasta, 'snap.jpg');

      await cliente.funcao('SnapshotInput', { Input: '7', Value: arquivo });

      expect(await readFile(arquivo, 'utf8')).toBe('x');
    });

    it('sem imagemDe: responde 200 e não grava nada', async () => {
      falso.inputs = [input({ key: 'k1', number: 1 })];
      const arquivo = join(pasta, 'snap.jpg');

      await expect(cliente.funcao('SnapshotInput', { Input: 'k1', Value: arquivo })).resolves.toBeUndefined();

      await expect(stat(arquivo)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('pasta que não existe: responde 200 e não grava (como o vMix sem permissão)', async () => {
      falso.inputs = [input({ key: 'k1', number: 1 })];
      falso.imagemDe('k1', 'x');

      await expect(
        cliente.funcao('SnapshotInput', { Input: 'k1', Value: join(pasta, 'nao-existe', 'snap.jpg') }),
      ).resolves.toBeUndefined();
    });
  });

  it('parar com respostas travadas pendentes encerra sem esperar o atraso', async () => {
    falso.travar(5000);
    const pendente = fetch(`${url}/api/`).then(
      () => 'respondida',
      () => 'cortada',
    );
    await new Promise((r) => setTimeout(r, 50));

    const inicio = Date.now();
    await falso.parar();

    expect(Date.now() - inicio).toBeLessThan(1000);
    await expect(pendente).resolves.toBe('cortada');
  });
});
