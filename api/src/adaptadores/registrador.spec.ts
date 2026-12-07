import { escreverNoLog, registradorConsole, registradorMudo } from './registrador';

describe('registrador', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-07T15:04:05Z') });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('console: [AAAA-MM-DD HH:MM:SS.mmm] msg na hora de America/Sao_Paulo', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    registradorConsole.info('vMix voltou');

    expect(log).toHaveBeenCalledWith('[2026-12-07 12:04:05.000] vMix voltou');
  });

  it('console: os milissegundos aparecem com três dígitos (para medir o atraso de um corte pelo log)', () => {
    jest.setSystemTime(new Date('2026-12-07T15:04:05.007Z'));
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    registradorConsole.info('corte');
    jest.setSystemTime(new Date('2026-12-07T15:04:05.123Z'));
    registradorConsole.info('corte');

    expect(log.mock.calls).toEqual([['[2026-12-07 12:04:05.007] corte'], ['[2026-12-07 12:04:05.123] corte']]);
  });

  it('console: erro vai para console.error com o mesmo formato', () => {
    const erro = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    registradorConsole.erro('vMix não respondeu');

    expect(erro).toHaveBeenCalledWith('[2026-12-07 12:04:05.000] vMix não respondeu');
  });

  it('console: meia-noite local sai como 00:MM:SS (não 24)', () => {
    jest.setSystemTime(new Date('2026-12-08T03:00:09Z'));
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    registradorConsole.info('virou o dia');

    expect(log).toHaveBeenCalledWith('[2026-12-08 00:00:09.000] virou o dia');
  });

  it('mudo: não escreve nada', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const erro = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    registradorMudo.info('a');
    registradorMudo.erro('b');

    expect(log).not.toHaveBeenCalled();
    expect(erro).not.toHaveBeenCalled();
  });

  it('escreverNoLog: manda a mensagem para o nível pedido e engole a falha do próprio log', () => {
    const info = jest.fn();
    const erro = jest.fn(() => {
      throw new Error('disco cheio');
    });

    escreverNoLog({ info, erro }, 'info', 'a');
    expect(() => escreverNoLog({ info, erro }, 'erro', 'b')).not.toThrow();

    expect(info).toHaveBeenCalledWith('a');
    expect(erro).toHaveBeenCalledWith('b');
  });
});
