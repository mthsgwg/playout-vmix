import { randomUUID } from 'node:crypto';
import { Origem } from '../midia/episodio';
import { AcaoGc, Transicao } from '../motor';
import {
  erroNoCampo,
  juntar,
  lista,
  Objeto,
  objeto,
  somenteCampos,
  texto,
  textoOuNumero,
  valorEm,
} from '../runtime/campos';
import { Horario } from './horarios';
import { Cortes, GravacaoModelo, ItemModelo } from './tipos';

/**
 * Leitura do JSON da grade modelo (e, nas tarefas seguintes, do rascunho da grade do dia): o formato é o dos tipos de
 * `tipos.ts`, com objetos (`inicio: { tipo: 'fixo', horario: '06:00' }`), e não o das strings do ensaio de bancada.
 *
 * Cada função confere um campo e, se ele não serve, lança um `Error` cuja mensagem começa pelo caminho dele
 * (`itens[1].limite: ...`); só o primeiro erro é dito. Campo desconhecido também é erro. Quem confere o conjunto
 * (ids, ordem dos horários fixos) é a validação (`validacao.ts`).
 */

const CAMPOS_COMUNS = ['id', 'nome', 'tipo', 'inicio', 'transicao', 'gravar', 'gcs', 'congelado'];
const CAMPOS_GRAVADO = [...CAMPOS_COMUNS, 'origem', 'cortes'];
const CAMPOS_LIVE = [...CAMPOS_COMUNS, 'input', 'limite', 'reserva'];
// A Rede Minas só tem os campos comuns (a tela manda `gravar: false` e `gcs: []`; `lerItem` recusa o que não for isso).
const CAMPOS_REDE = CAMPOS_COMUNS;

/** `"a"`, `"b"` ou `"c"` (sempre há duas ou mais opções). */
function opcoesEmTexto(opcoes: readonly string[]): string {
  const entreAspas = opcoes.map((o) => `"${o}"`);
  const ultima = entreAspas.pop();
  return `${entreAspas.join(', ')} ou ${ultima}`;
}

/** Uma das `opcoes`, escrita exatamente assim. */
function escolha<T extends string>(valor: unknown, caminho: string, opcoes: readonly T[]): T {
  if (valor === undefined) throw erroNoCampo(caminho, `obrigatório (use ${opcoesEmTexto(opcoes)})`);
  if (typeof valor !== 'string' || !opcoes.includes(valor as T)) {
    throw erroNoCampo(caminho, `deve ser ${opcoesEmTexto(opcoes)}, não ${valorEm(valor)}`);
  }
  return valor as T;
}

/** Número inteiro, maior ou igual a `minimo` (0: pode ser zero; 1: maior que zero). */
function inteiro(valor: unknown, caminho: string, minimo: 0 | 1): number {
  if (valor === undefined) throw erroNoCampo(caminho, 'obrigatório');
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor) || valor < minimo) {
    throw erroNoCampo(
      caminho,
      `deve ser um número inteiro ${minimo === 0 ? 'maior ou igual a zero' : 'maior que zero'}, não ${valorEm(valor)}`,
    );
  }
  return valor;
}

function objetoObrigatorio(valor: unknown, caminho: string): Objeto {
  if (valor === undefined) throw erroNoCampo(caminho, 'obrigatório');
  return objeto(valor, caminho);
}

/** 'HH:MM' ou 'HH:MM:SS', devolvido sempre como 'HH:MM:SS'. */
function lerHorario(valor: unknown, caminho: string): Horario {
  const horario = texto(valor, caminho);
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(horario);
  if (!m) throw erroNoCampo(caminho, `horário inválido ${valorEm(valor)}; use HH:MM ou HH:MM:SS (de 00:00 a 23:59:59)`);
  return `${m[1]}:${m[2]}:${m[3] ?? '00'}`;
}

function lerInicio(valor: unknown, caminho: string): ItemModelo['inicio'] {
  const o = objetoObrigatorio(valor, caminho);
  const tipo = escolha(o.tipo, juntar(caminho, 'tipo'), ['fixo', 'emSeguida']);
  if (tipo === 'emSeguida') {
    somenteCampos(o, caminho, ['tipo']);
    return { tipo };
  }
  somenteCampos(o, caminho, ['tipo', 'horario']);
  return { tipo, horario: lerHorario(o.horario, juntar(caminho, 'horario')) };
}

