import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, UpdateResult } from 'typeorm';
import { escreverNoLog } from '../adaptadores/registrador';
import { EstadoVmix } from '../adaptadores/vmix/estado-vmix';
import {
  conferirEdicao,
  conflitos,
  diaMes,
  EdicaoRecusada,
  Fato,
  GradeDoDia,
  hora,
  Instante,
  linhaDoTempo,
  ProblemaEdicao,
  validarGrade,
} from '../motor';
import { PlayoutService } from '../no-ar/playout.service';
import { ConfigPlayout } from '../runtime/config';
import { descreverProblema } from '../runtime/textos-da-grade';
import { CONFIG, DEPENDENCIAS, DependenciasServico } from '../servico/dependencias';
import { falhar, motivoDe } from '../servico/erros';
import { TipoEvento } from '../servico/evento.entity';
import { EventosService } from '../servico/eventos.service';
import {
  conferirNovos,
  conferirTrechosEncerrados,
  daParteQueTerminou,
  estadoDoTrecho,
  SO_A_DE_HOJE,
  TrechoNoRuntime,
} from './continuacao';
import { GradeEntidade } from './grade.entity';
import { doBanco, semGrade } from './grades.service';
import { dataDe, instante, textoDaData } from './horarios';
import { paraGradeDoMotor } from './para-o-motor';
import { congelar, ContextoDeResolucao, reescolherPastas, vemDePasta } from './resolucao';
import { problemaDosCortes, textoDoConflito, textoDoProblemaDeEdicao } from './textos';
import { CHAVE_DO_DESFAZER, gravacoesDeTrechosEncerrados, itensDeTrechosEncerrados, trechoAtual } from './trechos';
import { Congelado, EstadoDaContinuacao, GradeSalva, GravacaoModelo, ItemDia, ItemModelo } from './tipos';
import { gradeMudou, proximaVersao } from './versao';

const JA_ARMADA = 'a grade já está armada';
const naoArmada = (data: string): string => `a grade de ${textoDaData(data)} não está armada`;
const quantosItens = (n: number): string => (n === 1 ? '1 item' : `${n} itens`);

/** Armar com a grade já no ar faria o motor nascer no meio dela e assumir o vMix: 409. */
function recusarSeJaComecou(data: string, itens: ItemModelo[], agora: Instante): void {
  const primeiro = itens[0].inicio;
  // O primeiro item sem horário fixo é recusado adiante, pelo `validarGrade`.
  if (primeiro.tipo !== 'fixo') return;
  const inicio = instante(data, primeiro.horario);
  if (agora < inicio) return;
  falhar(
    409,
    `a grade de ${diaMes(data)} já começou às ${hora(inicio)}; armar agora assumiria o vMix no meio dela. Tire os ` +
      'itens que já passaram e arme de novo',
  );
}

/**
 * Desarmar a grade que já começou apagaria o `congelado` dela, e sem ele o registro do que foi ao ar vira 404: 409.
 * No ar, quem recusa antes é o `PlayoutService.aplicar` (o caminho é "Assumir manual"), então aqui nunca se chega.
 */
function recusarDesarmarSeJaComecou(data: string, itens: ItemModelo[], agora: Instante): void {
  const primeiro = itens[0]?.inicio;
  if (primeiro?.tipo !== 'fixo' || agora < instante(data, primeiro.horario)) return;
  falhar(409, `a grade de ${textoDaData(data)} já começou; desarmar apagaria o registro dela`);
}

/** O item como o banco o devolve (`simple-json`): só o que o JSON guarda. */
const comoJson = (valor: unknown): unknown => JSON.parse(JSON.stringify(valor));

/** O que o `congelar` lê do item: a origem do gravado; o input e a reserva da live; da Rede Minas, nada (só o tipo). */
function oQueCongelaLe(item: ItemModelo): unknown {
  switch (item.tipo) {
    case 'gravado':
      return comoJson({ tipo: item.tipo, origem: item.origem });
    case 'live':
      return comoJson({ tipo: item.tipo, input: item.input, reserva: item.reserva });
    case 'rede':
      return { tipo: item.tipo };
  }
}

