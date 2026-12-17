/**
 * O que a API devolve e recebe, espelhado à mão (a web não importa nada de `api/`). Cada tipo diz de que arquivo da API
 * vem: se lá mudar, muda aqui. Datas são 'AAAA-MM-DD'; horários, 'HH:MM:SS'; instantes, ms desde a época.
 */

/** 'HH:MM:SS', hora de Brasília (`api/src/grades/horarios.ts`). */
export type Horario = string;

/** ms desde a época (`api/src/motor/tipos.ts`). */
export type Instante = number;

// ---------------------------------------------------------------------------------------------------------------------
// Motor e grades
// ---------------------------------------------------------------------------------------------------------------------

/** `api/src/motor/tipos.ts` */
export type Transicao =
  | { tipo: 'corte' }
  | { tipo: 'fade'; duracaoMs: number }
  | { tipo: 'stinger'; numero: 1 | 2 | 3 | 4 };

/** `api/src/motor/tipos.ts`: uma ação de GC de um item, a partir do início ou do fim dele. */
export interface AcaoGc {
  gcPadraoId: string;
  referencia: 'inicio' | 'fim';
  deslocamentoMs: number;
  duracaoMs: number;
}

/** `api/src/motor/tipos.ts` */
export type Desfecho = 'ok' | 'cortadoPorFixo' | 'pulado' | 'falhou' | 'limite' | 'encerrada' | 'semSinal' | 'reserva';

/** `api/src/motor/tipos.ts` */
export type Fonte =
  | { tipo: 'redeMinas' }
  | { tipo: 'contingencia' }
  | { tipo: 'gravado'; itemId: string; caminho: string }
  | { tipo: 'reserva'; itemId: string; caminho: string }
  | { tipo: 'live'; itemId: string; input: string };

/** `api/src/midia/episodio.ts`: de onde vem o vídeo de um item gravado. */
export type Origem = { tipo: 'arquivo'; caminho: string } | { tipo: 'pasta'; caminho: string };

/** `api/src/midia/arquivos.ts` */
export interface InfoArquivo {
  caminho: string;
  /** ms desde 1970. */
  modificadoEm: Instante;
  /** Bytes. */
  tamanho: number;
}

/** `api/src/midia/episodio.ts`: o vídeo escolhido, com a duração que o ffprobe leu. */
export interface Episodio extends InfoArquivo {
  duracaoMs: number;
}

interface ItemModeloBase {
  id: string;
  nome: string;
  inicio: { tipo: 'fixo'; horario: Horario } | { tipo: 'emSeguida' };
  transicao: Transicao;
  gravar: boolean;
  gcs: AcaoGc[];
}

/** `api/src/grades/tipos.ts`: quanto tirar do arquivo gravado, no começo e no fim (ms inteiros, ≥ 0). */
export interface Cortes {
  inicioMs: number;
  fimMs: number;
}

/** `api/src/grades/tipos.ts`: um vídeo gravado; o arquivo vem da `origem`. */
export interface ItemModeloGravado extends ItemModeloBase {
  tipo: 'gravado';
  origem: Origem;
  /** Ausente quando não há corte (nunca `{ inicioMs: 0, fimMs: 0 }`). */
  cortes?: Cortes;
}

/** `api/src/grades/tipos.ts`: uma live (uma entrada do vMix, SRT ou SDI), com a `reserva` que entra se o sinal não vier. */
export interface ItemModeloLive extends ItemModeloBase {
  tipo: 'live';
  input: string;
  limite: Horario;
  reserva: Origem | null;
}

/**
 * `api/src/grades/tipos.ts`: a Rede Minas no ar do início do item até o próximo item de horário fixo (no último item, a
 * grade acaba no início dele). Sem arquivo, input nem reserva; a API só aceita `gravar: false` e `gcs: []`.
 */
export interface ItemModeloRede extends ItemModeloBase {
  tipo: 'rede';
}

/** `api/src/grades/tipos.ts` */
export type ItemModelo = ItemModeloGravado | ItemModeloLive | ItemModeloRede;

