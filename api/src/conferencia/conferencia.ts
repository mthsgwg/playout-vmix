import { EstadoDaCentral, MONITOR_DO_SERVICO } from '../adaptadores/central-de-avisos';
import { GcPadrao } from '../adaptadores/ntv-gc';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import { conferirInputsFixos, PapelFixo, procurar } from '../adaptadores/vmix/inputs';
import { semGrade } from '../grades/grades.service';
import { dataDe } from '../grades/horarios';
import { paraGradeDoMotor } from '../grades/para-o-motor';
import { textoDoConflito } from '../grades/textos';
import { GradeSalva, ItemDia, Previa } from '../grades/tipos';
import { ehErroDeVideoIlegivel, InfoArquivo, SistemaDeArquivos } from '../midia/arquivos';
import { Episodio, episodioAntigo, escolherEpisodio, nomeDe, Origem } from '../midia/episodio';
import { LeitorDeMidia } from '../midia/leitor-de-midia';
import { conflitos, diaMes, GradeDoDia, hora, Instante, Tempos } from '../motor';
import { motivoDe } from '../servico/erros';

/**
 * As conferências da grade de uma data, uma função por passo. Cada uma devolve o que achou (`Achados`), sem lançar o
 * que já se espera (vMix fora, arquivo que sumiu): isso vira uma linha. O que lançar mesmo assim é pego por `passo`.
 * Os textos saem como o operador os lê, nos avisos e na tela.
 */

/** O que a conferência diz de uma data: o que precisa de conserto e o que só vale saber. */
export interface ResultadoConferencia {
  data: string;
  /** Quando a conferência rodou. */
  em: Instante;
  problemas: string[];
  observacoes: string[];
}

/** O que um passo da conferência achou. */
export interface Achados {
  problemas: string[];
  observacoes: string[];
}

const nada = (): Achados => ({ problemas: [], observacoes: [] });

/** Os achados de vários passos, na ordem em que foram dados. */
export const juntar = (passos: readonly Achados[]): Achados => ({
  problemas: passos.flatMap((p) => p.problemas),
  observacoes: passos.flatMap((p) => p.observacoes),
});

/** Roda um passo; se ele lança (não era esperado), vira um problema que nomeia o passo, e os outros passos seguem. */
export async function passo(nome: string, conferir: () => Promise<Achados> | Achados): Promise<Achados> {
  try {
    return await conferir();
  } catch (erro) {
    return { problemas: [`conferência de ${nome} falhou: ${motivoDe(erro)}`], observacoes: [] };
  }
}

/** 'DD/MM HHhMM' do instante (hora de Brasília). */
const quando = (t: Instante): string => `${diaMes(dataDe(t))} ${hora(t)}`;

// ---------------------------------------------------------------------------------------------------------------------
// 1. Grade
// ---------------------------------------------------------------------------------------------------------------------