/**
 * O congelado guardado, se o item novo tem o mesmo id, o mesmo tipo e o mesmo que o `congelar` lê (a origem do
 * gravado; o input e a reserva da live; da Rede Minas, nada); senão `null`. Nome, início, limite, cortes e o resto
 * mudam sem congelar de novo (o episódio é o mesmo): o episódio mais novo de uma pasta só entra pelo reescolher.
 */
function congeladoQueServe(novo: ItemModelo, guardados: ReadonlyMap<string, ItemDia>): Congelado | null {
  const guardado = guardados.get(novo.id);
  if (guardado === undefined || guardado.congelado === null) return null;
  return isDeepStrictEqual(oQueCongelaLe(novo), oQueCongelaLe(guardado)) ? guardado.congelado : null;
}

/**
 * A grade armada: armar (congelar episódios, durações e o input das lives), desarmar e editar, inclusive a que está no
 * ar, dentro das regras de edição do motor. Cada mudança vai ao banco num comando condicionado ao estado lido (armada
 * ou não) e depois grava um evento. O evento é registro, não estado: se ele não grava, o log diz e o pedido responde
 * 200 do mesmo jeito. As mudanças de uma data vão uma de cada vez.
 *
 * O runtime fica sempre do lado seguro do banco. Armar grava antes e só então põe a grade no runtime
 * (`recarregar`): enquanto não está lá, nenhum motor nasce dela. Desarmar e editar fazem o contrário: trocam a grade
 * do runtime primeiro (`PlayoutService.aplicar`, síncrono com a decisão "está no ar?") e gravam depois; se a gravação
 * não acontece, o runtime volta ao banco (`desfazer`). Assim um motor que nasça no meio de um desarmar nunca nasce da
 * grade desarmada, e um que nasça no meio de uma edição nasce da grade editada.
 */
@Injectable()
export class ArmadaService {
  /** Por data, o fim da última mudança na fila (nunca rejeita). */
  private readonly filas = new Map<string, Promise<void>>();

  constructor(
    @InjectRepository(GradeEntidade) private readonly repositorio: Repository<GradeEntidade>,
    @Inject(DEPENDENCIAS) private readonly dependencias: DependenciasServico,
    @Inject(CONFIG) private readonly config: ConfigPlayout,
    private readonly playout: PlayoutService,
    private readonly eventos: EventosService,
  ) {}

  /**
   * Congela todos os itens (o vMix é lido uma vez, só se a grade tem live) e arma, num comando só. Recusa: sem grade
   * 404; armada 409; sem itens 400; já começou 409; vMix fora ou item que não congela 422 (com todos os itens que
   * falharam); cortes que não deixam nada do episódio, ou grade que o motor não aceita, 400. Devolve a grade e os
   * conflitos do plano, em texto (avisam, não recusam).
   */
  armar(data: string): Promise<{ grade: GradeSalva; conflitos: string[] }> {
    return this.umaPorVez(data, () => this.armarJa(data));
  }

  /**
   * Volta a grade a rascunho, sem nada congelado. Não armada 409; no ar 409 (lá o caminho é "Assumir manual"); que já
   * começou 409 (o registro dela vem do congelado).
   */
  desarmar(data: string): Promise<GradeSalva> {
    return this.umaPorVez(data, () => this.desarmarJa(data));
  }

  /**
   * O PUT da grade armada, com os itens já conferidos (`problemasDosItens`). O item com o mesmo id e a mesma origem
   * (a live: o mesmo input e a mesma reserva) do guardado fica com o congelado dele, mesmo com outro nome, início,
   * limite ou outros cortes, sem ir ao disco, ao ffprobe nem ao vMix; os outros são congelados agora. Com `versao` (a
   * que a tela leu), outra versão na vez desta edição é 409, antes de congelar e de mexer no runtime. Desarmada antes
   * da vez desta edição: 409. Na grade continuada, só o trecho atual muda: o que é dos trechos encerrados vem igual
   * (409, `conferirTrechosEncerrados`), o trecho atual passa a começar no primeiro item depois deles, e a lista sem
   * nenhum item do trecho atual desfaz a continuação (`desfazerContinuacao`).
   */
  editar(data: string, itens: ItemModelo[], gravacoes: GravacaoModelo[], versao?: number): Promise<GradeSalva> {
    return this.umaPorVez(data, () => this.editarJa(data, itens, gravacoes, versao));
  }