/** `api/src/grades/tipos.ts`: iniciar ou parar a gravação do vMix num horário. */
export interface GravacaoModelo {
  horario: Horario;
  comando: 'iniciar' | 'parar';
}

/** `api/src/grades/tipos.ts`: a grade de um dia da semana (0 = domingo ... 6 = sábado). */
export interface ModeloDoDia {
  diaSemana: number;
  itens: ItemModelo[];
  gravacoes: GravacaoModelo[];
  /** Vai de volta no PUT para a API conferir; `null`: o dia não tem modelo. */
  versao: number | null;
}

/** `api/src/grades/tipos.ts`: o que o armar fixou de um item. */
export type Congelado =
  | { tipo: 'gravado'; arquivo: Episodio }
  | { tipo: 'live'; inputKey: string; reserva: Episodio | null }
  | { tipo: 'rede' };

/** `api/src/grades/tipos.ts`: um item da grade de uma data; `congelado` só existe na grade armada. */
export type ItemDia = ItemModelo & { congelado: Congelado | null };

/** `api/src/grades/tipos.ts`: um trecho da grade, aberto quando ela foi continuada a partir de `primeiroItemId`. */
export interface Trecho {
  primeiroItemId: string;
  abertoEm: Instante;
}

/** `api/src/grades/tipos.ts`: a grade de uma data. */
export interface GradeSalva {
  data: string;
  armada: boolean;
  armadaEm: number | null;
  itens: ItemDia[];
  gravacoes: GravacaoModelo[];
  /** Os trechos abertos por continuação, do mais antigo ao atual; `[]`: a grade inteira é um trecho. */
  trechos: Trecho[];
  /** Vai de volta no PUT para a API conferir. */
  versao: number;
}

/** `api/src/grades/tipos.ts`: um arquivo da prévia: o do gravado, ou o da reserva da live. */
export interface PreviaDoArquivo {
  arquivo: InfoArquivo | null;
  /** O episódio tem mais de 7 dias na data da grade. */
  antigo: boolean;
  /** Por que não há arquivo (pasta vazia, arquivo que sumiu...). */
  erro: string | null;
  /** Só na grade armada, origem pasta: o que a pasta escolheria agora, se não é o congelado. */
  maisNovo: InfoArquivo | null;
}

/** `api/src/grades/tipos.ts`: o que cada item da grade teria no ar. */
export interface Previa extends PreviaDoArquivo {
  itemId: string;
  /** A reserva da live; `null` sem reserva (e sempre no gravado). */
  reserva: PreviaDoArquivo | null;
}

/** `api/src/grades/excecoes.ts`: o que a grade da data mudou do modelo de onde veio. */
export interface Excecoes {
  itens: Record<string, 'incluido' | 'alterado'>;
  /** Os nomes dos itens do modelo que a grade tirou. */
  tirados: string[];
}

/**
 * `api/src/grades/tipos.ts`: se a grade da data pode ser continuada agora. Pode: se continuar fecha na hora o motor do
 * trecho anterior, que terminou no manual, e o instante a partir do qual o primeiro item novo pode começar. Não pode: o
 * motivo, com o texto que `POST /api/grades/:data/continuar` daria.
 */
export type EstadoDaContinuacao =
  | { pode: true; fechaOManual: boolean; minimo: Instante; terminouEm: Instante }
  | { pode: false; motivo: string };

/** `api/src/grades/grades.service.ts`: a resposta de `GET /api/grades/:data`. */
export interface GradeDaTela {
  grade: GradeSalva;
  previa: Previa[];
  excecoes: Excecoes;
  /** Se a grade pode ser continuada agora (`ArmadaService.estadoDaContinuacao`). */
  continuacao: EstadoDaContinuacao;
}

/** `api/src/grades/grades.service.ts`: uma linha de `GET /api/grades?de=&ate=`. */
export interface ResumoDaGrade {
  data: string;
  armada: boolean;
  /** Quantos itens. */
  itens: number;
  /** O horário fixo do primeiro item; `null` se a grade não tem itens. */
  primeiro: Horario | null;
}

/** `api/src/grades/plano.ts`: o vídeo que o item levaria ao ar; `duracaoMs` é `null` se o ffprobe não leu. */
export type ArquivoPrevisto = InfoArquivo & { duracaoMs: number | null; antigo: boolean };