function lerTransicao(valor: unknown, caminho: string): Transicao {
  const o = objetoObrigatorio(valor, caminho);
  const tipo = escolha(o.tipo, juntar(caminho, 'tipo'), ['corte', 'fade', 'stinger']);
  if (tipo === 'corte') {
    somenteCampos(o, caminho, ['tipo']);
    return { tipo };
  }
  if (tipo === 'fade') {
    somenteCampos(o, caminho, ['tipo', 'duracaoMs']);
    return { tipo, duracaoMs: inteiro(o.duracaoMs, juntar(caminho, 'duracaoMs'), 1) };
  }
  somenteCampos(o, caminho, ['tipo', 'numero']);
  const numero = o.numero;
  if (numero !== 1 && numero !== 2 && numero !== 3 && numero !== 4) {
    const campo = juntar(caminho, 'numero');
    throw erroNoCampo(
      campo,
      numero === undefined ? 'obrigatório (use 1, 2, 3 ou 4)' : `deve ser 1, 2, 3 ou 4, não ${valorEm(numero)}`,
    );
  }
  return { tipo, numero };
}

function lerGc(valor: unknown, caminho: string): AcaoGc {
  const o = objeto(valor, caminho);
  somenteCampos(o, caminho, ['gcPadraoId', 'referencia', 'deslocamentoMs', 'duracaoMs']);
  return {
    gcPadraoId: texto(o.gcPadraoId, juntar(caminho, 'gcPadraoId')),
    referencia: escolha(o.referencia, juntar(caminho, 'referencia'), ['inicio', 'fim']),
    deslocamentoMs: inteiro(o.deslocamentoMs, juntar(caminho, 'deslocamentoMs'), 0),
    duracaoMs: inteiro(o.duracaoMs, juntar(caminho, 'duracaoMs'), 1),
  };
}

function lerOrigem(valor: unknown, caminho: string): Origem {
  const o = objetoObrigatorio(valor, caminho);
  const tipo = escolha(o.tipo, juntar(caminho, 'tipo'), ['arquivo', 'pasta']);
  somenteCampos(o, caminho, ['tipo', 'caminho']);
  return { tipo, caminho: texto(o.caminho, juntar(caminho, 'caminho')) };
}

/** `{ inicioMs, fimMs }`, os dois inteiros ≥ 0; sem o campo, ou com os dois 0, `undefined` (o item fica sem cortes). */
function lerCortes(valor: unknown, caminho: string): Cortes | undefined {
  if (valor === undefined) return undefined;
  const o = objeto(valor, caminho);
  somenteCampos(o, caminho, ['inicioMs', 'fimMs']);
  const inicioMs = inteiro(o.inicioMs, juntar(caminho, 'inicioMs'), 0);
  const fimMs = inteiro(o.fimMs, juntar(caminho, 'fimMs'), 0);
  return inicioMs === 0 && fimMs === 0 ? undefined : { inicioMs, fimMs };
}

/** `true` ou `false`; sem o campo, `false`. */
function lerBooleano(valor: unknown, caminho: string): boolean {
  if (valor === undefined) return false;
  if (typeof valor !== 'boolean') throw erroNoCampo(caminho, `deve ser true ou false, não ${valorEm(valor)}`);
  return valor;
}

/** 8 hexadecimais que ainda não estão em `usados` (e passam a estar). */
function novoId(usados: Set<string>): string {
  let id: string;
  do {
    id = randomUUID().slice(0, 8);
  } while (usados.has(id));
  usados.add(id);
  return id;
}

function lerItem(valor: unknown, caminho: string, usados: Set<string>): ItemModelo {
  const o = objeto(valor, caminho);
  const campo = (nome: string): string => juntar(caminho, nome);

  const tipo = escolha(o.tipo, campo('tipo'), ['gravado', 'live', 'rede']);
  somenteCampos(o, caminho, tipo === 'gravado' ? CAMPOS_GRAVADO : tipo === 'live' ? CAMPOS_LIVE : CAMPOS_REDE);

  const base = {
    id: o.id === undefined ? novoId(usados) : texto(o.id, campo('id')),
    nome: texto(o.nome, campo('nome')),
    inicio: lerInicio(o.inicio, campo('inicio')),
    // Sem transição escrita, corte (como no ensaio de bancada); um "transicao" digitado errado já foi recusado acima.
    transicao: o.transicao === undefined ? ({ tipo: 'corte' } as const) : lerTransicao(o.transicao, campo('transicao')),
    gravar: lerBooleano(o.gravar, campo('gravar')),
    gcs: o.gcs === undefined ? [] : lista(o.gcs, campo('gcs')).map((gc, i) => lerGc(gc, `${campo('gcs')}[${i}]`)),
  };

  if (tipo === 'gravado') {
    const origem = lerOrigem(o.origem, campo('origem'));
    const cortes = lerCortes(o.cortes, campo('cortes'));
    // Sem cortes, sem a chave (nem `undefined`): a grade é comparada com `isDeepStrictEqual`.
    return cortes === undefined ? { ...base, tipo, origem } : { ...base, tipo, origem, cortes };
  }

  if (tipo === 'rede') {
    // Sem arquivo, input nem reserva, e sem gravar nem GC: a Rede Minas só fica no ar.
    if (base.gravar) throw erroNoCampo(campo('gravar'), 'o item Rede Minas não grava (use false ou tire o campo)');
    if (base.gcs.length > 0) throw erroNoCampo(campo('gcs'), 'o item Rede Minas não tem GCs (use [] ou tire o campo)');
    return { ...base, tipo };
  }

  const input = textoOuNumero(o.input, campo('input'));
  const limite = lerHorario(o.limite, campo('limite'));
  // 'HH:MM:SS' tem sempre o mesmo tamanho: a ordem do texto é a ordem do horário.
  if (base.inicio.tipo === 'fixo' && limite <= base.inicio.horario) {
    throw erroNoCampo(campo('limite'), 'o limite precisa ser depois do início (nada passa da meia-noite)');
  }
  const reserva = o.reserva === undefined || o.reserva === null ? null : lerOrigem(o.reserva, campo('reserva'));
  return { ...base, tipo, input, limite, reserva };
}