/** Sem grade na data, ou com a grade ainda rascunho. Quem chama para por aqui se não há grade (`null`). */
export function conferirGrade(data: string, grade: GradeSalva | null): Achados {
  const achados = nada();
  if (grade === null) achados.problemas.push(semGrade(data));
  else if (!grade.armada) achados.problemas.push('a grade não está armada');
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Arquivos
// ---------------------------------------------------------------------------------------------------------------------

export interface DependenciasDosArquivos {
  arquivos: SistemaDeArquivos;
  midia: LeitorDeMidia;
  /** O arquivo que cada item teria (a prévia da tela); só o rascunho a usa. */
  previa(grade: GradeSalva): Promise<Previa[]>;
}

/** Onde o episódio do arquivo de um item fica em `episodios`: o do gravado, ou a reserva da live. */
const chaveDoArquivo = (itemId: string, alvo: 'item' | 'reserva'): string => `${alvo}:${itemId}`;

/** A duração do arquivo pelo ffprobe, ou `null` (e um problema) se ele não a lê. */
async function lerDuracao(nome: string, caminho: string, midia: LeitorDeMidia, achados: Achados): Promise<number | null> {
  try {
    return await midia.duracaoMs(caminho);
  } catch (erro) {
    achados.problemas.push(`"${nome}": ${motivoDe(erro)}`);
    return null;
  }
}

function avisarSeAntigo(nome: string, arquivo: InfoArquivo, antigo: boolean, achados: Achados): void {
  if (!antigo) return;
  achados.observacoes.push(
    `"${nome}": o episódio ${nomeDe(arquivo.caminho)} é de ${diaMes(dataDe(arquivo.modificadoEm))} e pode ser repetido`,
  );
}

/**
 * Cada arquivo de um item armado: o episódio congelado e a origem de onde ele veio. A live só tem a reserva, e a Rede
 * Minas nenhum arquivo.
 */
function arquivosCongelados(item: ItemDia): Array<{ origem: Origem; episodio: Episodio }> {
  const { congelado } = item;
  if (item.tipo === 'gravado' && congelado?.tipo === 'gravado') return [{ origem: item.origem, episodio: congelado.arquivo }];
  if (item.tipo === 'live' && congelado?.tipo === 'live') {
    return item.reserva !== null && congelado.reserva !== null ? [{ origem: item.reserva, episodio: congelado.reserva }] : [];
  }
  if (item.tipo === 'rede' && congelado?.tipo === 'rede') return [];
  throw new Error(`o item "${item.nome}" está sem o que foi congelado ao armar`);
}

/** O arquivo congelado: existe, é o mesmo de quando foi armado, o ffprobe o abre; e avisa de episódio novo ou antigo. */
async function arquivoDaArmada(
  nome: string,
  origem: Origem,
  congelado: Episodio,
  data: string,
  deps: DependenciasDosArquivos,
  achados: Achados,
): Promise<void> {
  let atual: InfoArquivo | null = null;
  try {
    atual = await deps.arquivos.info(congelado.caminho);
  } catch {
    achados.problemas.push(`"${nome}": o arquivo ${congelado.caminho} não existe mais`);
  }
  if (atual !== null) {
    if (atual.tamanho !== congelado.tamanho || atual.modificadoEm !== congelado.modificadoEm) {
      achados.problemas.push(`"${nome}": o arquivo ${congelado.caminho} mudou depois de armar`);
    }
    await lerDuracao(nome, congelado.caminho, deps.midia, achados);
  }
  if (origem.tipo === 'pasta') await avisarSeHaEpisodioMaisNovo(nome, origem.caminho, congelado, deps.arquivos, achados);
  avisarSeAntigo(nome, congelado, episodioAntigo(congelado, data), achados);
}

/** A grade usa o episódio congelado; se a pasta já tem um vídeo mais novo que ele, o operador pode querer reescolher. */
async function avisarSeHaEpisodioMaisNovo(
  nome: string,
  pasta: string,
  congelado: Episodio,
  arquivos: SistemaDeArquivos,
  achados: Achados,
): Promise<void> {
  let maisNovo: InfoArquivo;
  try {
    maisNovo = await escolherEpisodio(arquivos, pasta);
  } catch (erro) {
    // A pasta não entra no ar: quem toca é o congelado (o arquivo dele é conferido acima), então nunca é problema. Pasta
    // que sumiu ou sem vídeo fica quieta; o vídeo que não deu para ler vira observação, porque podia ser justamente o
    // episódio mais novo que o operador esperava.
    if (ehErroDeVideoIlegivel(erro)) {
      achados.observacoes.push(`"${nome}": não deu para ver se há episódio mais novo (${motivoDe(erro)})`);
    }
    return;
  }
  if (maisNovo.caminho === congelado.caminho || maisNovo.modificadoEm <= congelado.modificadoEm) return;
  achados.observacoes.push(
    `"${nome}": há um episódio mais novo na pasta (${nomeDe(maisNovo.caminho)}, de ${quando(maisNovo.modificadoEm)}); ` +
      `a grade usa ${nomeDe(congelado.caminho)}`,
  );
}

/** O arquivo que a prévia achou para o item do rascunho, com a duração do ffprobe (que fica em `episodios`). */
async function arquivoDoRascunho(
  nome: string,
  chave: string,
  previa: { arquivo: InfoArquivo | null; antigo: boolean; erro: string | null },
  midia: LeitorDeMidia,
  achados: Achados,
  episodios: Map<string, Episodio>,
): Promise<void> {
  const { arquivo } = previa;
  if (arquivo === null) {
    achados.problemas.push(`"${nome}": ${previa.erro ?? 'não achei o arquivo'}`);
    return;
  }
  const duracaoMs = await lerDuracao(nome, arquivo.caminho, midia, achados);
  if (duracaoMs !== null) episodios.set(chave, { ...arquivo, duracaoMs });
  avisarSeAntigo(nome, arquivo, previa.antigo, achados);
}

/**
 * Cada arquivo da grade, um de cada vez (o ffprobe roda na máquina do vMix, que pode estar no ar).
 * - Armada: o congelado contra o disco (`arquivoDaArmada`).
 * - Rascunho: o que a prévia acha (o arquivo, ou o mais novo da pasta), mais o ffprobe só no que ela achou; as durações
 *   lidas ficam em `episodios` para os conflitos (um item sem duração fica de fora).
 */
export async function conferirArquivos(
  grade: GradeSalva,
  deps: DependenciasDosArquivos,
  episodios: Map<string, Episodio>,
): Promise<Achados> {
  const achados = nada();
  if (grade.armada) {
    for (const item of grade.itens) {
      for (const { origem, episodio } of arquivosCongelados(item)) {
        await arquivoDaArmada(item.nome, origem, episodio, grade.data, deps, achados);
      }
    }
    return achados;
  }

  const previas = await deps.previa(grade);
  for (const [i, item] of grade.itens.entries()) {
    const previa = previas[i];
    if (item.tipo === 'gravado') {
      await arquivoDoRascunho(item.nome, chaveDoArquivo(item.id, 'item'), previa, deps.midia, achados, episodios);
    } else if (item.tipo === 'live' && previa.reserva !== null) {
      await arquivoDoRascunho(item.nome, chaveDoArquivo(item.id, 'reserva'), previa.reserva, deps.midia, achados, episodios);
    }
  }
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Conflitos
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A grade do rascunho como o motor a lê, com as durações de `episodios`; `null` se falta a de algum arquivo. Passa pelo
 * mesmo `paraGradeDoMotor` da grade armada, com um congelado de mentira (o input da live vale como a key dela: só a
 * identidade importa para os conflitos); a Rede Minas leva o congelado dela, que é só o tipo.
 */
function gradeDoRascunho(grade: GradeSalva, episodios: ReadonlyMap<string, Episodio>): GradeDoDia | null {
  const itens: ItemDia[] = [];
  for (const item of grade.itens) {
    if (item.tipo === 'gravado') {
      const arquivo = episodios.get(chaveDoArquivo(item.id, 'item'));
      if (arquivo === undefined) return null;
      itens.push({ ...item, congelado: { tipo: 'gravado', arquivo } });
    } else if (item.tipo === 'rede') {
      itens.push({ ...item, congelado: { tipo: 'rede' } });
    } else {
      const reserva = item.reserva === null ? null : (episodios.get(chaveDoArquivo(item.id, 'reserva')) ?? undefined);
      if (reserva === undefined) return null;
      itens.push({ ...item, congelado: { tipo: 'live', inputKey: item.input, reserva } });
    }
  }
  return paraGradeDoMotor({ ...grade, itens });
}

/** Cada conflito do plano da grade (`conflitos` do motor) é um problema. Sem a duração de algum arquivo, uma observação. */
export function conferirConflitos(grade: GradeSalva, episodios: ReadonlyMap<string, Episodio>, tempos: Tempos): Achados {
  const achados = nada();
  if (grade.itens.length === 0) return achados;
  const doMotor = grade.armada ? paraGradeDoMotor(grade) : gradeDoRascunho(grade, episodios);
  if (doMotor === null) {
    achados.observacoes.push('conflitos de horário não conferidos: falta a duração de algum arquivo');
    return achados;
  }
  for (const conflito of conflitos(doMotor, tempos)) achados.problemas.push(textoDoConflito(conflito, doMotor));
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. vMix
// ---------------------------------------------------------------------------------------------------------------------

/**
 * O vMix, só lido: os inputs fixos da configuração, o input de cada live da grade (a key congelada, se armada; senão a
 * referência do item) e a saída externa. Fora do ar, um problema só.
 */
export async function conferirVmix(
  lerEstado: () => Promise<EstadoVmix>,
  inputsFixos: Record<PapelFixo, string>,
  grade: GradeSalva,
): Promise<Achados> {
  const achados = nada();
  let estado: EstadoVmix;
  try {
    estado = await lerEstado();
  } catch (erro) {
    achados.problemas.push(`vMix não responde (${motivoDe(erro)})`);
    return achados;
  }

  for (const { papel, problema } of conferirInputsFixos(estado, inputsFixos).problemas) {
    achados.problemas.push(`input fixo ${papel}: ${problema}`);
  }
  for (const item of grade.itens) {
    if (item.tipo !== 'live') continue;
    const congelado = grade.armada ? item.congelado : null;
    const ref = congelado?.tipo === 'live' ? congelado.inputKey : item.input;
    const existe =
      congelado?.tipo === 'live' ? estado.inputs.some((input) => input.key === ref) : 'key' in procurar(estado, ref);
    if (!existe) achados.problemas.push(`live "${item.nome}": o input ${ref} não existe no vMix`);
  }
  if (!estado.externo) achados.problemas.push('a saída externa (SDI) do vMix está desligada');
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. NTV-GC
// ---------------------------------------------------------------------------------------------------------------------

/** Cada GC que a grade usa existe e está ativo no NTV-GC: um problema por GC, não por ação. A lista é lida sempre. */
export async function conferirGcs(listar: () => Promise<GcPadrao[]>, grade: GradeSalva): Promise<Achados> {
  const achados = nada();
  let lista: GcPadrao[];
  try {
    lista = await listar();
  } catch (erro) {
    achados.problemas.push(`NTV-GC não responde (${motivoDe(erro)})`);
    return achados;
  }

  const porId = new Map(lista.map((gc) => [gc.id, gc]));
  const vistos = new Set<string>();
  for (const item of grade.itens) {
    for (const { gcPadraoId } of item.gcs) {
      if (vistos.has(gcPadraoId)) continue;
      vistos.add(gcPadraoId);
      const gc = porId.get(gcPadraoId);
      if (gc === undefined) achados.problemas.push(`GC ${gcPadraoId} (de "${item.nome}") não existe no NTV-GC`);
      else if (!gc.ativo) achados.problemas.push(`GC "${gc.nome ?? gc.id}" está desativado no NTV-GC`);
    }
  }
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 6. Disco
// ---------------------------------------------------------------------------------------------------------------------

/** O "GB" do Windows (o que o operador vê no Explorer e escreve na configuração): 1024³ bytes. */
const GB = 1024 ** 3;
/** Uma casa decimal, com vírgula: `12,3`. */
const emGb = (gb: number): string => gb.toFixed(1).replace('.', ',');

/** O espaço livre na pasta de gravações, só se algum item grava ou há um `iniciar`. */
export async function conferirDisco(
  arquivos: SistemaDeArquivos,
  grade: GradeSalva,
  pastaGravacoes: string | null,
  espacoMinimoGb: number,
): Promise<Achados> {
  const achados = nada();
  const grava = grade.itens.some((item) => item.gravar) || grade.gravacoes.some((g) => g.comando === 'iniciar');
  if (!grava) return achados;
  if (pastaGravacoes === null) {
    achados.observacoes.push('pasta de gravação não configurada (vmix.pastaGravacoes): espaço não conferido');
    return achados;
  }
  const livre = await arquivos.espacoLivre(pastaGravacoes);
  if (livre < espacoMinimoGb * GB) {
    achados.problemas.push(
      `pouco espaço para gravar em ${pastaGravacoes}: ${emGb(livre / GB)} GB livres (mínimo ${emGb(espacoMinimoGb)} GB)`,
    );
  }
  return achados;
}

// ---------------------------------------------------------------------------------------------------------------------
// 7. Central de avisos
// ---------------------------------------------------------------------------------------------------------------------

/** O ponto "Avisos" da tela No ar (`GET /api/servicos`). `ok` `null`: o ponto cinza (desligada ou aguardando). */
export interface EstadoDaCentralNaTela {
  ok: boolean | null;
  texto: string;
  /** O que fazer, ou por que está assim (a tela o mostra ao passar o mouse). */
  motivo: string | null;
}

/** O estado guardado da central como a tela o mostra. Nunca a URL nem a chave. */
export function estadoNaTela(estado: EstadoDaCentral): EstadoDaCentralNaTela {
  switch (estado.situacao) {
    case 'desligada':
      return {
        ok: null,
        texto: 'desligada',
        motivo: 'sem AVISOS_URL ou AVISOS_CHAVE no serviço: rode deploy\\avisos.bat',
      };
    case 'aguardando':
      return { ok: null, texto: 'aguardando', motivo: 'nenhum pedido à central ainda' };
    case 'respondendo':
      return { ok: true, texto: 'ok', motivo: null };
    case 'chaveRecusada':
      return {
        ok: false,
        texto: 'chave recusada',
        motivo: 'a central recusou a AVISOS_CHAVE: rode deploy\\avisos.bat com a chave certa',
      };
    case 'monitorNaoCadastrado':
      return {
        ok: false,
        texto: 'monitor não cadastrado',
        motivo: `o monitor ${MONITOR_DO_SERVICO} não está cadastrado no projeto da central`,
      };
    case 'semResposta':
      return {
        ok: false,
        texto: `sem resposta desde ${hora(estado.desde)}`,
        motivo: 'sem internet, proxy errado ou a central fora; os relatos esperam (até 100)',
      };
  }
}

/**
 * A central pelo estado guardado (como o último pedido a ela terminou), sem pedido à rede: chave recusada ou monitor
 * que falta é problema (nenhum aviso chega); desligada ou sem resposta, observação.
 */
export function conferirCentral(estado: EstadoDaCentral): Achados {
  const achados = nada();
  switch (estado.situacao) {
    case 'desligada':
      achados.observacoes.push('Central de avisos desligada: os avisos só vão para o log');
      break;
    case 'chaveRecusada':
      achados.problemas.push('Central de avisos recusou a chave (AVISOS_CHAVE)');
      break;
    case 'monitorNaoCadastrado':
      achados.problemas.push(`Central de avisos: o monitor ${MONITOR_DO_SERVICO} não está cadastrado`);
      break;
    case 'semResposta':
      achados.observacoes.push(`Central de avisos sem resposta desde ${hora(estado.desde)}`);
      break;
    case 'aguardando':
    case 'respondendo':
      break;
  }
  return achados;
}