  /**
   * Escolhe de novo o episódio das origens `pasta` do item (a do gravado, a reserva da live) e segue o caminho da
   * edição. Não armada 409; item que não existe 404; item de um trecho encerrado 409; item sem pasta 400.
   */
  reescolher(data: string, itemId: string): Promise<GradeSalva> {
    return this.umaPorVez(data, () => this.reescolherJa(data, itemId));
  }

  /**
   * Continua a grade armada de hoje que já terminou: acrescenta os itens e as gravações novos (`itens`, já lidos pelo
   * `lerCorpoDeItens`) depois dos que já existem, e abre com eles um trecho novo, que vai ao ar como uma grade comum,
   * com a Rede Minas até o primeiro item novo. Sem grade 404; as recusas de `estadoDaContinuacao` e a versão velha 409;
   * os itens novos como em `conferirNovos` (400 e 409); arquivo que não congela ou vMix fora com live 422. Com o motor
   * do trecho anterior ainda fechando no manual, fecha-o na hora. Se o evento não grava, 500: a continuação vale, mas
   * um reinício antes do primeiro item novo pode voltar ao manual.
   */
  continuar(data: string, itens: ItemModelo[], gravacoes: GravacaoModelo[], versao: number): Promise<GradeSalva> {
    return this.umaPorVez(data, () => this.continuarJa(data, itens, gravacoes, versao));
  }

  /**
   * Se a grade da data pode ser continuada agora, pelas mesmas regras de `continuar` (só lê): não armada, de outra
   * data, com o trecho atual que não terminou, ou com o motor dele ainda fechando fora do manual, o motivo da recusa (o
   * texto do 409). Sem grade, 404.
   */
  async estadoDaContinuacao(data: string): Promise<EstadoDaContinuacao> {
    return this.estadoDe(doBanco(await this.linhaDaData(data)), this.agora());
  }

  private async armarJa(data: string): Promise<{ grade: GradeSalva; conflitos: string[] }> {
    const linha = await this.linhaDaData(data);
    if (linha.armada) falhar(409, JA_ARMADA);
    if (linha.itens.length === 0) falhar(400, 'a grade não tem itens para armar');
    recusarSeJaComecou(data, linha.itens, this.agora());

    const estado = linha.itens.some((item) => item.tipo === 'live') ? await this.lerVmix() : null;
    const itens = await this.congelarItens(linha.itens, (item) => congelar(item, this.contexto(estado)));

    // O ffprobe pode ter levado segundos: a grade pode ter começado nesse meio-tempo.
    const agora = this.agora();
    recusarSeJaComecou(data, linha.itens, agora);
    const versao = proximaVersao(linha.atualizadoEm, agora);
    const grade: GradeSalva = {
      data,
      armada: true,
      armadaEm: agora,
      itens,
      gravacoes: linha.gravacoes,
      trechos: [],
      versao,
    };
    const doMotor = this.gradeValida(grade);
    const textos = conflitos(doMotor, this.config.tempos).map((c) => textoDoConflito(c, doMotor));

    // Condicionado a "não armada" e ao rascunho que foi lido: nem dois armar, nem um armar por cima de uma edição do
    // rascunho que chegou durante o ffprobe.
    const { affected } = await this.repositorio.update(
      { data, armada: false, atualizadoEm: linha.atualizadoEm },
      { armada: true, armadaEm: agora, itens, atualizadoEm: versao },
    );
    if (affected === 0) await this.recusarArmarQueMudou(data);
    // Armada no banco: o runtime a recebe antes do evento, que não desfaz nada se falhar.
    await this.playout.recarregar(data);
    await this.registrar(data, agora, 'armar', `grade de ${textoDaData(data)} armada (${quantosItens(itens.length)})`);
    return { grade, conflitos: textos };
  }

