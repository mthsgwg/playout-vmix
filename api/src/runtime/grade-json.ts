import { AcaoGc, AcaoGravacao, Arquivo, GradeDoDia, Inicio, Instante, Item, Transicao } from '../motor';
import { erroNoCampo, juntar, lista, objeto, somenteCampos, texto, textoOuNumero, valorEm } from './campos';

/**
 * A grade de ensaio em JSON (`exemplos/grade.json`) para a `GradeDoDia` do motor.
 *
 * Os horários são de America/Sao_Paulo na data da grade: −03:00 fixo (sem horário de verão desde 2019). Uma live que
 * passa da meia-noite (limite antes do início) não é suportada neste formato.
 *
 * Qualquer campo inválido lança um `Error` com o caminho dele (`itens[1].limite: ...`); só o primeiro é dito. Campo
 * desconhecido também é erro. Quem valida o resto (ids, ordem dos horários fixos, durações) é o `validarGrade`.
 */
export function lerGradeJson(json: unknown, resolverInput: (ref: string) => string): GradeDoDia {
  const raiz = objeto(json, '');
  somenteCampos(raiz, '', ['data', 'itens', 'gravacoes']);

  const data = lerData(raiz.data);
  if (raiz.itens === undefined) throw erroNoCampo('itens', 'obrigatório');
  const itens = lista(raiz.itens, 'itens').map((item, i) => lerItem(item, `itens[${i}]`, data, resolverInput));
  const gravacoes = raiz.gravacoes === undefined ? [] : lista(raiz.gravacoes, 'gravacoes');
  const acoesGravacao = gravacoes.map((acao, i) => lerGravacao(acao, `gravacoes[${i}]`, data));
  return { data, itens, acoesGravacao };
}

function lerData(valor: unknown): string {
  const data = texto(valor, 'data');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  // `Date` aceita 30 de fevereiro (vira 2 de março): a ida e volta pega o dia que não existe.
  const existe =
    m !== null && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === data;
  if (!existe) throw erroNoCampo('data', `data inválida ${valorEm(valor)}; use AAAA-MM-DD, por exemplo "2026-12-12"`);
  return data;
}

/** 'HH:MM' ou 'HH:MM:SS' no dia da grade, em −03:00. */
function lerHorario(valor: unknown, caminho: string, data: string): Instante {
  const horario = texto(valor, caminho);
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(horario);
  if (!m) throw erroNoCampo(caminho, `horário inválido ${valorEm(valor)}; use HH:MM ou HH:MM:SS (de 00:00 a 23:59:59)`);
  return Date.parse(`${data}T${m[1]}:${m[2]}:${m[3] ?? '00'}-03:00`);
}

/** 'HH:MM:SS' em milissegundos. */
function lerDuracao(valor: unknown, caminho: string): number {
  const duracao = texto(valor, caminho);
  const m = /^(\d{2}):([0-5]\d):([0-5]\d)$/.exec(duracao);
  if (!m) throw erroNoCampo(caminho, `duração inválida ${valorEm(valor)}; use HH:MM:SS, por exemplo "00:28:30"`);
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
}

/** `corte`, `fade:<ms>` ou `stinger:<1 a 4>`. */
function lerTransicao(valor: unknown, caminho: string): Transicao {
  const t = texto(valor, caminho);
  if (t === 'corte') return { tipo: 'corte' };
  const fade = /^fade:(\d+)$/.exec(t);
  if (fade && Number(fade[1]) > 0) return { tipo: 'fade', duracaoMs: Number(fade[1]) };
  const stinger = /^stinger:([1-4])$/.exec(t);
  if (stinger) return { tipo: 'stinger', numero: Number(stinger[1]) as 1 | 2 | 3 | 4 };
  throw erroNoCampo(caminho, `transição inválida ${valorEm(valor)}; use "corte", "fade:<milissegundos>" (ex.: "fade:1000") ou "stinger:<1 a 4>"`);
}

function lerArquivo(valor: unknown, caminho: string): Arquivo {
  const o = objeto(valor, caminho);
  somenteCampos(o, caminho, ['arquivo', 'duracao']);
  return {
    caminho: texto(o.arquivo, juntar(caminho, 'arquivo')),
    duracaoMs: lerDuracao(o.duracao, juntar(caminho, 'duracao')),
  };
}

function lerGc(valor: unknown, caminho: string): AcaoGc {
  const o = objeto(valor, caminho);
  somenteCampos(o, caminho, ['gc', 'de', 'deslocamento', 'duracao']);
  const gcPadraoId = texto(o.gc, juntar(caminho, 'gc'));
  if (o.de !== 'inicio' && o.de !== 'fim') {
    throw erroNoCampo(juntar(caminho, 'de'), `deve ser "inicio" ou "fim"${o.de === undefined ? ' (obrigatório)' : `, não ${valorEm(o.de)}`}`);
  }
  return {
    gcPadraoId,
    referencia: o.de,
    deslocamentoMs: lerDuracao(o.deslocamento, juntar(caminho, 'deslocamento')),
    duracaoMs: lerDuracao(o.duracao, juntar(caminho, 'duracao')),
  };
}

