import { Motor, VmixSemResposta } from '../../motor';
import { grade, gravado } from '../../motor/testes/fabricas';
import { AvisosFalsos, GcFalso } from '../../motor/testes/portas-falsas';
import { h } from '../../motor/testes/tempo';
import { Registrador } from '../registrador';
import { VmixHttpFalso } from '../testes/vmix-http-falso';
import { AdaptadorVmix, InputsFixos, tituloCarga } from './adaptador-vmix';
import { ClienteVmix } from './cliente-vmix';
import { InputVmix } from './estado-vmix';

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

/**
 * Cliente que deixa o teste agir no vMix: depois de uma função aplicada (o operador mexendo, uma resposta que se perde),
 * prendendo `AddInput` (o vMix parado: o cliente dá timeout e o pedido só é executado quando o próximo `AddInput` chega)
 * e atrasando o efeito do `AddInput` (o vMix ocupado: responde e só depois cria o input).
 */
class ClienteComGancho extends ClienteVmix {
  aposFuncao?: (nome: string) => void | Promise<void>;
  reterAddInput = false;
  retidos: Array<Record<string, string | number>> = [];
  efeitoAtrasadoMs = 0;
  readonly pendentes: Array<Promise<void>> = [];

  override async funcao(nome: string, params: Record<string, string | number> = {}): Promise<void> {
    if (nome === 'AddInput') {
      if (this.reterAddInput) {
        this.retidos.push(params);
        throw new Error('vMix função AddInput: sem resposta em 2000 ms');
      }
      for (const preso of this.retidos.splice(0)) await super.funcao('AddInput', preso);
      if (this.efeitoAtrasadoMs > 0) {
        const atraso = this.efeitoAtrasadoMs;
        this.pendentes.push(new Promise<void>((r) => setTimeout(r, atraso)).then(() => super.funcao(nome, params)));
        return;
      }
    }
    await super.funcao(nome, params);
    await this.aposFuncao?.(nome);
  }
}

const REDE_MINAS = input({ key: 'k-rm', number: 1, title: 'Rede Minas', type: 'SRT', state: 'Running' });
const CONTINGENCIA = input({ key: 'k-ct', number: 2, title: 'Contingência', type: 'Video', duracaoMs: 600_000 });
const TELA = input({ key: 'k-ts', number: 3, title: 'Tela de Segurança', type: 'Image' });
const SRT = input({ key: 'k-srt', number: 19, title: 'SRT  5000', type: 'SRT', state: 'Running' });

const FIXOS: InputsFixos = { redeMinas: 'k-rm', contingencia: 'k-ct', telaSeguranca: 'k-ts' };

describe('tituloCarga', () => {
  it("é 'PO·<chave>·<hash8>' com o SHA-1 do caminho", () => {
    // sha1('/media/a.mp4') = 32be6d5a46b1daffe6dbd002d3de9715eeca56dd
    expect(tituloCarga('G:item', '/media/a.mp4')).toBe('PO·G:item·32be6d5a');
  });

  it('caminhos diferentes dão hashes diferentes; o mesmo caminho dá o mesmo título', () => {
    expect(tituloCarga('G:item', '/media/a.mp4')).toBe(tituloCarga('G:item', '/media/a.mp4'));
    expect(tituloCarga('G:item', '/media/a.mp4')).not.toBe(tituloCarga('G:item', '/media/b.mp4'));
  });
});

