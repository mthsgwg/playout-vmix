import { readFileSync } from 'fs';
import { join } from 'path';
import { acharInput, EstadoVmix, lerEstadoVmix, videoDaVez } from './estado-vmix';

const XML_EXEMPLO = readFileSync(join(__dirname, 'testes', 'estado-exemplo.xml'), 'utf8');

const KEY_SRT = 'd8e9f0a1-3333-4b2c-8d4e-0123456789cc';

function xmlComInputs(inputs: string, resto = ''): string {
  return `<vmix><version>29.0.0.49</version><edition>4K</edition>${inputs}${resto}</vmix>`;
}

describe('lerEstadoVmix', () => {
  it('lê o estado de exemplo do S1: raiz e inputs', () => {
    const estado = lerEstadoVmix(XML_EXEMPLO);

    expect(estado.versao).toBe('29.0.0.49');
    expect(estado.edicao).toBe('4K');
    expect(estado.ativo).toBe(2);
    expect(estado.externo).toBe(true);
    expect(estado.gravando).toBe(false);
    expect(estado.inputs.map((i) => i.number)).toEqual([1, 2, 19]);
  });

  it('converte o input SRT (título com dois espaços) com os medidores', () => {
    const srt = lerEstadoVmix(XML_EXEMPLO).inputs.find((i) => i.number === 19);

    expect(srt).toEqual({
      key: KEY_SRT,
      number: 19,
      title: 'SRT  5000',
      shortTitle: 'SRT  5000',
      type: 'SRT',
      state: 'Running',
      posicaoMs: 0,
      duracaoMs: 0,
      meterF1: 0.00094,
      meterF2: 0.0006,
    });
  });

  it('converte posição e duração do vídeo carregado pelo playout', () => {
    const video = lerEstadoVmix(XML_EXEMPLO).inputs.find((i) => i.type === 'Video');

    expect(video).toMatchObject({
      title: 'PO·G:item-7·1a2b3c4d',
      state: 'Running',
      posicaoMs: 12500,
      duracaoMs: 1_800_000,
      meterF1: 0.2511,
      meterF2: 0.2403,
    });
  });

  it('lista (VideoList): o título traz o arquivo da vez e o shortTitle só o nome do input', () => {
    const xml = xmlComInputs(
      '<inputs><input key="k-lista" number="5" type="VideoList" title="CONTINGENCIA - Vinheta 1.mp4" ' +
        'shortTitle="CONTINGENCIA" state="Paused">CONTINGENCIA - Vinheta 1.mp4</input></inputs>',
    );

    expect(lerEstadoVmix(xml).inputs[0]).toMatchObject({
      type: 'VideoList',
      title: 'CONTINGENCIA - Vinheta 1.mp4',
      shortTitle: 'CONTINGENCIA',
    });
  });

  it('sem o atributo shortTitle: shortTitle fica ausente', () => {
    const xml = xmlComInputs('<inputs><input key="k" number="1" type="Video" title="Vídeo">Vídeo</input></inputs>');

    expect(lerEstadoVmix(xml).inputs[0].shortTitle).toBeUndefined();
  });

  it('imagem sem medidores: meterF1 e meterF2 ausentes viram 0', () => {
    const imagem = lerEstadoVmix(XML_EXEMPLO).inputs.find((i) => i.type === 'Image');

    expect(imagem).toMatchObject({ number: 1, state: 'Paused', duracaoMs: 0, meterF1: 0, meterF2: 0 });
  });

  it('um único input (não vira lista no parser) também funciona', () => {
    const xml = xmlComInputs(
      '<inputs><input key="k1" number="3" type="Video" title="a.mp4" state="Paused" position="0" duration="60000">a.mp4</input></inputs>',
      '<active>3</active><external>False</external><recording>True</recording>',
    );

    const estado = lerEstadoVmix(xml);

    expect(estado.inputs).toHaveLength(1);
    expect(estado.inputs[0]).toMatchObject({ key: 'k1', number: 3, title: 'a.mp4', duracaoMs: 60000 });
    expect(estado.ativo).toBe(3);
    expect(estado.externo).toBe(false);
    expect(estado.gravando).toBe(true);
  });

  it('sem inputs: lista vazia, com <inputs /> ou sem a tag', () => {
    expect(lerEstadoVmix(xmlComInputs('<inputs />')).inputs).toEqual([]);
    expect(lerEstadoVmix(xmlComInputs('')).inputs).toEqual([]);
  });

  it('sem <active>: ativo é null; booleans ausentes são falsos', () => {
    const estado = lerEstadoVmix(xmlComInputs('<inputs />'));

    expect(estado.ativo).toBeNull();
    expect(estado.externo).toBe(false);
    expect(estado.gravando).toBe(false);
  });

  it('<recording> com atributos (duração da gravação) continua valendo True', () => {
    const xml = xmlComInputs('<inputs />', '<recording duration="125">True</recording>');

    expect(lerEstadoVmix(xml).gravando).toBe(true);
  });

  it('decodifica entidades XML do título', () => {
    const xml = xmlComInputs(
      '<inputs><input key="k" number="1" type="Video" title="Tom &amp; Jerry &quot;1&quot;.mp4">x</input></inputs>',
    );

    expect(lerEstadoVmix(xml).inputs[0].title).toBe('Tom & Jerry "1".mp4');
  });

  it('XML parcial sem <version> (truncado): erro, nunca "o input PO· sumiu"', () => {
    const parcial =
      '<vmix><inputs><input key="k" number="1" type="Video" title="PO·G:a·1a2b3c4d" state="Running">x</input></inputs></vmix>';

    expect(() => lerEstadoVmix(parcial)).toThrow(/version/i);
    expect(() => lerEstadoVmix('<vmix><inputs /></vmix>')).toThrow(/version/i);
    expect(() => lerEstadoVmix('<vmix><version>  </version><inputs /></vmix>')).toThrow(/version/i);
  });

  it('com <version> e sem <inputs>: lista vazia continua valendo', () => {
    expect(lerEstadoVmix('<vmix><version>29.0.0.49</version></vmix>').inputs).toEqual([]);
  });

  it('resposta que não é o estado do vMix: erro, não estado vazio', () => {
    expect(() => lerEstadoVmix('<html><body>502</body></html>')).toThrow(/vmix/i);
    expect(() => lerEstadoVmix('')).toThrow(/vmix/i);
  });
});