  private async desarmarJa(data: string): Promise<GradeSalva> {
    const linha = await this.linhaDaData(data);
    if (!linha.armada) falhar(409, naoArmada(data));

    const agora = this.agora();
    // No ar o motivo é o do `aplicar` (abaixo); fora do ar, a grade que já começou também não se desarma.
    if (this.playout.dataEmAndamento !== data) recusarDesarmarSeJaComecou(data, linha.itens, agora);
    const itens = linha.itens.map((item) => ({ ...item, congelado: null }));
    const versao = proximaVersao(linha.atualizadoEm, agora);
    // Sai do runtime antes de gravar (no ar, 409): daqui em diante nenhum motor nasce dela.
    this.playout.aplicar(data, null, agora);
    await this.gravarDepoisDeAplicar(data, () =>
      this.repositorio.update(
        { data, armada: true },
        { armada: false, armadaEm: null, itens, trechos: [], atualizadoEm: versao },
      ),
    );
    await this.playout.recarregar(data);
    await this.registrar(data, agora, 'desarmar', `grade de ${textoDaData(data)} desarmada`);
    // Só se desarma o que não começou: não há trecho aberto.
    return { data, armada: false, armadaEm: null, itens, gravacoes: linha.gravacoes, trechos: [], versao };
  }

  private async editarJa(
    data: string,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    versao: number | undefined,
  ): Promise<GradeSalva> {
    const atual = doBanco(await this.linhaDaData(data));
    // A grade armada só muda na vez da data (o rascunho, condicionado a "não armada", não a toca): conferida aqui, a
    // versão ainda é esta na gravação, e uma versão velha nunca chega ao runtime. Antes do "não armada": quem a
    // desarmou também a mudou.
    if (versao !== undefined && atual.versao !== versao) falhar(409, gradeMudou(data));
    if (!atual.armada) falhar(409, naoArmada(data));
    // Os itens dos trechos encerrados ficam como estão guardados; os do trecho atual vêm depois deles.
    const encerrados = conferirTrechosEncerrados(atual, itens, gravacoes);
    const doTrecho = itens.slice(encerrados.length);
    if (atual.trechos.length > 0 && doTrecho.length === 0) {
      return this.desfazerContinuacao(atual, encerrados);
    }
    const guardados = new Map(atual.itens.map((item) => [item.id, item]));
    const servem = new Map(doTrecho.map((item) => [item, congeladoQueServe(item, guardados)]));
    const lerOVmix = doTrecho.some((item) => item.tipo === 'live' && servem.get(item) === null);
    const estado = lerOVmix ? await this.lerVmix() : null;
    const novos = await this.congelarItens(
      doTrecho,
      async (item) => servem.get(item) ?? congelar(item, this.contexto(estado)),
    );
    // Tirado o primeiro item novo, o trecho atual começa no seguinte (e o `validarGrade` dele quer que seja fixo).
    const trechos = atual.trechos.map((trecho, i, todos) =>
      i < todos.length - 1 ? trecho : { ...trecho, primeiroItemId: novos[0].id },
    );
    return this.aplicarEdicao(atual, { ...atual, itens: [...encerrados, ...novos], gravacoes, trechos });
  }

  private async reescolherJa(data: string, itemId: string): Promise<GradeSalva> {
    const atual = doBanco(await this.linhaDaData(data));
    if (!atual.armada) falhar(409, naoArmada(data));
    const alvo = atual.itens.find((item) => item.id === itemId);
    if (alvo === undefined) falhar(404, `a grade de ${textoDaData(data)} não tem o item "${itemId}"`);
    if (itensDeTrechosEncerrados(atual).includes(alvo)) falhar(409, daParteQueTerminou(alvo.nome));
    if (!vemDePasta(alvo)) falhar(400, 'o item não vem de uma pasta');

    const [novo] = await this.congelarItens([alvo], (item) => reescolherPastas(item, this.contexto(null)));
    return this.aplicarEdicao(atual, { ...atual, itens: atual.itens.map((item) => (item === alvo ? novo : item)) });
  }