/** `api/src/grades/plano.ts`: um item da grade no plano previsto. */
export interface ItemPrevisto {
  itemId: string;
  inicio: Instante;
  fim: Instante;
  desfecho: Desfecho;
  /** O gravado: o vídeo que entraria (`null`: não achou). A live não tem. */
  arquivo: ArquivoPrevisto | null;
  /** A live: a reserva que entraria (`null`: sem reserva ou não achou). O gravado não tem. */
  reserva: ArquivoPrevisto | null;
}

/** `api/src/grades/plano.ts`: horários, contingências, conflitos e problemas de uma grade ou modelo antes de armar. */
export interface PlanoPrevisto {
  data: string;
  itens: ItemPrevisto[];
  /** A contingência entre itens: entre o início do primeiro e o fim do último. */
  contingencias: Array<{ inicio: Instante; fim: Instante }>;
  /** Os de gravação não são de um item (`itemId` `null`). */
  conflitos: Array<{ itemId: string | null; texto: string }>;
  /** O que impede o item de ir ao ar como está. */
  problemas: Array<{ itemId: string; texto: string }>;
}

// ---------------------------------------------------------------------------------------------------------------------
// No ar
// ---------------------------------------------------------------------------------------------------------------------

/** `api/src/no-ar/situacao.ts`: onde está o dia. */
export type FaseDoDia = 'semGrade' | 'antes' | 'preparo' | 'noAr' | 'encerrada';

/** `api/src/no-ar/situacao.ts`: uma linha da "Grade de hoje": um item, ou a contingência entre itens. */
export interface LinhaDoDia {
  tipo: 'item' | 'contingencia';
  itemId: string | null;
  nome: string | null;
  inicio: Instante;
  fim: Instante;
  /** O item: o desfecho da janela dele. A contingência: `null`. */
  desfecho: Desfecho | null;
  /** O texto do conflito do item no plano nominal; `null` sem conflito (e na contingência). */
  conflito: string | null;
}

/** `api/src/runtime/vigia-do-vmix.ts`: em que pé está o vMix para o vigia. */
export type SituacaoDoVmix = 'ok' | 'semResposta' | 'esperandoLogin' | 'abrindo' | 'reabrindo' | 'naoReabriu';

/** `api/src/runtime/vigia-do-vmix.ts` (`EstadoDoVigia`). */
export interface EstadoDoVigia {
  situacao: SituacaoDoVmix;
  /** Fora de `ok`, o início da falta (a última resposta do vMix); em `ok`, quando a falta fechou (0: nenhuma). */
  desde: Instante;
  tentativas: number;
}