describe('AdaptadorVmix', () => {
  let falso: VmixHttpFalso;
  let url: string;
  let cliente: ClienteComGancho;
  let adaptador: AdaptadorVmix;
  let erros: string[];
  let infos: string[];

  const registrador: Registrador = {
    info: (msg) => infos.push(msg),
    erro: (msg) => erros.push(msg),
  };
  const nomes = (): string[] => falso.chamadas.map((c) => c.nome);
  const porTitulo = (titulo: string): InputVmix | undefined => falso.inputs.find((i) => i.title === titulo);

  /** Cliente com timeout curto cujo vMix trava (respostas atrasadas 1 s) logo depois da leitura `n` do estado. */
  function travarDepoisDaLeitura(n: number): ClienteComGancho {
    const curto = new ClienteComGancho({ url, timeoutMs: 80 });
    const original = curto.estado.bind(curto);
    let leituras = 0;
    jest.spyOn(curto, 'estado').mockImplementation(async () => {
      leituras += 1;
      const estado = await original();
      if (leituras === n) falso.travar(1000);
      return estado;
    });
    adaptador = new AdaptadorVmix(curto, FIXOS, { esperaCargaMs: 300, intervaloMs: 10, log: registrador });
    return curto;
  }

  beforeEach(async () => {
    erros = [];
    infos = [];
    falso = new VmixHttpFalso();
    url = await falso.iniciar();
    falso.inputs = [{ ...REDE_MINAS }, { ...CONTINGENCIA }, { ...TELA }, { ...SRT }];
    falso.ativo = 1;
    cliente = new ClienteComGancho({ url, timeoutMs: 2000 });
    adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 1000, intervaloMs: 10, log: registrador });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.allSettled(cliente.pendentes);
    await falso.parar();
  });

  describe('carregar', () => {
    it('carregar: AddInput, espera abrir e renomeia', async () => {
      const caminho = 'D:\\Gravados\\programa.mp4';
      falso.duracaoDe(caminho, 120_000);

      await adaptador.carregar('G:item', caminho);

      expect(nomes()).toEqual(['AddInput', 'SetInputName']);
      expect(falso.chamadas[0].params).toEqual({ Value: `Video|${caminho}` });
      const novo = falso.inputs.find((i) => i.duracaoMs === 120_000);
      expect(novo?.title).toBe(tituloCarga('G:item', caminho));
      expect(falso.chamadas[1].params).toEqual({ Input: novo?.key, Value: tituloCarga('G:item', caminho) });
    });

    it('carregar espera o arquivo abrir: duração que só aparece depois de alguns ciclos', async () => {
      falso.duracaoDe('/media/lento.mp4', null);
      const carga = adaptador.carregar('G:lento', '/media/lento.mp4');
      setTimeout(() => {
        const lento = falso.inputs.find((i) => i.title === 'lento.mp4');
        if (lento) lento.duracaoMs = 45_000;
      }, 80);

      await carga;

      expect(nomes()).toEqual(['AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:lento', '/media/lento.mp4'))?.duracaoMs).toBe(45_000);
    });

    it('carregar adota o input PO· do mesmo arquivo (reinício)', async () => {
      const caminho = '/media/a.mp4';
      const titulo = tituloCarga('G:item', caminho);
      falso.inputs.push(
        input({ key: 'k-po', number: 7, title: titulo, state: 'Running', posicaoMs: 12_500, duracaoMs: 1_800_000 }),
      );
      falso.ativo = 7;

      await adaptador.carregar('G:item', caminho);

      expect(falso.chamadas).toEqual([]);
      expect(falso.inputs.filter((i) => i.title === titulo)).toHaveLength(1);
      expect(falso.ativo).toBe(7);
    });

    it('depois de adotar, o corte vai para o input adotado', async () => {
      const caminho = '/media/a.mp4';
      falso.inputs.push(input({ key: 'k-po', number: 7, title: tituloCarga('G:item', caminho), duracaoMs: 60_000 }));
      await adaptador.carregar('G:item', caminho);

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 5_000);

      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
        ['SetPosition', 'k-po'],
        ['Play', 'k-po'],
        ['Cut', 'k-po'],
      ]);
      expect(falso.ativo).toBe(7);
    });

    describe('input PO· que já existe mas não abriu (duração 0)', () => {
      const caminho = '/media/a.mp4';
      const titulo = tituloCarga('G:item', caminho);

      beforeEach(() => {
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 120, intervaloMs: 10, log: registrador });
      });

      it('fora do programa: não adota, remove o input morto e rejeita', async () => {
        falso.inputs.push(input({ key: 'k-po', number: 7, title: titulo, duracaoMs: 0 }));

        await expect(adaptador.carregar('G:item', caminho)).rejects.toThrow(/não abriu/);

        expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([['RemoveInput', 'k-po']]);
        await expect(
          adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0),
        ).rejects.toThrow(/G:item/);
      });

      it('no programa: não adota, não remove e rejeita', async () => {
        falso.inputs.push(input({ key: 'k-po', number: 7, title: titulo, duracaoMs: 0 }));
        falso.ativo = 7;

        await expect(adaptador.carregar('G:item', caminho)).rejects.toThrow(/não abriu/);

        expect(falso.chamadas).toEqual([]);
        expect(falso.inputs.find((i) => i.key === 'k-po')).toBeDefined();
        expect(erros.join('\n')).toMatch(/programa/);
      });

      it('com o programa desconhecido: não remove', async () => {
        falso.inputs.push(input({ key: 'k-po', number: 7, title: titulo, duracaoMs: 0 }));
        falso.ativo = null;

        await expect(adaptador.carregar('G:item', caminho)).rejects.toThrow(/não abriu/);

        expect(falso.chamadas).toEqual([]);
      });

      it('que abre logo depois (pasta de rede montando): é adotado, sem AddInput nem remoção', async () => {
        falso.inputs.push(input({ key: 'k-po', number: 7, title: titulo, duracaoMs: 0 }));
        setTimeout(() => {
          const vivo = falso.inputs.find((i) => i.key === 'k-po');
          if (vivo) vivo.duracaoMs = 1_800_000;
        }, 50);

        await adaptador.carregar('G:item', caminho);

        expect(falso.chamadas).toEqual([]);
        await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0);
        expect(falso.ativo).toBe(7);
      });

      it('com dois PO· do mesmo título, adota o que abriu', async () => {
        falso.inputs.push(
          input({ key: 'k-morto', number: 7, title: titulo, duracaoMs: 0 }),
          input({ key: 'k-vivo', number: 8, title: titulo, duracaoMs: 60_000 }),
        );

        await adaptador.carregar('G:item', caminho);
        await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0);

        expect(falso.ativo).toBe(8);
        expect(nomes()).toEqual(['Play', 'Cut']);
      });
    });

    describe('vMix que não responde durante a carga', () => {
      it('primeira leitura do estado que dá timeout: tenta de novo e a carga acontece', async () => {
        const curto = new ClienteComGancho({ url, timeoutMs: 100 });
        adaptador = new AdaptadorVmix(curto, FIXOS, { esperaCargaMs: 1500, intervaloMs: 10, log: registrador });
        falso.travar(400);
        setTimeout(() => falso.travar(0), 150);

        await adaptador.carregar('G:item', '/media/a.mp4');

        expect(nomes()).toEqual(['AddInput', 'SetInputName']);
        expect(porTitulo(tituloCarga('G:item', '/media/a.mp4'))).toBeDefined();
        expect(erros.join('\n')).toMatch(/estado/);
      });

      it('vMix fora durante toda a espera: rejeita sem mandar função nenhuma', async () => {
        const curto = new ClienteComGancho({ url, timeoutMs: 80 });
        adaptador = new AdaptadorVmix(curto, FIXOS, { esperaCargaMs: 250, intervaloMs: 10, log: registrador });
        falso.travar(1000);

        await expect(adaptador.carregar('G:item', '/media/a.mp4')).rejects.toThrow(/sem resposta/);
        falso.travar(0);

        expect(falso.chamadas).toEqual([]);
      });

      it('leituras que falham enquanto espera o arquivo abrir: nenhum RemoveInput por dado velho', async () => {
        falso.duracaoDe('/media/a.mp4', null);
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 150, intervaloMs: 10, log: registrador });
        const original = cliente.estado.bind(cliente);
        let leituras = 0;
        jest.spyOn(cliente, 'estado').mockImplementation(async () => {
          leituras += 1;
          // 1: antes do AddInput; 2: o input aparece (duração 0); 3: primeira espera da duração; depois, o vMix some.
          if (leituras > 3) throw new Error('vMix estado: sem resposta em 2000 ms');
          return original();
        });

        await expect(adaptador.carregar('G:item', '/media/a.mp4')).rejects.toThrow(/sem resposta/);

        expect(nomes()).toEqual(['AddInput']);
        expect(falso.inputs.find((i) => i.title === 'a.mp4')).toBeDefined();
        expect(erros.join('\n')).toMatch(/não removi/);
      });

      it('leituras que falham logo depois do AddInput: rejeita e não mexe em nada', async () => {
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });
        const original = cliente.estado.bind(cliente);
        let leituras = 0;
        jest.spyOn(cliente, 'estado').mockImplementation(async () => {
          leituras += 1;
          if (leituras > 1) throw new Error('vMix estado: sem resposta em 2000 ms');
          return original();
        });

        await expect(adaptador.carregar('G:item', '/media/a.mp4')).rejects.toThrow(/sem resposta/);

        expect(nomes()).toEqual(['AddInput']);
      });
    });

    // Revisão final, I1: `VmixSemResposta` só quando a espera terminou sem o vMix responder; o motor tenta de novo.
    describe('VmixSemResposta na carga', () => {
      it('vMix fora durante toda a espera: VmixSemResposta', async () => {
        const curto = new ClienteComGancho({ url, timeoutMs: 80 });
        adaptador = new AdaptadorVmix(curto, FIXOS, { esperaCargaMs: 250, intervaloMs: 10, log: registrador });
        falso.travar(1000);

        await expect(adaptador.carregar('G:item', '/media/a.mp4')).rejects.toBeInstanceOf(VmixSemResposta);
        falso.travar(0);

        expect(falso.chamadas).toEqual([]);
      });

      it('AddInput sem resposta e o vMix travado até o fim da espera: VmixSemResposta; quando ele volta, a carga seguinte adota o input que o AddInput criou, sem outro AddInput (N2)', async () => {
        const caminho = '/media/a.mp4';
        travarDepoisDaLeitura(1); // a leitura de antes do AddInput responde; o AddInput já não

        await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
        const tardio = falso.inputs.find((i) => i.title === 'a.mp4'); // o vMix executou o AddInput sem responder
        expect(tardio).toBeDefined();

        falso.travar(0);
        await adaptador.carregar('G:item', caminho);

        expect(nomes()).toEqual(['AddInput', 'SetInputName']);
        expect(porTitulo(tituloCarga('G:item', caminho))?.key).toBe(tardio?.key);
        expect(falso.inputs.filter((i) => i.title === 'a.mp4')).toEqual([]);
      });

      it('dois inputs novos com o nome do arquivo desde o AddInput sem resposta: não adota nenhum e rejeita sem mexer neles (N2)', async () => {
        const caminho = '/media/a.mp4';
        travarDepoisDaLeitura(1);
        await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
        falso.travar(0);
        // Outro input com o mesmo nome aparece (o operador o carregou, ou outro AddInput chegou atrasado).
        falso.inputs.push(input({ key: 'k-outro', number: 30, title: 'a.mp4', duracaoMs: 60_000 }));

        const erro = await adaptador.carregar('G:item', caminho).catch((e: unknown) => e);

        expect(erro).toBeInstanceOf(Error);
        expect(erro).not.toBeInstanceOf(VmixSemResposta);
        expect((erro as Error).message).toMatch(/outra carga/);
        expect(nomes()).toEqual(['AddInput']);
        expect(falso.inputs.filter((i) => i.title === 'a.mp4')).toHaveLength(2);
      });

      it('AddInput sem resposta que não criou input: a carga seguinte manda o AddInput de novo (N2)', async () => {
        const caminho = '/media/a.mp4';
        travarDepoisDaLeitura(1);
        falso.falhar('AddInput'); // o vMix perdeu o pedido: nenhum input novo
        await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
        falso.travar(0);
        falso.falhar('AddInput', false);

        await adaptador.carregar('G:item', caminho);

        expect(nomes()).toEqual(['AddInput', 'AddInput', 'SetInputName']);
        expect(porTitulo(tituloCarga('G:item', caminho))).toBeDefined();
      });

      it('a lembrança do AddInput sem resposta vale por lembrarAbandonoMs: depois, AddInput de novo e o input antigo fica (N2)', async () => {
        const caminho = '/media/a.mp4';
        const curto = travarDepoisDaLeitura(1);
        adaptador = new AdaptadorVmix(curto, FIXOS, {
          esperaCargaMs: 300,
          intervaloMs: 10,
          lembrarAbandonoMs: 150,
          log: registrador,
        });
        await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
        const tardio = falso.inputs.find((i) => i.title === 'a.mp4');
        falso.travar(0);
        await new Promise((r) => setTimeout(r, 250));

        await adaptador.carregar('G:item', caminho);

        expect(nomes()).toEqual(['AddInput', 'AddInput', 'SetInputName']);
        expect(porTitulo(tituloCarga('G:item', caminho))?.key).not.toBe(tardio?.key);
        expect(falso.chamadas.filter((c) => c.params.Input === tardio?.key)).toEqual([]);
      });

      it('vMix que trava enquanto o arquivo abre: VmixSemResposta e o input fica; a carga seguinte o retoma, sem outro AddInput', async () => {
        const caminho = '/media/lento.mp4';
        falso.duracaoDe(caminho, null); // nasce com duração 0, abrindo
        travarDepoisDaLeitura(2); // a leitura que vê o input novo responde; as da espera pela duração, não

        await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
        const criado = falso.inputs.find((i) => i.title === 'lento.mp4');
        expect(criado).toBeDefined();
        expect(nomes()).toEqual(['AddInput']);

        // O vMix volta, e o arquivo abriu enquanto ele estava travado.
        falso.travar(0);
        criado!.duracaoMs = 60_000;
        await adaptador.carregar('G:item', caminho);

        expect(nomes()).toEqual(['AddInput', 'SetInputName']);
        expect(porTitulo(tituloCarga('G:item', caminho))?.key).toBe(criado?.key);
      });

      it('arquivo que não abre, com o vMix respondendo: erro comum', async () => {
        falso.duracaoDe('/media/quebrado.mp4', null);
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 150, intervaloMs: 10, log: registrador });

        const erro = await adaptador.carregar('G:item', '/media/quebrado.mp4').catch((e: unknown) => e);

        expect(erro).toBeInstanceOf(Error);
        expect(erro).not.toBeInstanceOf(VmixSemResposta);
      });

      it('AddInput recusado (HTTP 500) e o input não aparece, com o estado respondendo: erro comum', async () => {
        falso.falhar('AddInput');
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

        const erro = await adaptador.carregar('G:item', '/media/a.mp4').catch((e: unknown) => e);

        expect(erro).not.toBeInstanceOf(VmixSemResposta);
        expect((erro as Error).message).toMatch(/AddInput/);
      });
    });

    it('carregar duas vezes a mesma chave e arquivo: a segunda adota a primeira (idempotente)', async () => {
      await adaptador.carregar('G:item', '/media/a.mp4');
      await adaptador.carregar('G:item', '/media/a.mp4');

      expect(nomes()).toEqual(['AddInput', 'SetInputName']);
    });

    it('arquivo que não abre: remove o input e rejeita', async () => {
      const caminho = '/media/quebrado.mp4';
      falso.duracaoDe(caminho, null);
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 300, intervaloMs: 10, log: registrador });

      await expect(adaptador.carregar('G:item', caminho)).rejects.toThrow(/quebrado\.mp4/);

      expect(nomes()).toEqual(['AddInput', 'RemoveInput']);
      expect(falso.inputs.map((i) => i.key)).toEqual(['k-rm', 'k-ct', 'k-ts', 'k-srt']);
      // Não ficou guardado: o corte para essa chave rejeita.
      await expect(
        adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow();
    });

    it('AddInput que o vMix recusa: rejeita com o erro do vMix, sem remover nem renomear nada', async () => {
      falso.falhar('AddInput');
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      await expect(adaptador.carregar('G:item', '/media/a.mp4')).rejects.toThrow(/AddInput/);

      expect(nomes()).toEqual(['AddInput']);
      expect(falso.inputs).toHaveLength(4);
    });

    it('AddInput aplicado mas com a resposta perdida (timeout): segue com o input que apareceu', async () => {
      let primeira = true;
      cliente.aposFuncao = (nome) => {
        if (nome === 'AddInput' && primeira) {
          primeira = false;
          throw new Error('vMix função AddInput: sem resposta em 2000 ms');
        }
      };

      await adaptador.carregar('G:item', '/media/a.mp4');

      expect(nomes()).toEqual(['AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:item', '/media/a.mp4'))).toBeDefined();
      expect(falso.inputs).toHaveLength(5);
    });

    it('falha ao renomear só vai para o log: o input segue valendo e é o que vai ao ar', async () => {
      falso.falhar('SetInputName');

      await expect(adaptador.carregar('G:item', '/media/a.mp4')).resolves.toBeUndefined();
      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0);

      expect(erros.join('\n')).toMatch(/SetInputName/);
      expect(nomes()).toEqual(['AddInput', 'SetInputName', 'Play', 'Cut']);
      expect(falso.ativo).toBe(falso.inputs.find((i) => i.title === 'a.mp4')?.number);
    });

    it('operador adiciona um input ao mesmo tempo: fica com o do arquivo e nunca mexe no do operador', async () => {
      cliente.aposFuncao = (nome) => {
        if (nome === 'AddInput') {
          falso.inputs.push(input({ key: 'k-operador', number: 50, title: 'Entrevista.mp4', duracaoMs: 90_000 }));
        }
      };

      await adaptador.carregar('G:item', '/media/programa.mp4');

      const operador = falso.inputs.find((i) => i.key === 'k-operador');
      expect(operador?.title).toBe('Entrevista.mp4');
      expect(falso.chamadas.filter((c) => c.params.Input === 'k-operador')).toEqual([]);
      expect(porTitulo(tituloCarga('G:item', '/media/programa.mp4'))).toBeDefined();
    });

    it('dois inputs novos que não dá para distinguir: rejeita e não mexe em nenhum', async () => {
      cliente.aposFuncao = (nome) => {
        if (nome === 'AddInput') {
          falso.inputs.push(input({ key: 'k-op1', number: 50, title: 'Outro.mp4', duracaoMs: 90_000 }));
          falso.inputs.push(input({ key: 'k-op2', number: 51, title: 'Mais outro.mp4', duracaoMs: 90_000 }));
          // O input do arquivo some (o operador o removeu): sobram só os dois do operador.
          falso.inputs = falso.inputs.filter((i) => i.title !== 'programa.mp4');
        }
      };
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      await expect(adaptador.carregar('G:item', '/media/programa.mp4')).rejects.toThrow();

      expect(nomes()).toEqual(['AddInput']);
      expect(falso.inputs.map((i) => i.key)).toEqual(expect.arrayContaining(['k-op1', 'k-op2']));
    });

    it('um único input novo que não tem o nome do arquivo nem é Video (do operador): rejeita e não mexe nele', async () => {
      cliente.aposFuncao = (nome) => {
        if (nome === 'AddInput') {
          // O arquivo não gerou input; no mesmo instante o operador criou uma cor.
          falso.inputs = falso.inputs.filter((i) => i.title !== 'programa.mp4');
          falso.inputs.push(input({ key: 'k-cor', number: 50, title: 'Fundo azul', type: 'Colour', duracaoMs: 0 }));
        }
      };
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      await expect(adaptador.carregar('G:item', '/media/programa.mp4')).rejects.toThrow();

      expect(nomes()).toEqual(['AddInput']);
      expect(falso.inputs.find((i) => i.key === 'k-cor')?.title).toBe('Fundo azul');
    });

    it('um único input novo do tipo Video com outro nome (sem o nome do arquivo): não é escolhido', async () => {
      cliente.aposFuncao = (nome) => {
        if (nome === 'AddInput') {
          const novo = falso.inputs.find((i) => i.title === 'programa.mp4');
          if (novo) novo.title = 'Programa (nome do vMix)';
        }
      };
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      await expect(adaptador.carregar('G:item', '/media/programa.mp4')).rejects.toThrow(/não apareceu/);

      expect(nomes()).toEqual(['AddInput']);
      expect(falso.inputs.find((i) => i.title === 'Programa (nome do vMix)')).toBeDefined();
    });

    describe('carga abandonada (o AddInput só chega ao vMix depois)', () => {
      beforeEach(() => {
        adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 150, intervaloMs: 10, log: registrador });
      });

      it('nomes diferentes: a carga seguinte fica só com o input do seu arquivo e não toca no da abandonada', async () => {
        falso.duracaoDe('/pasta2/b.mp4', 22_000);
        cliente.reterAddInput = true;
        await expect(adaptador.carregar('G:a', '/pasta1/a.mp4')).rejects.toThrow(/AddInput/);
        cliente.reterAddInput = false;
        // O AddInput de A chega antes do de B, e o de B só vale 60 ms depois: a primeira leitura de B só vê o input de A.
        cliente.efeitoAtrasadoMs = 60;

        await adaptador.carregar('G:b', '/pasta2/b.mp4');

        const deA = falso.inputs.find((i) => i.title === 'a.mp4');
        expect(deA).toBeDefined();
        expect(falso.chamadas.filter((c) => c.params.Input === deA?.key)).toEqual([]);
        expect(porTitulo(tituloCarga('G:b', '/pasta2/b.mp4'))?.duracaoMs).toBe(22_000);
        expect(erros.join('\n')).toMatch(/abandonada/);

        await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:b' }, { tipo: 'corte' }, 0);
        expect(falso.ativo).toBe(porTitulo(tituloCarga('G:b', '/pasta2/b.mp4'))?.number);
        await expect(
          adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:a' }, { tipo: 'corte' }, 0),
        ).rejects.toThrow(/G:a/);
      });

      it('mesmo nome em pastas diferentes: a carga seguinte rejeita e não renomeia nem põe no ar o input da abandonada', async () => {
        cliente.reterAddInput = true;
        await expect(adaptador.carregar('G:a', '/pasta1/abertura.mp4')).rejects.toThrow(/AddInput/);
        cliente.reterAddInput = false;
        cliente.efeitoAtrasadoMs = 60;

        await expect(adaptador.carregar('G:b', '/pasta2/abertura.mp4')).rejects.toThrow(/outra carga/);

        expect(nomes()).toEqual(['AddInput', 'AddInput']);
        expect(falso.inputs.filter((i) => i.title === 'abertura.mp4')).toHaveLength(2);
        expect(falso.inputs.filter((i) => i.title.startsWith('PO·'))).toEqual([]);
        expect(falso.ativo).toBe(1);
        await expect(
          adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:b' }, { tipo: 'corte' }, 0),
        ).rejects.toThrow(/G:b/);
      });

      it('só o input novo da abandonada (sem o da carga seguinte): nunca é escolhido', async () => {
        cliente.reterAddInput = true;
        await expect(adaptador.carregar('G:a', '/pasta1/abertura.mp4')).rejects.toThrow();
        cliente.reterAddInput = false;
        // A carga seguinte, do mesmo nome, não cria nada: o único input novo é o da abandonada.
        cliente.aposFuncao = (nome) => {
          if (nome === 'AddInput') falso.inputs = falso.inputs.filter((i) => i.key !== falso.inputs.at(-1)?.key);
        };

        await expect(adaptador.carregar('G:b', '/pasta2/abertura.mp4')).rejects.toThrow(/outra carga/);

        expect(nomes()).toEqual(['AddInput', 'AddInput']);
        expect(falso.inputs.filter((i) => i.title === 'abertura.mp4')).toHaveLength(1);
        expect(falso.inputs.filter((i) => i.title.startsWith('PO·'))).toEqual([]);
      });

      it('a lembrança expira: depois da janela, o mesmo nome carrega normalmente', async () => {
        adaptador = new AdaptadorVmix(cliente, FIXOS, {
          esperaCargaMs: 60,
          intervaloMs: 10,
          lembrarAbandonoMs: 150,
          log: registrador,
        });
        cliente.reterAddInput = true;
        await expect(adaptador.carregar('G:a', '/pasta1/abertura.mp4')).rejects.toThrow();
        cliente.reterAddInput = false;
        cliente.retidos.length = 0; // o pedido da abandonada se perdeu de vez
        await expect(adaptador.carregar('G:b', '/pasta2/abertura.mp4')).rejects.toThrow(/outra carga/);

        await new Promise((r) => setTimeout(r, 250));
        await expect(adaptador.carregar('G:c', '/pasta3/abertura.mp4')).resolves.toBeUndefined();

        expect(porTitulo(tituloCarga('G:c', '/pasta3/abertura.mp4'))).toBeDefined();
      });
    });

    it('estado do vMix que falha durante a espera: continua tentando até o limite', async () => {
      let leituras = 0;
      const original = cliente.estado.bind(cliente);
      jest.spyOn(cliente, 'estado').mockImplementation(async () => {
        leituras += 1;
        // A leitura de antes do AddInput (1) e a primeira da espera (2) funcionam; a terceira falha.
        if (leituras === 3) throw new Error('vMix estado: sem resposta em 2000 ms');
        return original();
      });
      // A leitura 2 acontece logo depois do AddInput; para a falha cair na espera, o input demora a abrir.
      falso.duracaoDe('/media/a.mp4', null);
      const carga = adaptador.carregar('G:item', '/media/a.mp4');
      setTimeout(() => {
        const lento = falso.inputs.find((i) => i.title === 'a.mp4');
        if (lento) lento.duracaoMs = 30_000;
      }, 120);

      await carga;

      expect(leituras).toBeGreaterThan(3);
      expect(porTitulo(tituloCarga('G:item', '/media/a.mp4'))?.duracaoMs).toBe(30_000);
    });

    it('serializa: duas cargas sem await, de arquivos diferentes, cada chave fica com o input do seu arquivo', async () => {
      falso.duracaoDe('/media/a.mp4', 11_000);
      falso.duracaoDe('/media/b.mp4', 22_000);
      falso.travar(30);

      await Promise.all([adaptador.carregar('G:a', '/media/a.mp4'), adaptador.carregar('G:b', '/media/b.mp4')]);
      falso.travar(0);

      expect(nomes()).toEqual(['AddInput', 'SetInputName', 'AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:a', '/media/a.mp4'))?.duracaoMs).toBe(11_000);
      expect(porTitulo(tituloCarga('G:b', '/media/b.mp4'))?.duracaoMs).toBe(22_000);

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:b' }, { tipo: 'corte' }, 0);
      expect(falso.ativo).toBe(porTitulo(tituloCarga('G:b', '/media/b.mp4'))?.number);
    });

    it('uma carga que falha não trava a fila: a seguinte roda', async () => {
      falso.duracaoDe('/media/quebrado.mp4', null);
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      const [primeira, segunda] = await Promise.allSettled([
        adaptador.carregar('G:ruim', '/media/quebrado.mp4'),
        adaptador.carregar('G:boa', '/media/boa.mp4'),
      ]);

      expect(primeira.status).toBe('rejected');
      expect(segunda.status).toBe('fulfilled');
      expect(porTitulo(tituloCarga('G:boa', '/media/boa.mp4'))).toBeDefined();
    });
  });

  describe('descarregar', () => {
    it('remove o input guardado da chave e nenhum outro', async () => {
      await adaptador.carregar('G:a', '/media/a.mp4');
      await adaptador.carregar('G:b', '/media/b.mp4');
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toHaveLength(1);
      expect(falso.chamadas[0].nome).toBe('RemoveInput');
      expect(porTitulo(tituloCarga('G:a', '/media/a.mp4'))).toBeUndefined();
      expect(porTitulo(tituloCarga('G:b', '/media/b.mp4'))).toBeDefined();
      expect(falso.inputs.map((i) => i.key)).toEqual(expect.arrayContaining(['k-rm', 'k-ct', 'k-ts', 'k-srt']));
    });

    it('chave que o adaptador não conhece (serviço reiniciado): remove o PO·<chave>· pelo título', async () => {
      falso.inputs.push(input({ key: 'k-po', number: 7, title: tituloCarga('G:a', '/media/a.mp4') }));
      falso.inputs.push(input({ key: 'k-po10', number: 8, title: tituloCarga('G:a10', '/media/a.mp4') }));

      await adaptador.descarregar('G:a');

      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([['RemoveInput', 'k-po']]);
      expect(falso.inputs.find((i) => i.key === 'k-po10')).toBeDefined();
    });

    it('nada a fazer: resolve sem chamar função', async () => {
      await expect(adaptador.descarregar('G:que-nao-existe')).resolves.toBeUndefined();

      expect(falso.chamadas).toEqual([]);
    });

    it('nunca remove input sem o prefixo PO·, mesmo com a chave no título', async () => {
      falso.inputs.push(input({ key: 'k-op', number: 7, title: 'G:a' }));
      falso.inputs.push(input({ key: 'k-op2', number: 8, title: 'po·G:a·32be6d5a' }));
      falso.inputs.push(input({ key: 'k-op3', number: 9, title: 'PO·G:a·naoehhash' }));

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
    });

    it('input adotado que o operador renomeou para fora de PO·: deixa de ser do playout e não é removido', async () => {
      falso.inputs.push(input({ key: 'k-po', number: 7, title: tituloCarga('G:a', '/media/a.mp4'), duracaoMs: 60_000 }));
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.inputs.find((i) => i.key === 'k-po')!.title = 'Abertura do operador';

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
      expect(falso.inputs.find((i) => i.key === 'k-po')).toBeDefined();
    });

    it('input que a instância criou e o operador renomeou depois para fora de PO·: não é removido', async () => {
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.inputs.find((i) => i.title === tituloCarga('G:a', '/media/a.mp4'))!.title = 'Abertura do operador';
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
      expect(falso.inputs.find((i) => i.title === 'Abertura do operador')).toBeDefined();
    });

    it('rename que falhou e o operador renomeou o input depois: não é removido', async () => {
      falso.falhar('SetInputName');
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.inputs.find((i) => i.title === 'a.mp4')!.title = 'Abertura do operador';
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
      expect(falso.inputs.find((i) => i.title === 'Abertura do operador')).toBeDefined();
    });

    it('nunca remove o input que está no programa', async () => {
      await adaptador.carregar('G:a', '/media/a.mp4');
      const dele = porTitulo(tituloCarga('G:a', '/media/a.mp4'));
      falso.ativo = dele?.number ?? null;
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
      expect(porTitulo(tituloCarga('G:a', '/media/a.mp4'))).toBeDefined();
      expect(erros.join('\n')).toMatch(/programa/);
    });

    it('input que o adaptador criou e não conseguiu renomear também é removido (é dele)', async () => {
      falso.falhar('SetInputName');
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.falhar('SetInputName', false);
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(nomes()).toEqual(['RemoveInput']);
      expect(falso.inputs.find((i) => i.title === 'a.mp4')).toBeUndefined();
    });

    it('com o programa desconhecido (XML sem <active>): não remove nada', async () => {
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.ativo = null;
      falso.chamadas.length = 0;

      await adaptador.descarregar('G:a');

      expect(falso.chamadas).toEqual([]);
    });

    it('vMix que falha: rejeita (o motor ignora o erro e o input fica no vMix)', async () => {
      await adaptador.carregar('G:a', '/media/a.mp4');
      falso.falhar('RemoveInput');

      await expect(adaptador.descarregar('G:a')).rejects.toThrow(/RemoveInput/);
    });
  });

  describe('colocarNoAr', () => {
    it('gravado na posição: SetPosition, Play e Cut nessa ordem', async () => {
      await adaptador.carregar('G:item', '/media/a.mp4');
      const key = porTitulo(tituloCarga('G:item', '/media/a.mp4'))?.key;
      falso.chamadas.length = 0;

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 754_321);

      expect(falso.chamadas.map((c) => [c.nome, c.params])).toEqual([
        ['SetPosition', { Input: key, Value: '754321' }],
        ['Play', { Input: key }],
        ['Cut', { Input: key }],
      ]);
      expect(falso.inputs.find((i) => i.key === key)).toMatchObject({ posicaoMs: 754_321, state: 'Running' });
    });

    it('gravado do início (posição 0): sem SetPosition, só Play e Cut', async () => {
      await adaptador.carregar('G:item', '/media/a.mp4');
      falso.chamadas.length = 0;

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0);

      expect(nomes()).toEqual(['Play', 'Cut']);
    });

    it('fade usa Duration; stinger 2 usa Stinger2', async () => {
      await adaptador.carregar('G:item', '/media/a.mp4');
      const key = porTitulo(tituloCarga('G:item', '/media/a.mp4'))?.key;
      falso.chamadas.length = 0;

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'fade', duracaoMs: 750 }, 0);
      falso.ativo = 1; // volta para a Rede Minas, para o próximo corte ser uma transição de verdade
      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'stinger', numero: 2 }, 0);

      expect(falso.chamadas.map((c) => [c.nome, c.params])).toEqual([
        ['Play', { Input: key }],
        ['Fade', { Input: key, Duration: '750' }],
        ['Play', { Input: key }],
        ['Stinger2', { Input: key }],
      ]);
    });

    it('contingência dá Play antes do corte; Rede Minas e tela só cortam', async () => {
      falso.ativo = 3;
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0);
      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
        ['Play', 'k-ct'],
        ['Cut', 'k-ct'],
      ]);

      falso.chamadas.length = 0;
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'redeMinas' }, { tipo: 'corte' }, 0);
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0);
      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
        ['Cut', 'k-rm'],
        ['Cut', 'k-ts'],
      ]);
    });

    it('contingência numa lista do vMix, escrita pelo nome: achada com qualquer arquivo da vez no título', async () => {
      const lista = { ...CONTINGENCIA, type: 'VideoList', title: 'CONTINGENCIA - Vinheta 1.mp4', shortTitle: 'CONTINGENCIA' };
      falso.inputs = [{ ...REDE_MINAS }, lista, { ...TELA }, { ...SRT }];
      const pelaLista = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'CONTINGENCIA' }, { log: registrador });
      falso.ativo = 3;

      await pelaLista.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0);
      expect(falso.ativo).toBe(2);

      // A lista passou para o próximo arquivo: o título mudou, o nome não.
      lista.title = 'CONTINGENCIA - Vinheta 2.mp4';
      falso.ativo = 3;
      falso.chamadas.length = 0;
      await pelaLista.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0);
      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
        ['Play', 'k-ct'],
        ['Cut', 'k-ct'],
      ]);
    });

    it('srt: só a transição, pelo título ou número do input', async () => {
      await adaptador.colocarNoAr({ tipo: 'srt', input: 'srt 5000' }, { tipo: 'fade', duracaoMs: 500 }, 0);

      expect(falso.chamadas.map((c) => [c.nome, c.params])).toEqual([
        ['Fade', { Input: 'k-srt', Duration: '500' }],
      ]);
      expect(falso.ativo).toBe(19);
    });

    it('input que não existe: rejeita sem transição', async () => {
      await expect(
        adaptador.colocarNoAr({ tipo: 'srt', input: 'SRT-que-nao-existe' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow(/SRT-que-nao-existe/);

      const sumida = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'k-sumida' }, { log: registrador });
      await expect(sumida.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0)).rejects.toThrow(
        /contingencia/,
      );

      // Chave nunca carregada.
      await expect(
        adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:nunca' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow(/G:nunca/);

      expect(falso.chamadas).toEqual([]);
      expect(falso.ativo).toBe(1);
    });

    it('carregado que o operador removeu do vMix: rejeita sem transição e sem Play', async () => {
      await adaptador.carregar('G:item', '/media/a.mp4');
      falso.inputs = falso.inputs.filter((i) => !i.title.startsWith('PO·'));
      falso.chamadas.length = 0;

      await expect(
        adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 5_000),
      ).rejects.toThrow(/G:item/);

      expect(falso.chamadas).toEqual([]);
    });

    it('vMix que falha no corte: rejeita', async () => {
      falso.falhar('Cut');

      await expect(
        adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow(/Cut/);
    });

    // Revisão final, M2: o atraso do corte se lê pelo log (hora com milissegundos).
    describe('log de cada comando de fonte', () => {
      it('comando aceito: uma linha info com o input, a transição e (arquivo) a posição', async () => {
        await adaptador.carregar('G:item', '/media/a.mp4');
        const po = porTitulo(tituloCarga('G:item', '/media/a.mp4'));
        infos.length = 0;

        await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 754_321);
        await adaptador.colocarNoAr({ tipo: 'srt', input: 'k-srt' }, { tipo: 'fade', duracaoMs: 500 }, 0);
        await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'stinger', numero: 2 }, 0);
        falso.ativo = 1;
        await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'fade', duracaoMs: 3000 }, 0);

        expect(infos).toEqual([
          `vMix: no ar ${po?.number} "${po?.title}" (corte, posição 0:12:34.321)`,
          'vMix: no ar 19 "SRT  5000" (fade de 500 ms)',
          'vMix: no ar 3 "Tela de Segurança" (stinger 2)',
          `vMix: no ar ${po?.number} "${po?.title}" (fade de 3000 ms, posição 0:00:00.000)`,
        ]);
      });

      it('input que já estava no programa: a linha diz que não houve nova transição', async () => {
        falso.ativo = 2;

        await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0);

        expect(infos).toEqual(['vMix: 2 "Contingência" já estava no programa (sem nova transição)']);
      });

      it('comando que falha não vai para o log como aceito', async () => {
        falso.falhar('Cut');

        await expect(
          adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0),
        ).rejects.toThrow();

        expect(infos).toEqual([]);
      });
    });

    describe('VmixSemResposta (I1)', () => {
      it('leitura do estado sem resposta: VmixSemResposta, sem nenhuma função', async () => {
        const curto = new ClienteComGancho({ url, timeoutMs: 80 });
        adaptador = new AdaptadorVmix(curto, FIXOS, { log: registrador });
        falso.travar(1000);

        await expect(
          adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0),
        ).rejects.toBeInstanceOf(VmixSemResposta);
        falso.travar(0);

        expect(falso.chamadas).toEqual([]);
      });

      it('transição que dá HTTP 500 ou timeout: VmixSemResposta', async () => {
        falso.falhar('Cut');
        await expect(
          adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0),
        ).rejects.toBeInstanceOf(VmixSemResposta);

        falso.falhar('Cut', false);
        const curto = new ClienteComGancho({ url, timeoutMs: 80 });
        curto.aposFuncao = (nome) => {
          if (nome === 'Play') falso.travar(1000); // o vMix trava entre o Play e o corte
        };
        adaptador = new AdaptadorVmix(curto, FIXOS, { log: registrador });
        await expect(
          adaptador.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0),
        ).rejects.toBeInstanceOf(VmixSemResposta);
        falso.travar(0);
      });

      it('input que não existe e arquivo não carregado: erro comum (não é o vMix sem resposta)', async () => {
        const semInput = await adaptador
          .colocarNoAr({ tipo: 'srt', input: 'SRT-que-nao-existe' }, { tipo: 'corte' }, 0)
          .catch((e: unknown) => e);
        const naoCarregado = await adaptador
          .colocarNoAr({ tipo: 'carregado', chave: 'G:nunca' }, { tipo: 'corte' }, 0)
          .catch((e: unknown) => e);

        for (const erro of [semInput, naoCarregado]) {
          expect(erro).toBeInstanceOf(Error);
          expect(erro).not.toBeInstanceOf(VmixSemResposta);
        }
      });
    });

    it('contingência que já está no programa: só Play, sem Cut (reenvio do executor)', async () => {
      falso.ativo = 2;

      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'corte' }, 0);
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'contingencia' }, { tipo: 'fade', duracaoMs: 500 }, 0);

      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([
        ['Play', 'k-ct'],
        ['Play', 'k-ct'],
      ]);
      expect(falso.ativo).toBe(2);
    });

    it('Rede Minas, tela e SRT que já estão no programa: nenhuma função', async () => {
      falso.ativo = 1;
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'redeMinas' }, { tipo: 'corte' }, 0);
      falso.ativo = 3;
      await adaptador.colocarNoAr({ tipo: 'fixo', papel: 'telaSeguranca' }, { tipo: 'corte' }, 0);
      falso.ativo = 19;
      await adaptador.colocarNoAr({ tipo: 'srt', input: 'k-srt' }, { tipo: 'corte' }, 0);

      expect(falso.chamadas).toEqual([]);
    });

    it('input adotado que já está no programa, com posição > 0: sem SetPosition e sem transição, só Play', async () => {
      const caminho = '/media/a.mp4';
      falso.inputs.push(
        input({
          key: 'k-po',
          number: 7,
          title: tituloCarga('G:item', caminho),
          state: 'Running',
          posicaoMs: 600_000,
          duracaoMs: 1_800_000,
        }),
      );
      falso.ativo = 7;
      await adaptador.carregar('G:item', caminho);

      await adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 605_000);

      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([['Play', 'k-po']]);
      expect(falso.inputs.find((i) => i.key === 'k-po')?.posicaoMs).toBe(600_000);
      expect(falso.ativo).toBe(7);
    });
  });

  describe('videoDaContingencia', () => {
    const lista = {
      ...CONTINGENCIA,
      type: 'VideoList',
      title: 'CONTINGENCIA - Vinheta 1.mp4',
      shortTitle: 'CONTINGENCIA',
      state: 'Running',
      posicaoMs: 12_000,
      duracaoMs: 30_000,
    };

    it('usa a referência `contingencia` da configuração: a lista achada pelo nome, com o arquivo da vez no título', async () => {
      falso.inputs = [{ ...REDE_MINAS }, { ...lista }, { ...TELA }, { ...SRT }];
      falso.ativo = 2;
      const pelaLista = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'CONTINGENCIA' }, { log: registrador });

      const leitura = pelaLista.videoDaContingencia(await cliente.estado(), 100_000);

      expect(leitura).toEqual({ tipo: 'video', inicio: 88_000, fim: 118_000 });
    });

    it('lista fora do programa: fora do programa', async () => {
      falso.inputs = [{ ...REDE_MINAS }, { ...lista }, { ...TELA }, { ...SRT }];
      falso.ativo = 1;
      const pelaLista = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'CONTINGENCIA' }, { log: registrador });

      expect(pelaLista.videoDaContingencia(await cliente.estado(), 100_000)).toEqual({ tipo: 'foraDoPrograma' });
    });

    it('é a referência da configuração que decide: com a lista no programa, a key de outro input dá fora do programa', async () => {
      falso.inputs = [{ ...REDE_MINAS }, { ...lista }, { ...TELA }, { ...SRT }];
      falso.ativo = 2;
      const pelaKey = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'k-ct' }, { log: registrador });
      const daTela = new AdaptadorVmix(cliente, { ...FIXOS, contingencia: 'k-ts' }, { log: registrador });
      const estado = await cliente.estado();

      expect(pelaKey.videoDaContingencia(estado, 100_000)).toMatchObject({ tipo: 'video' });
      expect(daTela.videoDaContingencia(estado, 100_000)).toEqual({ tipo: 'foraDoPrograma' });
    });
  });

  describe('gravação', () => {
    it('gravação idempotente', async () => {
      falso.gravando = true;
      await adaptador.iniciarGravacao();
      expect(nomes()).not.toContain('StartRecording');

      falso.gravando = false;
      await adaptador.pararGravacao();
      expect(nomes()).not.toContain('StopRecording');
      expect(falso.chamadas).toEqual([]);
    });

    it('inicia quando parado e para quando gravando', async () => {
      await adaptador.iniciarGravacao();
      expect(nomes()).toEqual(['StartRecording']);
      expect(falso.gravando).toBe(true);

      await adaptador.pararGravacao();
      expect(nomes()).toEqual(['StartRecording', 'StopRecording']);
      expect(falso.gravando).toBe(false);
    });

    // S5: depois que o StopRecording responde, o <recording> continua True por ~60 ms; dois itens seguidos com
    // gravação fazem parar e iniciar na hora, e o segundo item não podia ficar sem gravar.
    it('logo depois de parar, inicia mesmo com o vMix ainda dizendo que grava', async () => {
      falso.gravando = true;
      falso.aoReceber = (nome) => (nome === 'StopRecording' ? 200 : undefined); // aceita, mas o estado ainda não mudou

      await adaptador.pararGravacao();
      await adaptador.iniciarGravacao();

      expect(nomes()).toEqual(['StopRecording', 'StartRecording']);
    });

    // S5: depois do StartRecording, o <recording> fica False por ~0,1 s.
    it('logo depois de iniciar, para mesmo com o vMix ainda dizendo que não grava', async () => {
      falso.aoReceber = (nome) => (nome === 'StartRecording' ? 200 : undefined);

      await adaptador.iniciarGravacao();
      await adaptador.pararGravacao();

      expect(nomes()).toEqual(['StartRecording', 'StopRecording']);
    });

    it('passado o tempo do atraso do vMix, volta a conferir o estado', async () => {
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 1000, intervaloMs: 10, atrasoGravacaoMs: 50, log: registrador });
      falso.gravando = true;
      falso.aoReceber = (nome) => (nome === 'StopRecording' ? 200 : undefined); // o vMix ainda diz que grava

      await adaptador.pararGravacao();
      await new Promise((r) => setTimeout(r, 80));
      await adaptador.iniciarGravacao();

      expect(nomes()).toEqual(['StopRecording']);
    });

    it('repetir o mesmo pedido continua conferindo o estado', async () => {
      await adaptador.iniciarGravacao();
      await adaptador.iniciarGravacao();
      await adaptador.pararGravacao();
      await adaptador.pararGravacao();

      expect(nomes()).toEqual(['StartRecording', 'StopRecording']);
    });
  });

  describe('removerOrfaos', () => {
    it('removerOrfaos: só PO· de fora desta instância, nunca o que está no programa, nunca sem PO·', async () => {
      await adaptador.carregar('G:meu', '/media/meu.mp4');
      const adotado = tituloCarga('G:adotado', '/media/adotado.mp4');
      const orfao = tituloCarga('G:velho', '/media/velho.mp4');
      const orfaoNoAr = tituloCarga('G:noar', '/media/noar.mp4');
      falso.inputs.push(
        input({ key: 'k-adotado', number: 30, title: adotado, duracaoMs: 60_000 }),
        input({ key: 'k-orfao', number: 31, title: orfao, duracaoMs: 60_000 }),
        input({ key: 'k-noar', number: 32, title: orfaoNoAr, duracaoMs: 60_000 }),
        input({ key: 'k-operador', number: 33, title: 'Entrevista.mp4', duracaoMs: 60_000 }),
        input({ key: 'k-minusculo', number: 34, title: 'po·G:x·32be6d5a', duracaoMs: 60_000 }),
        input({ key: 'k-semponto', number: 35, title: 'PO G:x', duracaoMs: 60_000 }),
      );
      falso.ativo = 32;
      await adaptador.carregar('G:adotado', '/media/adotado.mp4');
      falso.chamadas.length = 0;

      const removidos = await adaptador.removerOrfaos();

      expect(removidos).toEqual([orfao]);
      expect(falso.chamadas.map((c) => [c.nome, c.params.Input])).toEqual([['RemoveInput', 'k-orfao']]);
      expect(falso.inputs.map((i) => i.key)).toEqual(
        expect.arrayContaining(['k-rm', 'k-ct', 'k-ts', 'k-srt', 'k-adotado', 'k-noar', 'k-operador', 'k-minusculo', 'k-semponto']),
      );
      expect(porTitulo(tituloCarga('G:meu', '/media/meu.mp4'))).toBeDefined();
      expect(falso.ativo).toBe(32);
    });

    it('sem órfãos: devolve lista vazia e não chama função', async () => {
      await expect(adaptador.removerOrfaos()).resolves.toEqual([]);

      expect(falso.chamadas).toEqual([]);
    });

    it('com o programa desconhecido (XML sem <active>): não remove nada', async () => {
      falso.inputs.push(input({ key: 'k-orfao', number: 31, title: tituloCarga('G:velho', '/media/velho.mp4') }));
      falso.ativo = null;

      await expect(adaptador.removerOrfaos()).resolves.toEqual([]);

      expect(falso.chamadas).toEqual([]);
    });

    it('uma remoção que falha vai para o log e as outras seguem', async () => {
      const a = tituloCarga('G:a', '/media/a.mp4');
      const b = tituloCarga('G:b', '/media/b.mp4');
      falso.inputs.push(input({ key: 'k-a', number: 31, title: a }), input({ key: 'k-b', number: 32, title: b }));
      let primeira = true;
      cliente.aposFuncao = (nome) => {
        if (nome === 'RemoveInput' && primeira) {
          primeira = false;
          throw new Error('vMix função RemoveInput: sem resposta em 2000 ms');
        }
      };

      const removidos = await adaptador.removerOrfaos();

      // A primeira chegou ao vMix (o efeito vale na chegada), mas a resposta se perdeu; só a segunda conta como removida.
      expect(removidos).toEqual([b]);
      expect(erros.join('\n')).toMatch(/RemoveInput/);
      expect(falso.inputs.find((i) => i.key === 'k-b')).toBeUndefined();
    });
  });

  // O runtime chama depois de reabrir o vMix: os inputs `PO·` sumiram, e nada do que o adaptador lembra vale mais.
  describe('esquecerInputs', () => {
    const caminho = '/media/a.mp4';

    it('depois dele, carregar de uma chave já carregada manda AddInput de novo (o vMix reaberto não tem o input)', async () => {
      await adaptador.carregar('G:item', caminho);
      const velho = porTitulo(tituloCarga('G:item', caminho));
      falso.inputs = falso.inputs.filter((i) => i.key !== velho?.key); // o vMix reabriu sem os PO·
      falso.chamadas.length = 0;

      await adaptador.esquecerInputs();
      await adaptador.carregar('G:item', caminho);

      expect(nomes()).toEqual(['AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:item', caminho))).toBeDefined();
    });

    it('esquece as chaves guardadas: colocar no ar rejeita sem tocar no vMix, e o PO· que ficou vira órfão', async () => {
      await adaptador.carregar('G:item', caminho);
      const titulo = tituloCarga('G:item', caminho);
      await expect(adaptador.removerOrfaos()).resolves.toEqual([]); // enquanto lembra, o input é dele
      falso.chamadas.length = 0;

      await adaptador.esquecerInputs();

      await expect(
        adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow(/G:item: arquivo não carregado/);
      expect(falso.chamadas).toEqual([]);
      await expect(adaptador.removerOrfaos()).resolves.toEqual([titulo]);
    });

    it('não mexe no vMix: esquecer não manda função nenhuma nem lê o estado', async () => {
      await adaptador.carregar('G:item', caminho);
      falso.chamadas.length = 0;
      const leituras = falso.leiturasDeEstado;

      await adaptador.esquecerInputs();

      expect(falso.chamadas).toEqual([]);
      expect(falso.leiturasDeEstado).toBe(leituras);
    });

    it('esquece os inputs que o adaptador criou (a memória do que é dele)', async () => {
      // Só se vê por dentro: com a chave esquecida junto, nada de fora distingue esta memória das outras.
      const dentro = adaptador as unknown as { proprios: Map<string, string> };
      await adaptador.carregar('G:item', caminho);
      expect(dentro.proprios.size).toBe(1);

      await adaptador.esquecerInputs();

      expect(dentro.proprios.size).toBe(0);
    });

    it('esquece o AddInput sem resposta: a carga seguinte não adota o input que sobrou, manda outro AddInput', async () => {
      travarDepoisDaLeitura(1); // a leitura de antes do AddInput responde; o AddInput já não
      await expect(adaptador.carregar('G:item', caminho)).rejects.toBeInstanceOf(VmixSemResposta);
      const tardio = falso.inputs.find((i) => i.title === 'a.mp4'); // o vMix executou o AddInput sem responder
      expect(tardio).toBeDefined();
      falso.travar(0);

      await adaptador.esquecerInputs();
      await adaptador.carregar('G:item', caminho);

      expect(nomes()).toEqual(['AddInput', 'AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:item', caminho))?.key).not.toBe(tardio?.key);
      expect(falso.chamadas.filter((c) => c.params.Input === tardio?.key)).toEqual([]);
    });

    it('esquece o input que travou enquanto abria: a carga seguinte não o retoma, manda outro AddInput', async () => {
      const lento = '/media/lento.mp4';
      falso.duracaoDe(lento, null); // nasce com duração 0, abrindo
      travarDepoisDaLeitura(2); // a leitura que vê o input novo responde; as da espera pela duração, não
      await expect(adaptador.carregar('G:item', lento)).rejects.toBeInstanceOf(VmixSemResposta);
      const criado = falso.inputs.find((i) => i.title === 'lento.mp4');
      expect(criado).toBeDefined();
      falso.travar(0);
      criado!.duracaoMs = 60_000;
      falso.duracaoDe(lento, 60_000);

      await adaptador.esquecerInputs();
      await adaptador.carregar('G:item', lento);

      expect(nomes()).toEqual(['AddInput', 'AddInput', 'SetInputName']);
      expect(porTitulo(tituloCarga('G:item', lento))?.key).not.toBe(criado?.key);
    });

    it('esquece as cargas abandonadas: o mesmo nome de outra pasta carrega, sem a dúvida sobre o input novo', async () => {
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 150, intervaloMs: 10, log: registrador });
      cliente.reterAddInput = true;
      await expect(adaptador.carregar('G:a', '/pasta1/abertura.mp4')).rejects.toThrow(/AddInput/);
      cliente.reterAddInput = false;
      cliente.retidos.length = 0; // o pedido da abandonada se perdeu: o vMix foi reaberto

      await adaptador.esquecerInputs();

      await expect(adaptador.carregar('G:b', '/pasta2/abertura.mp4')).resolves.toBeUndefined();
      expect(porTitulo(tituloCarga('G:b', '/pasta2/abertura.mp4'))).toBeDefined();
    });

    it('esquece o último pedido de gravação: logo depois de iniciar, parar volta a conferir o estado', async () => {
      falso.aoReceber = (nome) => (nome === 'StartRecording' ? 200 : undefined); // aceita, mas o estado não muda
      await adaptador.iniciarGravacao();

      await adaptador.esquecerInputs();
      await adaptador.pararGravacao();

      expect(nomes()).toEqual(['StartRecording']);
    });

    it('com uma carga em andamento, só esvazia depois dela (e a chave que ela guardou também é esquecida)', async () => {
      falso.travar(30);
      const ordem: string[] = [];

      const carga = adaptador.carregar('G:item', caminho).then(() => ordem.push('carga'));
      const esquecida = adaptador.esquecerInputs().then(() => ordem.push('esquecer'));
      await Promise.all([carga, esquecida]);
      falso.travar(0);

      expect(ordem).toEqual(['carga', 'esquecer']);
      expect(porTitulo(tituloCarga('G:item', caminho))).toBeDefined();
      await expect(
        adaptador.colocarNoAr({ tipo: 'carregado', chave: 'G:item' }, { tipo: 'corte' }, 0),
      ).rejects.toThrow(/arquivo não carregado/);
    });

    it('uma carga que falhou antes não impede: a fila segue e ele resolve', async () => {
      falso.duracaoDe('/media/quebrado.mp4', null);
      adaptador = new AdaptadorVmix(cliente, FIXOS, { esperaCargaMs: 100, intervaloMs: 10, log: registrador });

      const [carga, esquecer] = await Promise.allSettled([
        adaptador.carregar('G:ruim', '/media/quebrado.mp4'),
        adaptador.esquecerInputs(),
      ]);

      expect(carga.status).toBe('rejected');
      expect(esquecer.status).toBe('fulfilled');
    });
  });
});