describe('acharInput', () => {
  const estado: EstadoVmix = lerEstadoVmix(XML_EXEMPLO);

  it("acha o mesmo input por número, key, título exato e título normalizado", () => {
    const porNumero = acharInput(estado, '19');

    expect(porNumero?.key).toBe(KEY_SRT);
    expect(acharInput(estado, KEY_SRT)).toBe(porNumero);
    expect(acharInput(estado, 'SRT  5000')).toBe(porNumero);
    expect(acharInput(estado, 'srt 5000')).toBe(porNumero);
    expect(acharInput(estado, '  SRT   5000 ')).toBe(porNumero);
  });

  it('referência que não existe: undefined', () => {
    expect(acharInput(estado, 'SRT-1')).toBeUndefined();
    expect(acharInput(estado, '20')).toBeUndefined();
    expect(acharInput(estado, '')).toBeUndefined();
    expect(acharInput(estado, '   ')).toBeUndefined();
  });

  it('título com ponto do meio (PO·) é achado exato e pela forma normalizada', () => {
    expect(acharInput(estado, 'PO·G:item-7·1a2b3c4d')?.number).toBe(2);
    expect(acharInput(estado, 'po·g:item-7·1A2B3C4D')?.number).toBe(2);
  });

  it('o número vale antes do título quando os dois poderiam casar', () => {
    const ambiguo: EstadoVmix = {
      ...estado,
      inputs: [
        { ...estado.inputs[0], key: 'ka', number: 1, title: '2' },
        { ...estado.inputs[0], key: 'kb', number: 2, title: 'outro' },
      ],
    };

    expect(acharInput(ambiguo, '2')?.key).toBe('kb');
  });

  describe('lista: o título muda com o arquivo da vez, o shortTitle não', () => {
    const comLista: EstadoVmix = {
      ...estado,
      inputs: [
        ...estado.inputs,
        {
          ...estado.inputs[0],
          key: 'k-lista',
          number: 5,
          type: 'VideoList',
          title: 'CONTINGENCIA - Vinheta 1.mp4',
          shortTitle: 'CONTINGENCIA',
        },
      ],
    };

    it('acha a lista pelo nome dela, exato ou normalizado', () => {
      expect(acharInput(comLista, 'CONTINGENCIA')?.key).toBe('k-lista');
      expect(acharInput(comLista, 'contingencia')?.key).toBe('k-lista');
      expect(acharInput(comLista, '  Contingencia ')?.key).toBe('k-lista');
    });

    it('o título vale antes do shortTitle de outro input', () => {
      const ambiguo: EstadoVmix = {
        ...comLista,
        inputs: [...comLista.inputs, { ...estado.inputs[0], key: 'k-titulo', number: 6, title: 'contingencia' }],
      };

      expect(acharInput(ambiguo, 'CONTINGENCIA')?.key).toBe('k-titulo');
    });
  });
});

