import { isDeepStrictEqual } from 'node:util';
import { GradeDoDia } from '../motor';
import { instante } from './horarios';
import { gradeDoMotorPrevista, paraGradeDoMotor } from './para-o-motor';
import { GradeSalva, ItemDia } from './tipos';

const DATA = '2026-12-12';

/** Um episódio como o `escolherEpisodio` o devolve: com as chaves a mais que o motor não conhece. */
const episodio = (caminho: string, duracaoMs: number) => ({
  caminho,
  modificadoEm: 1_700_000_000_000,
  tamanho: 123,
  duracaoMs,
});

const jornal = (extra: Partial<ItemDia> = {}): ItemDia =>
  ({
    id: 'jornal',
    nome: 'Jornal',
    tipo: 'gravado',
    inicio: { tipo: 'fixo', horario: '06:00:00' },
    transicao: { tipo: 'fade', duracaoMs: 1000 },
    gravar: true,
    gcs: [{ gcPadraoId: 'logo', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
    origem: { tipo: 'pasta', caminho: 'D:\\Programas\\Jornal' },
    congelado: { tipo: 'gravado', arquivo: episodio('D:\\Programas\\Jornal\\ep-10.mp4', 1_800_000) },
    ...extra,
  }) as ItemDia;

const missa = (extra: Partial<ItemDia> = {}): ItemDia =>
  ({
    id: 'missa',
    nome: 'Missa',
    tipo: 'live',
    inicio: { tipo: 'fixo', horario: '10:00:00' },
    transicao: { tipo: 'stinger', numero: 2 },
    gravar: false,
    gcs: [],
    input: 'SRT-1',
    limite: '11:30:00',
    reserva: { tipo: 'arquivo', caminho: 'D:\\reserva.mp4' },
    congelado: { tipo: 'live', inputKey: 'chave-do-srt-1', reserva: episodio('D:\\reserva.mp4', 3_600_000) },
    ...extra,
  }) as ItemDia;

const terco = (extra: Partial<ItemDia> = {}): ItemDia =>
  ({
    id: 'terco',
    nome: 'Terço',
    tipo: 'live',
    inicio: { tipo: 'emSeguida' },
    transicao: { tipo: 'corte' },
    gravar: false,
    gcs: [],
    input: 'SRT-2',
    limite: '13:00:00',
    reserva: null,
    congelado: { tipo: 'live', inputKey: 'chave-do-srt-2', reserva: null },
    ...extra,
  }) as ItemDia;

const redeMinas = (extra: Partial<ItemDia> = {}): ItemDia =>
  ({
    id: 'rede',
    nome: 'Rede Minas',
    tipo: 'rede',
    inicio: { tipo: 'fixo', horario: '09:00:00' },
    transicao: { tipo: 'fade', duracaoMs: 500 },
    gravar: false,
    gcs: [],
    congelado: { tipo: 'rede' },
    ...extra,
  }) as ItemDia;

const grade = (itens: ItemDia[], extra: Partial<GradeSalva> = {}): GradeSalva => ({
  data: DATA,
  armada: true,
  armadaEm: 1_700_000_000_000,
  itens,
  gravacoes: [
    { horario: '09:55:00', comando: 'iniciar' },
    { horario: '11:30:00', comando: 'parar' },
  ],
  trechos: [],
  versao: 1,
  ...extra,
});

describe('paraGradeDoMotor', () => {
  it('horários em −03:00 e arquivo do congelado', () => {
    const motor = paraGradeDoMotor(grade([jornal(), missa(), terco()]));

    expect(motor.data).toBe(DATA);
    expect(motor.itens[0]).toMatchObject({
      inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T06:00:00-03:00') },
      arquivo: { caminho: 'D:\\Programas\\Jornal\\ep-10.mp4', duracaoMs: 1_800_000 },
    });
    expect(motor.itens[1]).toMatchObject({
      inicio: { tipo: 'fixo', horario: instante(DATA, '10:00:00') },
      limite: Date.parse('2026-12-12T11:30:00-03:00'),
      inputSrt: 'chave-do-srt-1',
      reserva: { caminho: 'D:\\reserva.mp4', duracaoMs: 3_600_000 },
    });
    expect(motor.acoesGravacao).toEqual([
      { horario: Date.parse('2026-12-12T09:55:00-03:00'), comando: 'iniciar' },
      { horario: Date.parse('2026-12-12T11:30:00-03:00'), comando: 'parar' },
    ]);
  });

  it('gravado, live com reserva e live sem reserva: só as chaves do motor, sem undefined', () => {
    const esperado: GradeDoDia = {
      data: DATA,
      itens: [
        {
          id: 'jornal',
          nome: 'Jornal',
          tipo: 'gravado',
          inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T06:00:00-03:00') },
          transicao: { tipo: 'fade', duracaoMs: 1000 },
          gravar: true,
          gcs: [{ gcPadraoId: 'logo', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
          arquivo: { caminho: 'D:\\Programas\\Jornal\\ep-10.mp4', duracaoMs: 1_800_000 },
        },
        {
          id: 'missa',
          nome: 'Missa',
          tipo: 'live',
          inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T10:00:00-03:00') },
          transicao: { tipo: 'stinger', numero: 2 },
          gravar: false,
          gcs: [],
          inputSrt: 'chave-do-srt-1',
          limite: Date.parse('2026-12-12T11:30:00-03:00'),
          reserva: { caminho: 'D:\\reserva.mp4', duracaoMs: 3_600_000 },
        },
        {
          id: 'terco',
          nome: 'Terço',
          tipo: 'live',
          inicio: { tipo: 'emSeguida' },
          transicao: { tipo: 'corte' },
          gravar: false,
          gcs: [],
          inputSrt: 'chave-do-srt-2',
          limite: Date.parse('2026-12-12T13:00:00-03:00'),
          reserva: null,
        },
      ],
      acoesGravacao: [
        { horario: Date.parse('2026-12-12T09:55:00-03:00'), comando: 'iniciar' },
        { horario: Date.parse('2026-12-12T11:30:00-03:00'), comando: 'parar' },
      ],
    };
    // toStrictEqual: uma chave a mais (tamanho, modificadoEm, origem, input) ou `{ x: undefined }` faria diferença.
    expect(paraGradeDoMotor(grade([jornal(), missa(), terco()]))).toStrictEqual(esperado);
  });

  it('o item Rede Minas: só as chaves dele, sem arquivo, input, limite nem reserva (nem undefined)', () => {
    const esperado: GradeDoDia = {
      data: DATA,
      itens: [
        {
          id: 'rede',
          nome: 'Rede Minas',
          tipo: 'rede',
          inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T09:00:00-03:00') },
          transicao: { tipo: 'fade', duracaoMs: 500 },
          gravar: false,
          gcs: [],
        },
      ],
      acoesGravacao: [],
    };
    expect(paraGradeDoMotor(grade([redeMinas()], { gravacoes: [] }))).toStrictEqual(esperado);
  });

  it('a mesma grade, lida do banco (JSON) ou da memória, dá a mesma GradeDoDia para o isDeepStrictEqual', () => {
    const salva = grade([jornal(), missa(), terco()]);
    const doBanco = JSON.parse(JSON.stringify(salva)) as GradeSalva;
    expect(isDeepStrictEqual(paraGradeDoMotor(salva), paraGradeDoMotor(doBanco))).toBe(true);
  });

  it('um item editado já não é igual ao que foi armado', () => {
    const armada = paraGradeDoMotor(grade([jornal()]));
    const editada = paraGradeDoMotor(grade([jornal({ nome: 'Jornal da manhã' })]));
    expect(isDeepStrictEqual(armada, editada)).toBe(false);
  });

  it('não muda a grade que recebeu', () => {
    const salva = grade([jornal(), missa(), terco()]);
    const antes = JSON.stringify(salva);
    paraGradeDoMotor(salva);
    expect(JSON.stringify(salva)).toBe(antes);
  });

  it('grade sem itens nem gravações: a GradeDoDia vazia', () => {
    expect(paraGradeDoMotor(grade([], { gravacoes: [] }))).toStrictEqual({ data: DATA, itens: [], acoesGravacao: [] });
  });
});

describe('cortes do gravado no arquivo do motor', () => {
  const MIN = 60_000;
  const EP = 'D:\\Programas\\Jornal\\ep-10.mp4';
  const cortado = jornal({ cortes: { inicioMs: 10_000, fimMs: 20_000 } });
  /** O arquivo do primeiro item (gravado) da grade do motor. */
  const arquivoDe = (g: GradeDoDia): unknown => (g.itens[0].tipo === 'gravado' ? g.itens[0].arquivo : 'não é gravado');

  it('o gravado de 30 min com cortes 10 s e 20 s vira arquivo de 29 min 30 s com inicioMs 10_000', () => {
    const esperado = { caminho: EP, duracaoMs: 29 * MIN + 30_000, inicioMs: 10_000 };
    // Armado: do congelado (o `episodio` de 30 min).
    expect(arquivoDe(paraGradeDoMotor(grade([cortado])))).toStrictEqual(esperado);
    // Previsto: do escolhido.
    const escolhidos = new Map([['jornal', { item: episodio(EP, 30 * MIN), reserva: null }]]);
    const doModelo = jornal({ cortes: { inicioMs: 10_000, fimMs: 20_000 }, congelado: null });
    expect(arquivoDe(gradeDoMotorPrevista(DATA, [doModelo], [], escolhidos))).toStrictEqual(esperado);
  });

  it('sem cortes, o arquivo do motor é igual ao de hoje ({ caminho, duracaoMs }, sem inicioMs)', () => {
    expect(arquivoDe(paraGradeDoMotor(grade([jornal()])))).toStrictEqual({ caminho: EP, duracaoMs: 30 * MIN });
    const escolhidos = new Map([['jornal', { item: episodio(EP, 30 * MIN), reserva: null }]]);
    expect(arquivoDe(gradeDoMotorPrevista(DATA, [jornal({ congelado: null })], [], escolhidos))).toStrictEqual({
      caminho: EP,
      duracaoMs: 30 * MIN,
    });
  });

  it('só o corte do fim: a duração encurta, sem inicioMs', () => {
    const soNoFim = jornal({ cortes: { inicioMs: 0, fimMs: 20_000 } });
    expect(arquivoDe(paraGradeDoMotor(grade([soNoFim])))).toStrictEqual({ caminho: EP, duracaoMs: 29 * MIN + 40_000 });
  });

  it('cortes que não deixam nada do vídeo: duração 0 e sem inicioMs (não ocupa tempo)', () => {
    const demais = jornal({ cortes: { inicioMs: 20 * MIN, fimMs: 10 * MIN }, congelado: null });
    const escolhidos = new Map([['jornal', { item: episodio('D:\\a.mp4', 30 * MIN), reserva: null }]]);
    expect(arquivoDe(gradeDoMotorPrevista(DATA, [demais], [], escolhidos))).toStrictEqual({
      caminho: 'D:\\a.mp4',
      duracaoMs: 0,
    });
    // Sem arquivo escolhido, como hoje.
    expect(arquivoDe(gradeDoMotorPrevista(DATA, [demais], [], new Map()))).toStrictEqual({ caminho: '', duracaoMs: 0 });
  });

  it('mudar o corte muda o item do motor (a edição o compara inteiro)', () => {
    const armada = paraGradeDoMotor(grade([jornal()]));
    expect(isDeepStrictEqual(armada, paraGradeDoMotor(grade([cortado])))).toBe(false);
    expect(isDeepStrictEqual(armada, paraGradeDoMotor(grade([jornal()])))).toBe(true);
  });
});

describe('paraGradeDoMotor sem congelado', () => {
  it('erro, dizendo qual item', () => {
    expect(() => paraGradeDoMotor(grade([jornal(), missa({ congelado: null })]))).toThrow(
      'o item "Missa" não está congelado (a grade precisa estar armada)',
    );
  });

  it('erro também no rascunho (nenhum item congelado)', () => {
    expect(() => paraGradeDoMotor(grade([jornal({ congelado: null })], { armada: false, armadaEm: null }))).toThrow(
      /^o item "Jornal" não está congelado/,
    );
  });

  it('item Rede Minas com congelado de outro tipo: erro', () => {
    const comCongeladoDeGravado = redeMinas({ congelado: { tipo: 'gravado', arquivo: episodio('D:\\a.mp4', 1) } });
    expect(() => paraGradeDoMotor(grade([comCongeladoDeGravado]))).toThrow(
      'o item "Rede Minas" tem um congelado que não é de um item Rede Minas',
    );
    const comCongeladoDeLive = redeMinas({ congelado: { tipo: 'live', inputKey: 'x', reserva: null } });
    expect(() => paraGradeDoMotor(grade([comCongeladoDeLive]))).toThrow(
      'o item "Rede Minas" tem um congelado que não é de um item Rede Minas',
    );
  });

  it('gravado e live com o congelado da Rede Minas: erro', () => {
    expect(() => paraGradeDoMotor(grade([jornal({ congelado: { tipo: 'rede' } })]))).toThrow(
      'o item "Jornal" tem um congelado que não é de um item gravado',
    );
    expect(() => paraGradeDoMotor(grade([missa({ congelado: { tipo: 'rede' } })]))).toThrow(
      'o item "Missa" tem um congelado que não é de um item live',
    );
  });

  it('congelado de outro tipo que o item: erro', () => {
    const gravadoComCongeladoDeLive = jornal({ congelado: { tipo: 'live', inputKey: 'x', reserva: null } });
    expect(() => paraGradeDoMotor(grade([gravadoComCongeladoDeLive]))).toThrow(
      'o item "Jornal" tem um congelado que não é de um item gravado',
    );
    const liveComCongeladoDeGravado = missa({ congelado: { tipo: 'gravado', arquivo: episodio('D:\\a.mp4', 1) } });
    expect(() => paraGradeDoMotor(grade([liveComCongeladoDeGravado]))).toThrow(
      'o item "Missa" tem um congelado que não é de um item live',
    );
  });
});

describe('gradeDoMotorPrevista', () => {
  type Escolhidos = Parameters<typeof gradeDoMotorPrevista>[3];
  const sem = { item: null, reserva: null };
  /** Itens como o modelo os tem, sem congelado: o arquivo vem do que o plano escolheu. */
  const doModelo = [jornal({ congelado: null }), missa({ congelado: null }), terco({ congelado: null })];
  const gravacoes = grade([]).gravacoes;

  it('o arquivo vem dos escolhidos, e a live usa o input do item (não a key), só com as chaves do motor', () => {
    // O arquivo escolhido traz as chaves a mais que o `escolherEpisodio` devolve (`tamanho`, `modificadoEm`).
    const escolhidos: Escolhidos = new Map([
      ['jornal', { item: episodio('D:\\novo.mp4', 600_000), reserva: null }],
      ['missa', { item: null, reserva: episodio('D:\\reserva.mp4', 3_600_000) }],
    ]);
    const esperado: GradeDoDia = {
      data: DATA,
      itens: [
        {
          id: 'jornal',
          nome: 'Jornal',
          tipo: 'gravado',
          inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T06:00:00-03:00') },
          transicao: { tipo: 'fade', duracaoMs: 1000 },
          gravar: true,
          gcs: [{ gcPadraoId: 'logo', referencia: 'inicio', deslocamentoMs: 5000, duracaoMs: 8000 }],
          arquivo: { caminho: 'D:\\novo.mp4', duracaoMs: 600_000 },
        },
        {
          id: 'missa',
          nome: 'Missa',
          tipo: 'live',
          inicio: { tipo: 'fixo', horario: Date.parse('2026-12-12T10:00:00-03:00') },
          transicao: { tipo: 'stinger', numero: 2 },
          gravar: false,
          gcs: [],
          inputSrt: 'SRT-1',
          limite: Date.parse('2026-12-12T11:30:00-03:00'),
          reserva: { caminho: 'D:\\reserva.mp4', duracaoMs: 3_600_000 },
        },
        {
          id: 'terco',
          nome: 'Terço',
          tipo: 'live',
          inicio: { tipo: 'emSeguida' },
          transicao: { tipo: 'corte' },
          gravar: false,
          gcs: [],
          inputSrt: 'SRT-2',
          limite: Date.parse('2026-12-12T13:00:00-03:00'),
          reserva: null,
        },
      ],
      acoesGravacao: [
        { horario: Date.parse('2026-12-12T09:55:00-03:00'), comando: 'iniciar' },
        { horario: Date.parse('2026-12-12T11:30:00-03:00'), comando: 'parar' },
      ],
    };
    expect(gradeDoMotorPrevista(DATA, doModelo, gravacoes, escolhidos)).toStrictEqual(esperado);
  });

  it('gravado sem arquivo escolhido entra com caminho vazio e duração zero; live sem reserva escolhida, sem reserva', () => {
    const prevista = gradeDoMotorPrevista(DATA, doModelo, gravacoes, new Map([['missa', sem]]));
    expect(prevista.itens[0]).toMatchObject({ tipo: 'gravado', arquivo: { caminho: '', duracaoMs: 0 } });
    expect(prevista.itens[1]).toMatchObject({ tipo: 'live', inputSrt: 'SRT-1', reserva: null });
  });

  it('o item Rede Minas não tem arquivo escolhido: entra igual ao da grade armada', () => {
    const doModelo = redeMinas({ congelado: null });
    const armada = paraGradeDoMotor(grade([redeMinas()], { gravacoes: [] }));
    expect(gradeDoMotorPrevista(DATA, [doModelo], [], new Map())).toStrictEqual(armada);
    // Escolhido que não é dele (o plano só escolhe para gravado e live) não muda nada.
    const escolhidos: Escolhidos = new Map([['rede', { item: episodio('D:\\a.mp4', 1), reserva: null }]]);
    expect(gradeDoMotorPrevista(DATA, [doModelo], [], escolhidos)).toStrictEqual(armada);
  });

  it('não muda o que recebeu, e vale o congelado que o item tenha por nada', () => {
    const itens = [jornal(), missa()];
    const antes = JSON.stringify(itens);
    const prevista = gradeDoMotorPrevista(DATA, itens, [], new Map());
    expect(JSON.stringify(itens)).toBe(antes);
    // O congelado (de uma grade armada) não conta: só os escolhidos.
    expect(prevista.itens[0]).toMatchObject({ arquivo: { caminho: '', duracaoMs: 0 } });
    expect(prevista.itens[1]).toMatchObject({ inputSrt: 'SRT-1', reserva: null });
    expect(prevista.acoesGravacao).toEqual([]);
  });
});