/**
 * Revisão final, I1, pelo caminho real: `Motor` (executor) → `AdaptadorVmix` → `ClienteVmix` → vMix falso em HTTP. Os
 * ticks recebem a hora da grade; o adaptador espera em tempo real (timeout de 80 ms, espera de carga de 300 ms).
 */
describe('AdaptadorVmix com o motor: vMix fora atravessando um fixo', () => {
  let falso: VmixHttpFalso;
  let adaptador: AdaptadorVmix;
  let motor: Motor;
  let avisos: AvisosFalsos;
  let keyDeG: string | undefined;
  const titulo = (id: string): string => tituloCarga(`${id}:item`, `C:/videos/${id}.mp4`);
  const doItem = (id: string): InputVmix | undefined => falso.inputs.find((i) => i.title === titulo(id));
  /** Espera (tempo real) a pré-carga, que o motor não espera, aparecer renomeada no vMix. */
  async function carregado(id: string): Promise<void> {
    for (let i = 0; i < 200 && !doItem(id); i++) await new Promise((r) => setTimeout(r, 10));
    expect(doItem(id)).toBeDefined();
  }

  beforeEach(async () => {
    falso = new VmixHttpFalso();
    const url = await falso.iniciar();
    falso.inputs = [{ ...REDE_MINAS }, { ...CONTINGENCIA }, { ...TELA }];
    falso.ativo = 1;
    const log: Registrador = { info: () => undefined, erro: () => undefined };
    adaptador = new AdaptadorVmix(new ClienteVmix({ url, timeoutMs: 80 }), FIXOS, {
      esperaCargaMs: 300,
      intervaloMs: 10,
      log,
    });
    avisos = new AvisosFalsos();
    motor = new Motor(grade([gravado('G', 45, '12:00'), gravado('H', 30, '12:45'), gravado('I', 10)]), {
      vmix: adaptador,
      gc: new GcFalso(),
      avisos,
    });
    await motor.tick(h('11:58'));
    await carregado('G');
    await motor.tick(h('12:00'));
    await motor.tick(h('12:43'));
    await carregado('H');
    keyDeG = doItem('G')?.key;
    expect(falso.ativo).toBe(doItem('G')?.number);
  });

  afterEach(async () => {
    await falso.parar();
  });

  it('vMix travado de 12:44:55 a 12:45:25: H não falha e entra às 12:45:25, na posição do relógio', async () => {
    falso.travar(10_000);
    for (const hora of ['12:44:55', '12:45', '12:45:05', '12:45:10', '12:45:15', '12:45:20']) await motor.tick(h(hora));
    // Na travada nenhuma função chegou a sair: cada tick parou na leitura do estado, sem resposta.
    expect(falso.chamadas.filter((c) => c.nome !== 'AddInput' && c.nome !== 'SetInputName').map((c) => c.nome)).toEqual([
      'Play',
      'Cut',
    ]);
    falso.travar(0);
    falso.chamadas.length = 0;

    await motor.tick(h('12:45:25'));

    const hInput = doItem('H');
    expect(falso.chamadas.map((c) => [c.nome, c.params.Input, c.params.Value])).toEqual([
      // A contingência que a camada de segurança vinha tentando desde 12:45:10 entra antes, no mesmo tick.
      ['Play', 'k-ct', undefined],
      ['Cut', 'k-ct', undefined],
      ['SetPosition', hInput?.key, '25000'],
      ['Play', hInput?.key, undefined],
      ['Cut', hInput?.key, undefined],
      ['RemoveInput', keyDeG, undefined], // G saiu do ar: descarregado no mesmo tick
    ]);
    expect(falso.ativo).toBe(hInput?.number);
    expect(motor.fatos()).toEqual([]);
    expect(motor.encerrado(h('12:46'))).toBe(false);
    expect(motor.linha().janelas.map((j) => `${j.itemId} ${j.desfecho}`)).toEqual(['G ok', 'H ok', 'I ok']);
    expect(avisos.avisos).toEqual([]);
  });

  it('input de H que de fato não existe (apagado do vMix): contingência, e H falha depois de 10 s como antes', async () => {
    falso.inputs = falso.inputs.filter((i) => i.title !== titulo('H'));
    for (let t = h('12:45'); t <= h('12:45:10'); t += 1000) await motor.tick(t);

    expect(motor.fatos()).toEqual([{ tipo: 'arquivoFalhou', itemId: 'H', alvo: 'item', caminho: 'C:/videos/H.mp4', em: h('12:45:10') }]);
    expect(falso.chamadas.filter((c) => c.nome === 'Cut').map((c) => c.params.Input)).toEqual([keyDeG, 'k-ct']);
    // A grade segue: I sobe para o lugar de H (carrega e entra), em vez de a grade acabar.
    await motor.tick(h('12:45:11'));
    await motor.tick(h('12:45:12'));
    expect(falso.ativo).toBe(doItem('I')?.number);
  });
});