  /**
   * O caminho comum da edição da grade armada, com tudo congelado, no trecho atual das duas (`trechoAtual`: é o que o
   * runtime tem): o trecho que já terminou (409); `validarGrade` (400); `conferirEdicao` com os fatos mais novos da
   * data (409); a troca no runtime (`aplicar`: no motor em andamento, ou na memória; `EdicaoRecusada` 409, outro erro
   * 500, e nada é salvo); e então grava a grade inteira (com a versão seguinte à de `atual`), recarrega o runtime do
   * banco e registra o evento `edicao`.
   */
  private async aplicarEdicao(atual: GradeSalva, nova: GradeSalva): Promise<GradeSalva> {
    const { data } = nova;
    // As duas pelo mesmo `paraGradeDoMotor`: o motor compara itens com `isDeepStrictEqual`.
    const gradeAntiga = paraGradeDoMotor(trechoAtual(atual));

    // Das conferências à troca, sem `await`: todas veem o mesmo relógio, os mesmos fatos e o mesmo motor.
    const agora = this.agora();
    const fatos = this.playout.fatosDe(data);
    this.recusarSeTerminou(gradeAntiga, fatos, agora);
    const gradeNova = this.gradeValida(trechoAtual(nova));
    const recusar = (problemas: ProblemaEdicao[]): never =>
      falhar(409, problemas.map((p) => textoDoProblemaDeEdicao(p, gradeAntiga, gradeNova)));
    const problemas = conferirEdicao(gradeAntiga, gradeNova, fatos, this.config.tempos, agora);
    if (problemas.length > 0) recusar(problemas);
    try {
      this.playout.aplicar(data, gradeNova, agora);
    } catch (erro) {
      if (erro instanceof EdicaoRecusada) recusar(erro.problemas);
      throw erro;
    }

    const versao = proximaVersao(atual.versao, agora);
    await this.gravarDepoisDeAplicar(data, () =>
      this.repositorio.update(
        { data, armada: true },
        { itens: nova.itens, gravacoes: nova.gravacoes, trechos: nova.trechos, atualizadoEm: versao },
      ),
    );
    await this.playout.recarregar(data);
    await this.registrar(data, agora, 'edicao', `grade de ${diaMes(data)} editada`);
    return { ...nova, versao };
  }

  /**
   * Desfaz a última continuação: a edição da grade continuada sem nenhum item do trecho atual. O trecho sai da lista e
   * a grade volta a terminar no anterior, que o runtime já encerrou (nenhum motor nasce dele), com os `encerrados` e as
   * gravações dos trechos encerrados (já conferidas iguais às que vieram). As do trecho desfeito saem com ele, mesmo que
   * a tela as tenha mandado: guardadas, uma continuação seguinte as herdaria sem conferir. Só antes de o primeiro item
   * novo começar: o trecho que já terminou é 409, como na edição; o
   * primeiro item que já começou também; e com o motor do trecho já nascido (no preparo), 409, porque o caminho é
   * "Assumir manual". Não passa pelo `conferirEdicao`, que recusaria o trecho anterior (ele está no passado).
   *
   * O runtime volta ao trecho anterior com as sementes de antes da continuação (`sementesAoDesfazer`): o manual e o
   * resumo dele voltam, e um motor dele que nasça depois de um reinício (até 30 min depois do fim) nasce como nasceria
   * sem a continuação, sem cortar o ar nem mandar o resumo de novo. O evento é um `continuar` com a chave
   * `CHAVE_DO_DESFAZER`, que tira a continuação da pilha das sementes do banco (`sementesDoBanco`). Como o da
   * continuação, ele é estado: se não grava, 500 (o desfazer vale, mas um reinício leria a continuação de pé). Sem
   * `recarregar`: o `desfazerTrecho` já pôs na memória a grade gravada, com as sementes que o banco terá.
   */
  private async desfazerContinuacao(atual: GradeSalva, encerrados: ItemDia[]): Promise<GradeSalva> {
    const { data } = atual;
    const trecho = paraGradeDoMotor(trechoAtual(atual));
    // Lidas antes das conferências: sem motor da data (senão, 409 abaixo), nada as muda até a troca.
    const sementes = await this.playout.sementesAoDesfazer(data);
    // Das conferências à troca, sem `await`: todas veem o mesmo relógio e o mesmo motor.
    const agora = this.agora();
    this.recusarSeTerminou(trecho, this.playout.fatosDe(data), agora);
    const [primeiro] = trecho.itens;
    // O primeiro item do trecho é sempre fixo (`validarGrade`): ele começa no horário dele.
    if (primeiro.inicio.tipo === 'fixo' && primeiro.inicio.horario <= agora) {
      const comecou: ProblemaEdicao = { tipo: 'mudaOQueJaComecou', itemId: primeiro.id };
      falhar(409, textoDoProblemaDeEdicao(comecou, trecho, trecho));
    }
    if (this.playout.dataEmAndamento === data) {
      falhar(409, 'a continuação já está no preparo; para ela não ir ao ar, use Assumir manual');
    }
    const nova: GradeSalva = {
      ...atual,
      itens: encerrados,
      gravacoes: gravacoesDeTrechosEncerrados(atual),
      trechos: atual.trechos.slice(0, -1),
    };
    this.playout.desfazerTrecho(data, paraGradeDoMotor(trechoAtual(nova)), sementes);

    const versao = proximaVersao(atual.versao, agora);
    await this.gravarDepoisDeAplicar(data, () =>
      this.repositorio.update(
        { data, armada: true },
        { itens: nova.itens, gravacoes: nova.gravacoes, trechos: nova.trechos, atualizadoEm: versao },
      ),
    );
    const texto = `continuação da grade de ${diaMes(data)} desfeita`;
    if (!(await this.registrar(data, agora, 'continuar', texto, CHAVE_DO_DESFAZER))) {
      falhar(
        500,
        'a continuação foi desfeita, mas isso não foi gravado: se o serviço reiniciar logo, a grade pode voltar ao ' +
          'automático',
      );
    }
    return { ...nova, versao };
  }

