import { registradorMudo } from '../adaptadores/registrador';
import { isolarProxyDoAmbiente } from '../adaptadores/testes/proxy-do-ambiente';
import { VmixHttpFalso } from '../adaptadores/testes/vmix-http-falso';
import { tituloCarga } from '../adaptadores/vmix/adaptador-vmix';
import { InputVmix } from '../adaptadores/vmix/estado-vmix';
import { h } from '../motor/testes/tempo';
import { PlayoutService } from '../no-ar/playout.service';
import { lerConfig } from '../runtime/config';
import { montarAdaptadores, montarRuntime } from '../runtime/montagem';
import { AppDeTeste, criarAppDeTeste } from '../servico/testes/app-de-teste';
import { discoFalso, midiaFalsa } from '../servico/testes/disco-falso';

const SABADO = '2026-12-12';
const MIN = 60_000;
const JORNAL = 'D:\\Programas\\jornal.mp4';
const SHOW = 'D:\\Programas\\show.mp4';
const RECENTE = Date.parse('2026-12-10T10:00:00-03:00');

const fixo = (key: string, number: number, title: string): InputVmix => ({
  key,
  number,
  title,
  type: 'Capture',
  state: 'Running',
  posicaoMs: 0,
  duracaoMs: 0,
  meterF1: 0,
  meterF2: 0,
});

/**
 * Ponta a ponta: o item gravado com cortes vai do PUT do modelo ao vMix (o falso, por HTTP), pelo armar, pelo runtime
 * do serviço e pelo adaptador de verdade. O relógio do motor é o do teste (`runtime.ciclo(t)`); o do adaptador é o de
 * verdade (as esperas da carga são curtas contra o vMix falso).
 */
describe('o item gravado com cortes no ar', () => {
  isolarProxyDoAmbiente();
  let vmix: VmixHttpFalso;
  let teste: AppDeTeste;

  beforeEach(async () => {
    vmix = new VmixHttpFalso();
    const url = await vmix.iniciar();
    vmix.inputs = [fixo('key-rm', 1, 'Rede Minas'), fixo('key-cont', 2, 'CONTINGENCIA'), fixo('key-tela', 3, 'TELA')];
    vmix.ativo = 1;
    vmix.duracaoDe(JORNAL, 30 * MIN);
    vmix.duracaoDe(SHOW, 20 * MIN);
    const config = lerConfig({
      vmix: { url, inputs: { redeMinas: '1', contingencia: 'CONTINGENCIA', telaSeguranca: 'TELA' } },
    });
    const disco = discoFalso({}, [JORNAL, SHOW].map((caminho) => ({ caminho, modificadoEm: RECENTE, tamanho: 1000 })));
    teste = await criarAppDeTeste({
      dependencias: {
        arquivos: disco,
        pastas: disco,
        midia: midiaFalsa({ [JORNAL]: 30 * MIN, [SHOW]: 20 * MIN }),
        criarRuntime: (fonte, ganchos) =>
          montarRuntime(config, montarAdaptadores(config, { log: registradorMudo }), fonte, ganchos, registradorMudo),
      },
    });
  });

  afterEach(async () => {
    await teste.fechar();
    await vmix.parar();
  });

  it('o arquivo entra no ponto do corte do começo e o seguinte entra na duração menos os dois cortes', async () => {
    const itens = [
      {
        id: 'jornal',
        nome: 'Jornal',
        tipo: 'gravado',
        inicio: { tipo: 'fixo', horario: '10:00' },
        origem: { tipo: 'arquivo', caminho: JORNAL },
        cortes: { inicioMs: 10_000, fimMs: 5000 },
      },
      {
        id: 'show',
        nome: 'Show',
        tipo: 'gravado',
        inicio: { tipo: 'emSeguida' },
        origem: { tipo: 'arquivo', caminho: SHOW },
      },
    ];
    await teste.http.put('/api/modelos/6').send({ itens, gravacoes: [] }).expect(200);
    await teste.http.post(`/api/grades/${SABADO}/gerar`).send({}).expect(200);
    await teste.http.post(`/api/grades/${SABADO}/armar`).send({}).expect(200);

    const { runtime } = teste.app.get(PlayoutService);
    const chamadas = vmix.chamadas;
    /** A key do input `PO·` que o adaptador criou para a carga (pelo `SetInputName`). */
    const keyDa = (chave: string, caminho: string): string | undefined =>
      chamadas.find((c) => c.nome === 'SetInputName' && c.params.Value === tituloCarga(chave, caminho))?.params.Input;
    /** As chamadas `nomes`, em ordem, como `[nome, Input, Value?]`. */
    const doTipo = (...nomes: string[]) =>
      chamadas
        .filter((c) => nomes.includes(c.nome))
        .map((c) => [c.nome, c.params.Input, c.params.Value].filter((v) => v !== undefined));
    const noPrograma = (): string | undefined => vmix.inputs.find((i) => i.number === vmix.ativo)?.key;

    await runtime.ciclo(h(`${SABADO} 09:50`));
    await runtime.ciclo(h(`${SABADO} 10:00`));

    // O Jornal: posicionado em 10 s (o corte do começo) antes de tocar e do corte para ele.
    const jornal = keyDa('jornal:item', JORNAL);
    expect(jornal).toBeDefined();
    expect(doTipo('SetPosition', 'Play', 'Cut')).toEqual([
      ['SetPosition', jornal, '10000'],
      ['Play', jornal],
      ['Cut', jornal],
    ]);
    expect(noPrograma()).toBe(jornal);

    // O Show entra 30 min − 10 s − 5 s depois do Jornal: 1 ms antes, ainda não; no horário, do começo do arquivo.
    const fimDoJornal = h(`${SABADO} 10:00`) + 30 * MIN - 15_000;
    await runtime.ciclo(fimDoJornal - 1);
    expect(doTipo('Cut')).toEqual([['Cut', jornal]]);
    await runtime.ciclo(fimDoJornal);
    const show = keyDa('show:item', SHOW);
    expect(show).toBeDefined();
    expect(doTipo('SetPosition', 'Play', 'Cut')).toEqual([
      ['SetPosition', jornal, '10000'],
      ['Play', jornal],
      ['Cut', jornal],
      ['Play', show],
      ['Cut', show],
    ]);
    expect(noPrograma()).toBe(show);
  });
});