function lerGravacao(valor: unknown, caminho: string, data: string): AcaoGravacao {
  const o = objeto(valor, caminho);
  somenteCampos(o, caminho, ['horario', 'comando']);
  const horario = lerHorario(o.horario, juntar(caminho, 'horario'), data);
  if (o.comando !== 'iniciar' && o.comando !== 'parar') {
    throw erroNoCampo(juntar(caminho, 'comando'), `deve ser "iniciar" ou "parar"${o.comando === undefined ? ' (obrigatório)' : `, não ${valorEm(o.comando)}`}`);
  }
  return { horario, comando: o.comando };
}

const CAMPOS_COMUNS = ['id', 'nome', 'inicio', 'tipo', 'transicao', 'gravar', 'gcs'];
const CAMPOS_GRAVADO = [...CAMPOS_COMUNS, 'arquivo', 'duracao'];
const CAMPOS_LIVE = [...CAMPOS_COMUNS, 'input', 'limite', 'reserva'];
/** A Rede Minas do ensaio não grava nem tem GC: só id, nome, tipo, início e transição. */
const CAMPOS_REDE = ['id', 'nome', 'tipo', 'inicio', 'transicao'];

function lerItem(valor: unknown, caminho: string, data: string, resolverInput: (ref: string) => string): Item {
  const o = objeto(valor, caminho);
  const campo = (nome: string): string => juntar(caminho, nome);

  const tipo = o.tipo;
  if (tipo !== 'gravado' && tipo !== 'live' && tipo !== 'rede') {
    throw erroNoCampo(campo('tipo'), `deve ser "gravado", "live" ou "rede"${tipo === undefined ? ' (obrigatório)' : `, não ${valorEm(tipo)}`}`);
  }
  somenteCampos(o, caminho, tipo === 'gravado' ? CAMPOS_GRAVADO : tipo === 'live' ? CAMPOS_LIVE : CAMPOS_REDE);

  const id = texto(o.id, campo('id'));
  const base = {
    id,
    nome: o.nome === undefined ? id : texto(o.nome, campo('nome')),
    inicio: lerInicio(o.inicio, campo('inicio'), data),
    transicao: o.transicao === undefined ? ({ tipo: 'corte' } as const) : lerTransicao(o.transicao, campo('transicao')),
    gravar: lerGravar(o.gravar, campo('gravar')),
    gcs: o.gcs === undefined ? [] : lista(o.gcs, campo('gcs')).map((gc, i) => lerGc(gc, `${campo('gcs')}[${i}]`)),
  };

  if (tipo === 'gravado') {
    return {
      ...base,
      tipo,
      arquivo: { caminho: texto(o.arquivo, campo('arquivo')), duracaoMs: lerDuracao(o.duracao, campo('duracao')) },
    };
  }

  // Sem arquivo, input nem reserva; `gravar` e `gcs` não são aceitos (acima), então ficam `false` e `[]`.
  if (tipo === 'rede') return { ...base, tipo };

  const inputSrt = resolver(o.input, campo('input'), resolverInput);
  const limite = lerHorario(o.limite, campo('limite'), data);
  if (base.inicio.tipo === 'fixo' && limite <= base.inicio.horario) {
    throw erroNoCampo(
      campo('limite'),
      `o limite ${valorEm(o.limite)} precisa ser depois do início do item; uma live que passa da meia-noite não é suportada neste formato`,
    );
  }
  return {
    ...base,
    tipo,
    inputSrt,
    limite,
    reserva: o.reserva === undefined || o.reserva === null ? null : lerArquivo(o.reserva, campo('reserva')),
  };
}

function lerInicio(valor: unknown, caminho: string, data: string): Inicio {
  if (valor === 'emSeguida') return { tipo: 'emSeguida' };
  if (typeof valor === 'string' && /^em\s*seguida$/i.test(valor)) {
    throw erroNoCampo(caminho, `escreva "emSeguida", exatamente assim, ou um horário HH:MM`);
  }
  return { tipo: 'fixo', horario: lerHorario(valor, caminho, data) };
}

function lerGravar(valor: unknown, caminho: string): boolean {
  if (valor === undefined) return false;
  if (typeof valor !== 'boolean') throw erroNoCampo(caminho, `deve ser true ou false, não ${valorEm(valor)}`);
  return valor;
}

/** O input da live pelo resolvedor do chamador; o erro dele (input que não existe) ganha o caminho do campo. */
function resolver(valor: unknown, caminho: string, resolverInput: (ref: string) => string): string {
  const ref = textoOuNumero(valor, caminho);
  try {
    return resolverInput(ref);
  } catch (erro) {
    throw erroNoCampo(caminho, erro instanceof Error ? erro.message : String(erro));
  }
}