  /**
   * Congela os itens novos (o vMix é lido só se há live) e, num bloco só, sem `await`: monta a grade com o trecho novo
   * aberto agora, valida o trecho (400), confere de novo com o relógio de agora (o ffprobe pode ter levado segundos), e
   * só então fecha o motor antigo, se ele ainda está no manual, e abre o trecho no runtime. Uma continuação recusada
   * nunca fecha o motor antigo. Grava depois, condicionado à versão lida. Sem `recarregar` depois: ele leria do banco
   * o manual e o resumo do trecho anterior (o evento `continuar` ainda não existe), e o `abrirTrecho` já pôs na memória
   * a grade gravada, no automático e sem o resumo.
   */
  private async continuarJa(
    data: string,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    versao: number,
  ): Promise<GradeSalva> {
    const atual = doBanco(await this.linhaDaData(data));
    this.conferirContinuacao(atual, itens, gravacoes, versao, this.agora());
    const estado = itens.some((item) => item.tipo === 'live') ? await this.lerVmix() : null;
    const novos = await this.congelarItens(itens, (item) => congelar(item, this.contexto(estado)));

    const agora = this.agora();
    const nova: GradeSalva = {
      ...atual,
      itens: [...atual.itens, ...novos],
      gravacoes: [...atual.gravacoes, ...gravacoes],
      trechos: [...atual.trechos, { primeiroItemId: itens[0].id, abertoEm: agora }],
    };
    const trecho = this.gradeValida(trechoAtual(nova));
    const { fechaOManual, inicio } = this.conferirContinuacao(atual, itens, gravacoes, versao, agora);
    if (fechaOManual) this.playout.encerrarNoManual(data);
    this.playout.abrirTrecho(data, trecho);

    const novaVersao = proximaVersao(atual.versao, agora);
    await this.gravarDepoisDeAplicar(data, () =>
      this.repositorio.update(
        { data, armada: true, atualizadoEm: versao },
        { itens: nova.itens, gravacoes: nova.gravacoes, trechos: nova.trechos, atualizadoEm: novaVersao },
      ),
    );
    // O evento é o que diz, depois de um reinício, que o trecho novo começa no automático e sem o resumo de antes
    // (`sementesDoBanco`, pelo `id`): os avisos do trecho anterior ainda na fila de gravações entram antes dele.
    await this.playout.esperarGravacoes();
    const texto = `grade de ${diaMes(data)} continuada: ${quantosItens(itens.length)} a partir das ${hora(inicio)}`;
    if (!(await this.registrar(data, agora, 'continuar', texto))) {
      falhar(
        500,
        'a grade foi continuada, mas isso não foi gravado: se o serviço reiniciar antes do primeiro item novo, ela ' +
          'pode voltar ao manual',
      );
    }
    return { ...nova, versao: novaVersao };
  }

