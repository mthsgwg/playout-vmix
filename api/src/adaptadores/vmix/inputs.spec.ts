import { EstadoVmix, InputVmix } from './estado-vmix';
import { conferirInputsFixos } from './inputs';

const input = (number: number, key: string, title: string): InputVmix => ({
  key,
  number,
  title,
  type: 'Video',
  state: 'Running',
  posicaoMs: 0,
  duracaoMs: 0,
  meterF1: 0,
  meterF2: 0,
});

const estado = (...inputs: InputVmix[]): EstadoVmix => ({
  versao: '29.0.0.0',
  edicao: '4K',
  inputs,
  ativo: 1,
  externo: true,
  gravando: false,
});

const VMIX = estado(
  input(1, 'K1', 'Rede Minas'),
  input(2, 'K2', 'Contingência'),
  input(3, 'K3', 'Tela'),
  input(4, 'K4', 'PO·G:jornal·0123abcd'),
);

describe('conferirInputsFixos', () => {
  it('os três papéis achados: as keys, sem problemas', () => {
    const achado = conferirInputsFixos(VMIX, { redeMinas: '1', contingencia: 'Contingência', telaSeguranca: 'K3' });

    expect(achado).toEqual({ keys: { redeMinas: 'K1', contingencia: 'K2', telaSeguranca: 'K3' }, problemas: [] });
  });

  it('o que não acha ou é "PO·" vira um problema por papel, na ordem dos papéis, e sem keys', () => {
    const achado = conferirInputsFixos(VMIX, { redeMinas: '9', contingencia: 'Contingência', telaSeguranca: '4' });

    expect(achado.keys).toBeNull();
    expect(achado.problemas).toEqual([
      { papel: 'redeMinas', problema: 'não achei o input "9" no vMix' },
      { papel: 'telaSeguranca', problema: expect.stringContaining('começando por "PO·"') },
    ]);
  });

  it('dois papéis no mesmo input: o papel de depois diz com qual repete', () => {
    const achado = conferirInputsFixos(VMIX, { redeMinas: '1', contingencia: 'Rede Minas', telaSeguranca: '3' });

    expect(achado.keys).toBeNull();
    expect(achado.problemas).toEqual([
      { papel: 'contingencia', problema: 'aponta para o mesmo input de redeMinas', igualA: 'redeMinas' },
    ]);
  });

  it('os três no mesmo input: um problema por papel que repete o primeiro', () => {
    const achado = conferirInputsFixos(VMIX, { redeMinas: '1', contingencia: '1', telaSeguranca: '1' });

    expect(achado.problemas.map((p) => [p.papel, p.igualA])).toEqual([
      ['contingencia', 'redeMinas'],
      ['telaSeguranca', 'redeMinas'],
    ]);
  });

  it('contingência numa lista do vMix: achada pelo nome, com o arquivo da vez no título', () => {
    const lista = { ...input(2, 'K2', 'CONTINGENCIA - Vinheta 1.mp4'), type: 'VideoList', shortTitle: 'CONTINGENCIA' };
    const vmix = estado(input(1, 'K1', 'Rede Minas'), lista, input(3, 'K3', 'Tela'));

    const achado = conferirInputsFixos(vmix, { redeMinas: '1', contingencia: 'CONTINGENCIA', telaSeguranca: 'Tela' });

    expect(achado).toEqual({ keys: { redeMinas: 'K1', contingencia: 'K2', telaSeguranca: 'K3' }, problemas: [] });
  });

  it('o repetido só é conferido quando todos os papéis foram achados', () => {
    const achado = conferirInputsFixos(VMIX, { redeMinas: '1', contingencia: '1', telaSeguranca: '9' });

    expect(achado.problemas).toEqual([{ papel: 'telaSeguranca', problema: 'não achei o input "9" no vMix' }]);
  });
});