/** `api/src/no-ar/situacao.ts`: `GET /api/no-ar`. */
export interface SituacaoNoAr {
  agora: Instante;
  fase: FaseDoDia;
  /** A data da grade da tela; `null` em `semGrade`. */
  data: string | null;
  inicioDaGrade: Instante | null;
  fimDaGrade: Instante | null;
  manual: boolean;
  /** Desde quando o operador assumiu o manual; `null` fora do manual ou sem saber. */
  manualDesde: Instante | null;
  /** O texto dos avisos: "Missa no ar", "contingência no ar até 11h05 (reserva de Missa)"... */
  noAr: string | null;
  /** O trecho da linha do tempo de agora; `itemId` e `nome` são `null` fora de um item. */
  atual: {
    itemId: string | null;
    nome: string | null;
    fonte: Fonte['tipo'];
    inicio: Instante | null;
    fim: Instante | null;
  } | null;
  /** O primeiro item que começa depois de agora. */
  proximo: { itemId: string; nome: string; inicio: Instante } | null;
  lista: LinhaDoDia[];
  /** `presente` é `null` quando não se sabe. */
  sinais: Array<{ input: string; presente: boolean | null }>;
  /** Se o vMix está gravando, pela última leitura; `null` se não se sabe. */
  gravando: boolean | null;
  /** Os GCs no ar e o fim da ação de cada um (`null`: nenhuma ação o põe no ar agora). */
  gcsNoAr: Array<{ gcPadraoId: string; ate: Instante | null }>;
  /**
   * O vigia do vMix: `null` sem vigia (sem `vmix.reabrir` na configuração), sem grade em andamento ou em manual; senão a
   * situação dele (`ok` quando o vMix responde).
   */
  vmix: EstadoDoVigia | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Serviços de fora, vMix e NTV-GC
// ---------------------------------------------------------------------------------------------------------------------

/** `api/src/conferencia/conferencia.service.ts` */
export interface EstadoDeUmServico {
  ok: boolean;
  motivo: string | null;
}

/**
 * `api/src/conferencia/conferencia.ts`: o ponto "Avisos" da tela No ar. `ok` `null` é o ponto cinza (desligada ou
 * aguardando). A URL e a chave da central nunca chegam: só o texto e o motivo.
 */
export interface EstadoDaCentralNaTela {
  ok: boolean | null;
  /** Como o ponto se diz: 'ok', 'desligada', 'aguardando', 'chave recusada', 'monitor não cadastrado', 'sem resposta desde 10h47'. */
  texto: string;
  /** O que fazer, ou por que está assim (a tela o mostra ao passar o mouse). */
  motivo: string | null;
}

/**
 * `api/src/conferencia/conferencia.service.ts`: `GET /api/servicos`; a central de avisos vem sempre (desligada é um
 * estado). A API manda também `telegram: null`, só para as telas abertas antes da atualização: fora daqui de propósito.
 */
export interface EstadoDosServicos {
  vmix: EstadoDeUmServico;
  ntvGc: EstadoDeUmServico;
  avisos: EstadoDaCentralNaTela;
}

/** `api/src/adaptadores/ntv-gc.ts`: um GC padrão do NTV-GC (`GET /api/gcs`). */
export interface GcPadrao {
  id: string;
  nome: string | null;
  ativo: boolean;
}

/** `api/src/servico/vmix.controller.ts`: um input do vMix (`GET /api/vmix/inputs`). */
export interface InputDoVmix {
  numero: number;
  key: string;
  titulo: string;
  tipo: string;
}

/** `api/src/adaptadores/vmix/inputs.ts` */
export type PapelFixo = 'redeMinas' | 'contingencia' | 'telaSeguranca';

/** `api/src/servico/vmix.controller.ts`: um dos três inputs fixos como o vMix o tem agora (`GET /api/vmix/fixos`). */
export interface InputFixo {
  papel: PapelFixo;
  /** Como a configuração o escreve: número, key ou título. */
  ref: string;
  /** `null` se o vMix não tem esse input. */
  numero: number | null;
  titulo: string | null;
  /** Por que o input não serve (numa linha); `null` se serve. */
  problema: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Arquivos
// ---------------------------------------------------------------------------------------------------------------------

/** `api/src/midia/arquivos.controller.ts`: um vídeo da pasta que a tela está mostrando. */
export interface VideoDaPasta {
  caminho: string;
  nome: string;
  modificadoEm: Instante;
  tamanho: number;
  /** Só a que já está no cache; `null` até a tela pedir `GET /api/arquivos/duracao`. */
  duracaoMs: number | null;
  /** É o que um item de pasta tocaria hoje. */
  maisNovo: boolean;
}

/** `api/src/midia/arquivos.controller.ts`: `GET /api/arquivos`; sem `pasta`, as raízes (`midia.pastas`). */
export interface ConteudoDePasta {
  pasta: string | null;
  /** A pasta de cima (caminho inteiro), se ainda está numa raiz; `null` numa raiz (e na tela das raízes). */
  acima: string | null;
  /**
   * Caminhos inteiros, não nomes: sem `pasta`, as raízes; com `pasta`, as subpastas dela ('D:\Programas\Missa'), em
   * ordem de nome.
   */
  pastas: string[];
  /** O `caminho` de cada vídeo é inteiro; o `nome`, só o do arquivo. */
  videos: VideoDaPasta[];
}

/** `api/src/midia/arquivos.controller.ts`: o que uma origem tocaria (`GET /api/arquivos/origem`). */
export interface PreviaDeOrigem {
  arquivo: InfoArquivo | null;
  duracaoMs: number | null;
  antigo: boolean;
  erro: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Conferência, registro e configuração
// ---------------------------------------------------------------------------------------------------------------------

/** `api/src/conferencia/conferencia.ts`: `POST /api/conferencia`. */
export interface ResultadoConferencia {
  data: string;
  /** Quando a conferência rodou. */
  em: Instante;
  problemas: string[];
  observacoes: string[];
}

/** `api/src/registro/registro.service.ts`: um item da grade que já terminou, com o previsto e o real. */
export interface ItemDoRegistro {
  itemId: string;
  nome: string;
  tipo: ItemModelo['tipo'];
  previstoInicio: Horario;
  previstoFim: Horario;
  realInicio: Horario;
  realFim: Horario;
  /** Quando entrou no ar de fato; `null` se não chegou a entrar. */
  noArDesde: Horario | null;
  desfecho: Desfecho;
  /** O `desfecho` em texto para o operador. */
  resultado: string;
}

/** `api/src/registro/registro.service.ts` */
export type ResultadoDoGc = 'ok' | 'não foi ao ar' | 'falhou';

/** `api/src/registro/registro.service.ts`: uma ação de GC de um item que já terminou. */
export interface GcDoRegistro {
  itemId: string;
  /** O nome do item. */
  item: string;
  /** O id do GC padrão. */
  gc: string;
  previsto: Horario;
  /** `null` (junto com `realFim`) se o GC não chegou a ir ao ar. */
  realInicio: Horario | null;
  realFim: Horario | null;
  resultado: ResultadoDoGc;
}

/** `api/src/registro/registro.service.ts`: uma linha do registro de eventos da data. */
export interface EventoDoRegistro {
  em: Horario;
  tipo: string;
  texto: string;
}

/** `api/src/registro/registro.service.ts`: `GET /api/registro/:data`. */
export interface RegistroDoDia {
  data: string;
  itens: ItemDoRegistro[];
  gcs: GcDoRegistro[];
  eventos: EventoDoRegistro[];
}

/** `api/src/motor/tipos.ts`: os tempos do motor, todos em ms. */
export interface Tempos {
  avisoSemSinalMs: number;
  reservaAposMs: number;
  quedaParaContingenciaMs: number;
  esperaVoltaMs: number;
  liveEstavelMs: number;
  preCarregarMs: number;
  retomarMinimoRestanteMs: number;
  retentarFonteFixaMs: number;
  retentarGcMs: number;
  retentarArquivoMs: number;
  avisoInstavelIntervaloMs: number;
  voltouEstavelMs: number;
  fimDoVideoMudouMs: number;
  trocaNoFimMs: number;
  leituraDoVideoMs: number;
  antecipacaoSaidaMs: number;
  videoMaximoContingenciaMs: number;
}

/**
 * `api/src/servico/saude.controller.ts`: `GET /api/configuracao`; a central de avisos só diz se está ligada e o ambiente.
 * A API manda também `telegram` e `sinalDeVida` com `configurado: false`, só para as telas abertas antes da
 * atualização: fora daqui de propósito.
 */
export interface ConfiguracaoPublica {
  vmix: {
    url: string;
    /** Como a configuração escreve cada input fixo: número, key ou título. */
    inputs: Record<PapelFixo, string>;
    pastaSnapshots: string;
    pastaGravacoes: string | null;
    /** A tarefa agendada do Windows que reabre o vMix, o programa dele e o preset; `null` = o playout não reabre o vMix. */
    reabrir: { tarefa: string; programa: string; preset: string } | null;
  };
  ntvGc: { url: string };
  /** A URL e a chave da central ficam no ambiente do serviço e nunca saem. */
  avisos: { ligada: boolean; ambiente: string };
  tempos: Tempos;
  servico: { porta: number; banco: string };
  midia: { ffprobe: string; ffmpeg: string; pastas: string[] };
  conferencia: {
    /** `diaSemana` de 0 (domingo) a 6; `horario` 'HH:MM'. */
    semanal: { diaSemana: number; horario: string };
    espacoMinimoGb: number;
  };
}