  /**
   * As conferências da continuação em `agora`, na ordem das recusas: as da grade e do trecho (`estadoDe`, 409) e as dos
   * itens novos (`conferirNovos`). Devolve se fecha o manual do motor antigo e o início do primeiro item novo.
   */
  private conferirContinuacao(
    atual: GradeSalva,
    itens: ItemModelo[],
    gravacoes: GravacaoModelo[],
    versao: number,
    agora: Instante,
  ): { fechaOManual: boolean; inicio: Instante } {
    const estado = this.estadoDe(atual, agora, versao);
    if (!estado.pode) falhar(409, estado.motivo);
    return { fechaOManual: estado.fechaOManual, inicio: conferirNovos(atual, itens, gravacoes, estado.minimo, agora) };
  }

  /**
   * Se a grade pode ser continuada em `agora`, na ordem das recusas: não armada; de outra data; com `versao`, outra
   * versão; e o trecho atual (`estadoDoTrecho`).
   */
  private estadoDe(atual: GradeSalva, agora: Instante, versao?: number): EstadoDaContinuacao {
    const recusa = (motivo: string): EstadoDaContinuacao => ({ pode: false, motivo });
    if (!atual.armada) return recusa(naoArmada(atual.data));
    if (atual.data !== dataDe(agora)) return recusa(SO_A_DE_HOJE);
    if (versao !== undefined && versao !== atual.versao) return recusa(gradeMudou(atual.data));
    return estadoDoTrecho(atual.data, this.trechoNoRuntime(atual), agora);
  }

  /** O trecho atual da grade armada no runtime: o fim dele com os fatos de agora, se encerrou e o motor da data. */
  private trechoNoRuntime(atual: GradeSalva): TrechoNoRuntime {
    const { data } = atual;
    const grade = paraGradeDoMotor(trechoAtual(atual));
    const { janelas } = linhaDoTempo(grade, this.playout.fatosDe(data), this.config.tempos);
    const motor = this.playout.dataEmAndamento === data ? this.playout.runtime.motor : null;
    return {
      fim: Math.max(...janelas.map((janela) => janela.fim)),
      encerrou: this.playout.encerrou(data),
      motor: motor === null ? null : { manual: motor.manual },
    };
  }

  /**
   * A grade cujas janelas já fecharam todas (pela linha do tempo com os fatos de agora), ou cujo trecho atual o runtime
   * já encerrou neste processo, não se edita mais (409): o item novo não iria ao ar (o runtime não volta a um trecho
   * encerrado) e, depois de um reinício, o motor nasceria no meio dela, com a contingência no ar até o item novo. Pelo
   * relógio, a recusa vale também depois de um reinício.
   */
  private recusarSeTerminou(grade: GradeDoDia, fatos: readonly Fato[], agora: Instante): void {
    const { janelas } = linhaDoTempo(grade, fatos, this.config.tempos);
    const passou = janelas.length > 0 && janelas.every((janela) => janela.fim <= agora);
    if (!passou && !this.playout.encerrou(grade.data)) return;
    falhar(409, `a grade de ${textoDaData(grade.data)} já terminou e não pode mais ser editada`);
  }

  /**
   * Grava a mudança que o runtime já tem (`PlayoutService.aplicar`), num comando condicionado a "armada". Se a gravação
   * falha (o erro segue: 500) ou não mexe em nada (a grade sumiu: 404; foi desarmada por fora: 409), o runtime volta
   * ao que o banco tem.
   */
  private async gravarDepoisDeAplicar(data: string, gravar: () => Promise<UpdateResult>): Promise<void> {
    let affected: number | undefined;
    try {
      ({ affected } = await gravar());
    } catch (erro) {
      await this.playout.desfazer(data);
      throw erro;
    }
    if (affected !== 0) return;
    await this.playout.desfazer(data);
    await this.recusarNaoArmada(data);
  }

  /**
   * As mudanças da grade de uma data, uma de cada vez: a seguinte começa quando a anterior termina. Duas delas (um
   * desarmar e uma edição, duas edições) nunca se intercalam entre a leitura, o runtime e o banco. Datas diferentes
   * não esperam umas pelas outras.
   */
  private async umaPorVez<T>(data: string, mudanca: () => Promise<T>): Promise<T> {
    const vez = (this.filas.get(data) ?? Promise.resolve()).then(mudanca);
    const fim = vez.then(
      () => undefined,
      () => undefined,
    );
    this.filas.set(data, fim);
    try {
      return await vez;
    } finally {
      if (this.filas.get(data) === fim) this.filas.delete(data);
    }
  }