/** O id que o item escreveu (se escreveu): os ids gerados não podem repetir nenhum deles, nem os dos itens seguintes. */
function idEscrito(item: unknown): string | undefined {
  const id = typeof item === 'object' && item !== null ? (item as Objeto).id : undefined;
  return typeof id === 'string' ? id.trim() : undefined;
}

/**
 * Os itens do JSON, com o `caminho` do campo da lista nas mensagens (`itens`). Item sem `id` ganha 8 hexadecimais que
 * nenhum outro item da lista usa. Um id repetido escrito por quem mandou não é erro de leitura: a validação o recusa.
 */
export function lerItens(json: unknown, caminho: string): ItemModelo[] {
  if (json === undefined) throw erroNoCampo(caminho, 'obrigatório');
  const itens = lista(json, caminho);
  const usados = new Set(itens.map(idEscrito).filter((id): id is string => id !== undefined));
  return itens.map((item, i) => lerItem(item, `${caminho}[${i}]`, usados));
}

/** As gravações do JSON; sem a lista, nenhuma. */
export function lerGravacoes(json: unknown, caminho: string): GravacaoModelo[] {
  if (json === undefined) return [];
  return lista(json, caminho).map((valor, i) => {
    const item = `${caminho}[${i}]`;
    const o = objeto(valor, item);
    somenteCampos(o, item, ['horario', 'comando']);
    return {
      horario: lerHorario(o.horario, juntar(item, 'horario')),
      comando: escolha(o.comando, juntar(item, 'comando'), ['iniciar', 'parar']),
    };
  });
}

/**
 * A versão que a tela leu (`versao.ts`): um número inteiro; `null`, "o dia não tinha modelo"; ou nada, e o PUT não
 * confere (curl, ensaio).
 */
function lerVersao(valor: unknown, caminho: string): number | null | undefined {
  if (valor === undefined || valor === null) return valor;
  if (typeof valor !== 'number' || !Number.isSafeInteger(valor)) {
    throw erroNoCampo(caminho, `deve ser um número inteiro ou null, não ${valorEm(valor)}`);
  }
  return valor;
}

/** O corpo `{ itens, gravacoes?, versao? }` de um PUT. Um corpo que não é objeto é dito como `itens` que falta. */
export function lerCorpoDeItens(corpo: unknown): {
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  versao: number | null | undefined;
} {
  if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
    throw erroNoCampo('itens', 'obrigatório (o corpo precisa ser um objeto { "itens": [ ... ] })');
  }
  const o = corpo as Objeto;
  somenteCampos(o, '', ['itens', 'gravacoes', 'versao']);
  return {
    itens: lerItens(o.itens, 'itens'),
    gravacoes: lerGravacoes(o.gravacoes, 'gravacoes'),
    versao: lerVersao(o.versao, 'versao'),
  };
}

/** O corpo `{ substituir? }` do POST que gera a grade de uma data; sem corpo, `substituir` é `false`. */
export function lerCorpoDeGerar(corpo: unknown): { substituir: boolean } {
  if (corpo === undefined) return { substituir: false };
  if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
    throw erroNoCampo('substituir', 'o corpo precisa ser um objeto { "substituir": true } ou ficar vazio');
  }
  const o = corpo as Objeto;
  somenteCampos(o, '', ['substituir']);
  return { substituir: lerBooleano(o.substituir, 'substituir') };
}