describe('videoDaVez', () => {
  const base = lerEstadoVmix(XML_EXEMPLO);
  const lista = {
    ...base.inputs[0],
    key: 'k-lista',
    number: 3,
    type: 'VideoList',
    title: 'CONTINGENCIA - Vinheta 1.mp4',
    shortTitle: 'CONTINGENCIA',
    state: 'Running',
    posicaoMs: 12_000,
    duracaoMs: 30_000,
  };
  const comLista = (parcial: Partial<typeof lista> = {}, ativo: number | null = 3): EstadoVmix => ({
    ...base,
    inputs: [...base.inputs, { ...lista, ...parcial }],
    ativo,
  });

  it('no programa e tocando: começou há `posicaoMs` do instante lido e dura `duracaoMs`', () => {
    expect(videoDaVez(comLista(), 'CONTINGENCIA', 100_000)).toEqual({ tipo: 'video', inicio: 88_000, fim: 118_000 });
  });

  it('outro input no programa, ou referência que não existe: fora do programa', () => {
    expect(videoDaVez(comLista({}, 2), 'CONTINGENCIA', 100_000)).toEqual({ tipo: 'foraDoPrograma' });
    expect(videoDaVez(comLista({}, null), 'CONTINGENCIA', 100_000)).toEqual({ tipo: 'foraDoPrograma' });
    expect(videoDaVez(comLista(), 'NAO-EXISTE', 100_000)).toEqual({ tipo: 'foraDoPrograma' });
  });

  it('no programa mas parada: sem leitura, com o estado no motivo', () => {
    expect(videoDaVez(comLista({ state: 'Paused' }), 'CONTINGENCIA', 100_000)).toEqual({
      tipo: 'semLeitura',
      motivo: 'parada (Paused)',
    });
  });

  it('no programa mas sem duração: sem leitura', () => {
    expect(videoDaVez(comLista({ duracaoMs: 0 }), 'CONTINGENCIA', 100_000)).toEqual({
      tipo: 'semLeitura',
      motivo: 'sem duração',
    });
  });

  it('a linha de teste que o usuário mandou (lista parada, com <list> aninhada e # nos caminhos) é lida e dá sem leitura', () => {
    const xml = xmlComInputs(
      String.raw`<inputs><input key="3ea39adf-8dc3-4040-bbf2-29f564b353b6" number="56" type="VideoList" title="CONTINGENCIA - UNICEF_-_Salao_20260601.mp4" shortTitle="CONTINGENCIA" state="Paused" position="0" duration="30101" loop="False" muted="True" volume="100" balance="0" solo="False" soloPFL="False" audiobusses="M" meterF1="0" meterF2="0" gainDb="0" selectedIndex="1">
CONTINGENCIA - UNICEF_-_Salao_20260601.mp4
<list>
<item selected="true">D:\#CALHAU\UNICEF\UNICEF_-_Salao_20260601.mp4</item>
<item>D:\#CALHAU\UNICEF\UNICEF_-_Supermercado_20260602.mp4</item>
<item>D:\#CALHAU\UNICEF\UNICEF_-_Wash_2023.mp4</item>
</list>
</input></inputs>`,
      '<active>56</active>',
    );
    const estado = lerEstadoVmix(xml);

    expect(estado.ativo).toBe(56);
    expect(acharInput(estado, 'CONTINGENCIA')).toMatchObject({
      number: 56,
      type: 'VideoList',
      shortTitle: 'CONTINGENCIA',
      state: 'Paused',
      posicaoMs: 0,
      duracaoMs: 30101,
    });
    expect(videoDaVez(estado, 'CONTINGENCIA', 100_000)).toEqual({ tipo: 'semLeitura', motivo: 'parada (Paused)' });
  });
});