  /**
   * Congela item por item, juntando os erros: algum erro, 422 com uma linha `"<nome>": <motivo>` por item. Um de cada
   * vez: o ffprobe roda na máquina do vMix, que pode estar no ar.
   */
  private async congelarItens<T extends ItemModelo>(
    itens: T[],
    congelarItem: (item: T) => Promise<Congelado>,
  ): Promise<ItemDia[]> {
    const prontos: ItemDia[] = [];
    const erros: string[] = [];
    for (const item of itens) {
      try {
        prontos.push({ ...item, congelado: await congelarItem(item) });
      } catch (erro) {
        erros.push(`"${item.nome}": ${motivoDe(erro)}`);
      }
    }
    if (erros.length > 0) falhar(422, erros);
    return prontos;
  }

  /** O estado do vMix, só leitura; fora do ar, 422. */
  private async lerVmix(): Promise<EstadoVmix> {
    try {
      return await this.dependencias.vmixEstado();
    } catch (erro) {
      return falhar(422, `vMix não respondeu (${motivoDe(erro)}); as lives precisam do vMix para achar o input`);
    }
  }

  /**
   * A grade do motor, se ele a aceita; senão 400. Antes do `validarGrade`, os cortes que não deixam nada do episódio
   * congelado, uma linha `"<nome>": <problemaDosCortes>` por item (como as outras recusas do armar): o operador lê
   * esse texto, e não o genérico da duração zero que o motor daria. Depois, o que o `validarGrade` achou. Serve ao
   * armar, à edição da armada (o PUT e o reescolher) e à continuação.
   */
  private gradeValida(grade: GradeSalva): GradeDoDia {
    const dosCortes = grade.itens.flatMap((item) => {
      if (item.tipo !== 'gravado' || item.congelado?.tipo !== 'gravado') return [];
      const problema = problemaDosCortes(item.cortes, item.congelado.arquivo);
      return problema === null ? [] : [`"${item.nome}": ${problema}`];
    });
    if (dosCortes.length > 0) falhar(400, [...new Set(dosCortes)]);
    const doMotor = paraGradeDoMotor(grade);
    const problemas = [...new Set(validarGrade(doMotor).map(descreverProblema))];
    if (problemas.length > 0) falhar(400, problemas);
    return doMotor;
  }

  private contexto(estado: EstadoVmix | null): ContextoDeResolucao {
    return { arquivos: this.dependencias.arquivos, midia: this.dependencias.midia, estado };
  }

  private agora(): Instante {
    return this.dependencias.relogio();
  }

  private async linhaDaData(data: string): Promise<GradeEntidade> {
    const linha = await this.repositorio.findOneBy({ data });
    if (linha === null) falhar(404, semGrade(data));
    return linha;
  }

  /** O armar não mexeu em nada: a grade sumiu (404), foi armada por outro pedido (409) ou o rascunho mudou (409). */
  private async recusarArmarQueMudou(data: string): Promise<never> {
    const linha = await this.linhaDaData(data);
    if (linha.armada) falhar(409, JA_ARMADA);
    return falhar(409, `a grade de ${textoDaData(data)} mudou enquanto era armada; confira e arme de novo`);
  }

  /** Um comando condicionado a "armada" não mexeu em nada: a grade sumiu (404) ou foi desarmada (409). */
  private async recusarNaoArmada(data: string): Promise<never> {
    await this.linhaDaData(data);
    return falhar(409, naoArmada(data));
  }

  /**
   * O evento de uma mudança que já está no banco: `true` se gravou. Se ele não grava (o disco encheu, por exemplo), a
   * mudança vale do mesmo jeito: uma linha no log, e o pedido segue (a continuação e o desfazer dela, que dependem
   * dele, respondem 500).
   */
  private async registrar(
    data: string,
    em: Instante,
    tipo: TipoEvento,
    texto: string,
    chave?: string,
  ): Promise<boolean> {
    try {
      await this.eventos.registrar({ data, em, tipo, chave, texto: `${hora(em)} — ${texto}` });
      return true;
    } catch (erro) {
      escreverNoLog(
        this.dependencias.log,
        'erro',
        `Grade de ${data}: a mudança (${tipo}) foi gravada, mas o evento dela não (${motivoDe(erro)})`,
      );
      return false;
    }
  }
}