/**
 * Correções do Plano 2 (N1, N2), pelo caminho real: o vMix que responde a umas chamadas e não a outras. A grade é a
 * das sondas da revisão final: G no ar desde 12:00, H fixo às 12:45, I em seguida. O `VmixHttpFalso` só falha em
 * chamadas sobre H: o `Function=Play` do input de H responde HTTP 500 (o vMix no ar, mas sem tocar H), ou o
 * `AddInput` de H cria o input e deixa o vMix sem responder por um instante (na pré-carga ou no horário de H); o resto
 * responde normalmente.
 */
describe('AdaptadorVmix com o motor: vMix meio fora do ar', () => {
  let falso: VmixHttpFalso;
  let motor: Motor;
  let avisos: AvisosFalsos;
  let keyDeG: string | undefined;
  let numeroDeG: number | undefined;
  /** `travar(0)` agendados pelo teste (o vMix que volta sozinho). */
  let travas: NodeJS.Timeout[];
  const titulo = (id: string): string => tituloCarga(`${id}:item`, `C:/videos/${id}.mp4`);
  const doItem = (id: string): InputVmix | undefined => falso.inputs.find((i) => i.title === titulo(id));
  const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  /** Espera (tempo real) a pré-carga, que o motor não espera, aparecer renomeada no vMix. */
  async function carregado(id: string): Promise<void> {
    for (let i = 0; i < 200 && !doItem(id); i++) await dormir(10);
    expect(doItem(id)).toBeDefined();
  }

  beforeEach(async () => {
    travas = [];
    falso = new VmixHttpFalso();
    const url = await falso.iniciar();
    falso.inputs = [{ ...REDE_MINAS }, { ...CONTINGENCIA }, { ...TELA }];
    falso.ativo = 1;
    const log: Registrador = { info: () => undefined, erro: () => undefined };
    const adaptador = new AdaptadorVmix(new ClienteVmix({ url, timeoutMs: 80 }), FIXOS, {
      esperaCargaMs: 300,
      intervaloMs: 10,
      log,
    });
    avisos = new AvisosFalsos();
    motor = new Motor(grade([gravado('G', 45, '12:00'), gravado('H', 30, '12:45'), gravado('I', 10)]), {
      vmix: adaptador,
      gc: new GcFalso(),
      avisos,
    });
    await motor.tick(h('11:58'));
    await carregado('G');
    await motor.tick(h('12:00'));
    keyDeG = doItem('G')?.key;
    numeroDeG = doItem('G')?.number;
    expect(falso.ativo).toBe(numeroDeG);
  });

  afterEach(async () => {
    for (const trava of travas) clearTimeout(trava);
    await falso.parar();
  });

  it('HTTP 500 só no Play do input de H: contingência em 10 s', async () => {
    await motor.tick(h('12:43'));
    await carregado('H');
    const keyDeH = doItem('H')?.key;
    falso.aoReceber = (nome, params) => (nome === 'Play' && params.Input === keyDeH ? 500 : undefined);
    falso.chamadas.length = 0;

    for (let t = h('12:45'); t <= h('12:45:12'); t += 1000) await motor.tick(t);

    // G sai do ar para a contingência no tick de 12:45:10, depois de 10 tentativas de H (12:45:00 a 12:45:09).
    expect(falso.chamadas.filter((c) => c.nome === 'Cut').map((c) => c.params.Input)).toEqual(['k-ct']);
    expect(falso.ativo).toBe(CONTINGENCIA.number);
    const corte = falso.chamadas.findIndex((c) => c.nome === 'Cut');
    const playDeH = (c: { nome: string; params: Record<string, string> }) => c.nome === 'Play' && c.params.Input === keyDeH;
    expect(falso.chamadas.slice(0, corte).filter(playDeH)).toHaveLength(10);
    // H segue tentado a cada tick (12:45:10 a 12:45:12), sem virar falha do arquivo.
    expect(falso.chamadas.slice(corte).filter(playDeH)).toHaveLength(3);
    expect(motor.fatos()).toEqual([]);
    expect(avisos.avisos).toEqual([]);
  });

  /** Inputs com o nome do arquivo de H, sem `PO·`: criados por um `AddInput` e ainda não adotados. */
  const soltos = (): number => falso.inputs.filter((i) => i.title === 'H.mp4').length;
  const addInputsDeH = (): number =>
    falso.chamadas.filter((c) => c.nome === 'AddInput' && c.params.Value.endsWith('H.mp4')).length;
  /**
   * Cada `AddInput` de H trava o vMix por mais que a espera de carga (300 ms), e ele volta sozinho 500 ms depois, entre
   * uma tentativa e outra (a sonda `b` da revisão). Devolve quantos inputs soltos de H houve no máximo: o número só sobe
   * com o efeito de um `AddInput` e é contado a cada função que chega (antes do efeito dela) e na hora da pergunta.
   */
  function travarNoAddInputDeH(): () => number {
    let maior = 0;
    falso.aoReceber = (nome, params) => {
      maior = Math.max(maior, soltos());
      if (nome === 'AddInput' && (params.Value ?? '').endsWith('H.mp4')) {
        falso.travar(1000);
        travas.push(setTimeout(() => falso.travar(0), 500));
      }
      return undefined;
    };
    return () => Math.max(maior, soltos());
  }

  it('AddInput de H que trava o vMix na pré-carga: a tentativa seguinte adota o input, H entra no horário e não sobra input solto', async () => {
    const maisSoltos = travarNoAddInputDeH();

    for (let t = h('12:43'); t <= h('12:47'); t += 10_000) {
      await motor.tick(t);
      await dormir(150);
      if (t === h('12:45')) expect(falso.ativo).toBe(doItem('H')?.number);
    }

    // Na base eram 16 `AddInput` e 16 inputs soltos, e G (o quadro parado) no ar até o fim.
    expect(addInputsDeH()).toBe(1);
    expect(maisSoltos()).toBeLessThanOrEqual(1);
    expect(soltos()).toBe(0);
    expect(falso.chamadas.filter((c) => c.nome === 'Cut').map((c) => c.params.Input)).toEqual([keyDeG, doItem('H')?.key]);
    expect(falso.ativo).toBe(doItem('H')?.number);
    expect(motor.fatos()).toEqual([]);
  }, 30_000);

  it('AddInput de H que trava o vMix no horário de H: a contingência entra antes da carga seguinte e não sobra input solto', async () => {
    const maisSoltos = travarNoAddInputDeH();
    falso.chamadas.length = 0;

    // Sem pré-carga (o serviço não passou por 12:43): a primeira carga de H é a das 12:45, e trava o vMix.
    for (let t = h('12:45'); t <= h('12:47'); t += 10_000) {
      await motor.tick(t);
      await dormir(150);
      // Do primeiro tick depois de 12:45:10 em diante, G (o quadro parado) não está mais no ar.
      if (t >= h('12:45:10')) expect(falso.ativo).not.toBe(numeroDeG);
    }

    // 12:45:10: a contingência primeiro (o vMix já voltou da trava da carga anterior); depois a carga adota o input
    // do primeiro `AddInput`, sem outro, e H entra na posição do relógio.
    expect(falso.chamadas.map((c) => c.nome)).toEqual([
      'AddInput',
      'Play',
      'Cut',
      'SetInputName',
      'SetPosition',
      'Play',
      'Cut',
      'RemoveInput',
    ]);
    expect(falso.chamadas.filter((c) => c.nome === 'Cut').map((c) => c.params.Input)).toEqual(['k-ct', doItem('H')?.key]);
    expect(maisSoltos()).toBeLessThanOrEqual(1);
    expect(soltos()).toBe(0);
    expect(falso.ativo).toBe(doItem('H')?.number);
    expect(motor.fatos()).toEqual([]);
  }, 30_000);
});
