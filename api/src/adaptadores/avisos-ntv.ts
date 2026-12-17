/**
 * Cliente do NTV Avisos para projetos Node. É um arquivo só, sem dependências e sem `import`:
 * copie para o seu projeto (não há pacote publicado). Precisa do `fetch` global (Node 18 ou mais
 * novo). Exemplos de uso: seção "Cliente Node" do README do serviço.
 *
 * Regras:
 * - Nunca lança e nunca atrasa quem chama: cada pedido tem prazo de 3 s, e toda falha vai só para o
 *   log (`logar`).
 * - Um relato de erro que não chegou (falha de rede, prazo, 408, 429 ou 5xx) fica na memória, até
 *   100, e é reenviado a cada 30 s, em ordem, com o `ocorridoEm` da chamada original. Um 4xx
 *   diferente de 408 e 429 (o serviço recusou o relato) só vai para o log: repetir não adianta.
 * - O primeiro envio sai sem `ocorridoEm`, e o serviço usa a hora em que recebeu. Assim o relógio
 *   desregulado da máquina que relata não faz um relato ao vivo passar por atrasado (e ir só por
 *   e-mail).
 * - Com a fila de reenvio não vazia (o serviço está falhando) ou com 10 relatos já em andamento, o
 *   relato novo vai direto para a fila, sem abrir pedido: uma rajada de erros não vira uma rajada
 *   de conexões presas por 3 s.
 * - Os campos têm limite: `titulo` e `agrupamento` saem com até 200 caracteres e `detalhe` com até
 *   16 000 (cortado, termina em " … [cortado]"). O `contexto` com BigInt manda o número como texto;
 *   se não virar JSON, ou se o corpo passar de 60 000 bytes, o relato sai sem o `contexto` e uma
 *   linha vai para o log.
 * - O sinal de vida que falha é descartado: o próximo, no intervalo, o substitui. O intervalo vai de
 *   1 000 a 2 147 483 647 ms; fora disso o sinal não inicia.
 * - Os temporizadores não seguram o processo aberto (`unref`).
 */

export interface OpcoesDosAvisos {
  /** Endereço do serviço, por exemplo `https://avisos.ntv.tv.br`. */
  url: string
  /** A chave do projeto (`ntv_...`). Nunca vai para o log. */
  chave: string
  /** `producao` quando omitido (é o padrão do serviço). Outros valores gravam e não avisam. */
  ambiente?: string | undefined
  /** Para onde vão as falhas do próprio cliente. Padrão: `console.warn` com o prefixo `[avisos-ntv]`. */
  logar?: ((mensagem: string) => void) | undefined
  /** O `fetch` a usar. Padrão: o `fetch` global. */
  buscar?: typeof fetch | undefined
}

export interface RelatoDeErro {
  gravidade: 'aviso' | 'erro' | 'critico'
  /** De 1 a 200 caracteres (o resto é cortado) e estável: o que varia vai em `detalhe` ou `contexto`. */
  titulo: string
  /** Até 16 000 caracteres: o resto é cortado. */
  detalhe?: string | undefined
  /** "Isto é o mesmo erro". Sem ele, vale o título. Até 200 caracteres. */
  agrupamento?: string | undefined
  /** Vira JSON (BigInt vai como texto). Se não virar, ou se o corpo passar de 60 000 bytes, é omitido. */
  contexto?: Record<string, unknown> | undefined
}

export interface AvisosNtv {
  /** Resolve depois do envio (ou da decisão de guardar para depois). Nunca rejeita. */
  relatarErro(relato: RelatoDeErro): Promise<void>
  /**
   * Manda um sinal já e outro a cada `intervaloMs` (em MILISSEGUNDOS: 60_000 é um minuto, de 1_000
   * a 2_147_483_647) para o monitor cadastrado. Fora dessa faixa nada é enviado e o motivo vai para
   * o log. Devolve a função que para os envios.
   */
  iniciarSinalDeVida(monitor: string, intervaloMs: number): () => void
  /** Para todos os temporizadores (sinais e reenvio). Os relatos guardados ficam sem reenvio. */
  encerrar(): void
}

const PRAZO_DO_PEDIDO_MS = 3_000
const INTERVALO_DO_REENVIO_MS = 30_000
const TAMANHO_DA_FILA = 100
/** Relatos com pedido aberto ao mesmo tempo; a partir daí o relato novo vai direto para a fila. */
const MAXIMO_EM_ANDAMENTO = 10
/** O `titulo` e o `agrupamento` que o serviço aceita. */
const MAXIMO_DO_TITULO = 200
const MAXIMO_DO_DETALHE = 16_000
const SUFIXO_DO_DETALHE = ' … [cortado]'
/** O serviço recusa corpo acima de 64 KB; aqui sobra folga para o `ocorridoEm` do reenvio. */
const MAXIMO_DO_CORPO_EM_BYTES = 60_000
/** A faixa do `setInterval`: abaixo de 1 s é quase certo engano de unidade, e o Node trata 2^31 ou mais como 1 ms. */
const INTERVALO_MINIMO_DO_SINAL_MS = 1_000
const INTERVALO_MAXIMO_DO_SINAL_MS = 2_147_483_647
/** Quanto da resposta de erro do serviço, e do título do relato, cabe numa linha do log. */
const MAXIMO_NO_LOG = 200
const MAXIMO_DO_TITULO_NO_LOG = 80

/** O motivo de um pedido que estourou o prazo, para o log. */
const PRAZO_ESGOTADO = new Error(`sem resposta em ${PRAZO_DO_PEDIDO_MS / 1000} s`)

type Desfecho =
  | { tipo: 'entregue' }
  /** Vale tentar de novo mais tarde. */
  | { tipo: 'repetir'; motivo: string }
  /** O serviço recusou: repetir não adianta. */
  | { tipo: 'descartar'; motivo: string }

/** Um relato que não chegou. O corpo já leva o `ocorridoEm` da chamada original. */
interface RelatoGuardado {
  titulo: string
  corpo: string
}

type Temporizador = ReturnType<typeof setInterval>

/** `unref` existe no Node; fica opcional para não quebrar em outro ambiente nem com relógio falso. */
function naoSegurarProcesso(temporizador: unknown): void {
  ;(temporizador as { unref?: () => void } | undefined)?.unref?.()
}

/** Uma linha só, curta, para o log. */
function resumir(texto: unknown, maximo = MAXIMO_NO_LOG): string {
  return String(texto).replace(/\s+/g, ' ').trim().slice(0, maximo)
}

/** O texto até `maximo` caracteres, sem deixar a metade de um par substituto (emoji) no fim. */
function cortar<T>(texto: T, maximo: number): T | string {
  if (typeof texto !== 'string' || texto.length <= maximo) return texto
  const fim = texto.charCodeAt(maximo - 1)
  return texto.slice(0, fim >= 0xd800 && fim <= 0xdbff ? maximo - 1 : maximo)
}

/** O detalhe até 16 000 caracteres no total, com o aviso de que foi cortado no fim. */
function cortarDetalhe<T>(detalhe: T): T | string {
  if (typeof detalhe !== 'string' || detalhe.length <= MAXIMO_DO_DETALHE) return detalhe
  return cortar(detalhe, MAXIMO_DO_DETALHE - SUFIXO_DO_DETALHE.length) + SUFIXO_DO_DETALHE
}

/** O `JSON.stringify` não aceita BigInt: o número vai como texto. */
function substituirBigInt(_chave: string, valor: unknown): unknown {
  return typeof valor === 'bigint' ? valor.toString() : valor
}

function descreverFalha(erro: unknown): string {
  if (erro === PRAZO_ESGOTADO) return PRAZO_ESGOTADO.message
  const e = erro as { message?: unknown; code?: unknown; cause?: { code?: unknown } } | null
  const codigo = e?.cause?.code ?? e?.code
  return `falha de rede (${typeof codigo === 'string' ? codigo : resumir(e?.message ?? erro)})`
}

/** Roda o pedido e desiste em 3 s: aborta o `signal` e rejeita, mesmo que o `buscar` o ignore. */
function comPrazo<T>(pedido: (sinal: AbortSignal) => Promise<T>): Promise<T> {
  return new Promise<T>((resolver, rejeitar) => {
    const controle = new AbortController()
    const temporizador = setTimeout(() => {
      controle.abort()
      rejeitar(PRAZO_ESGOTADO)
    }, PRAZO_DO_PEDIDO_MS)
    naoSegurarProcesso(temporizador)
    pedido(controle.signal)
      .then(resolver, rejeitar)
      .finally(() => clearTimeout(temporizador))
  })
}

/** Lê o corpo da resposta (e com isso devolve a conexão). Resposta sem corpo vale texto vazio. */
async function lerTexto(resposta: Response): Promise<string> {
  try {
    return resumir(await resposta.text())
  } catch {
    return ''
  }
}

export function criarAvisosNtv(opcoes: OpcoesDosAvisos): AvisosNtv {
  const base = typeof opcoes.url === 'string' ? opcoes.url.trim().replace(/\/+$/, '') : ''
  const chave = typeof opcoes.chave === 'string' ? opcoes.chave.trim() : ''
  const ambiente = opcoes.ambiente?.trim() || undefined
  const desligado = base === '' || chave === ''

  const registrar = (mensagem: string): void => {
    try {
      if (opcoes.logar) opcoes.logar(mensagem)
      else console.warn(`[avisos-ntv] ${mensagem}`)
    } catch {
      // Um log que quebra não pode quebrar quem relata.
    }
  }

  const fila: RelatoGuardado[] = []
  let temporizadorDoReenvio: Temporizador | undefined
  let reenviando = false
  /** Relatos com pedido aberto agora (o reenvio é um de cada vez e os sinais têm o próprio ritmo). */
  let relatosEmAndamento = 0
  const sinais = new Set<Temporizador>()

  /** O pedido com prazo. Nunca lança: o que deu errado vem no desfecho. */
  async function postar(caminho: string, corpo?: string): Promise<Desfecho> {
    try {
      const { status, texto } = await comPrazo(async (sinal) => {
        const pedido: RequestInit = {
          method: 'POST',
          headers:
            corpo === undefined
              ? { Authorization: `Bearer ${chave}` }
              : { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
          signal: sinal,
        }
        // Com `exactOptionalPropertyTypes`, `body: undefined` não serve: o campo só entra se houver.
        if (corpo !== undefined) pedido.body = corpo
        const resposta = await (opcoes.buscar ?? fetch)(`${base}${caminho}`, pedido)
        return { status: resposta.status, texto: await lerTexto(resposta) }
      })
      if (status >= 200 && status < 300) return { tipo: 'entregue' }
      const motivo = `HTTP ${status}${texto ? `: ${texto}` : ''}`
      return status === 408 || status === 429 || status >= 500
        ? { tipo: 'repetir', motivo }
        : { tipo: 'descartar', motivo }
    } catch (erro) {
      return { tipo: 'repetir', motivo: descreverFalha(erro) }
    }
  }

  function guardar(relato: RelatoGuardado): void {
    if (fila.length >= TAMANHO_DA_FILA) {
      const maisAntigo = fila.shift()
      registrar(
        `fila cheia (${TAMANHO_DA_FILA}): relato mais antigo descartado: "${maisAntigo?.titulo}"`,
      )
    }
    fila.push(relato)
    iniciarReenvio()
  }

  function iniciarReenvio(): void {
    if (temporizadorDoReenvio) return
    temporizadorDoReenvio = setInterval(() => {
      void reenviar().catch(() => {})
    }, INTERVALO_DO_REENVIO_MS)
    naoSegurarProcesso(temporizadorDoReenvio)
  }

  function pararReenvio(): void {
    if (temporizadorDoReenvio) clearInterval(temporizadorDoReenvio)
    temporizadorDoReenvio = undefined
  }

  /** Em ordem, parando na primeira falha. Um ciclo lento não é atropelado pelo seguinte. */
  async function reenviar(): Promise<void> {
    if (reenviando) return
    reenviando = true
    try {
      while (fila.length > 0) {
        const relato = fila[0]
        if (relato === undefined) break
        const desfecho = await postar('/v1/eventos', relato.corpo)
        if (desfecho.tipo === 'repetir') {
          registrar(`reenvio adiado (${desfecho.motivo}); ${fila.length} relato(s) na fila`)
          return
        }
        // A fila pode ter perdido este relato por estar cheia enquanto o pedido corria.
        const posicao = fila.indexOf(relato)
        if (posicao >= 0) fila.splice(posicao, 1)
        if (desfecho.tipo === 'descartar') {
          registrar(`relato "${relato.titulo}" recusado no reenvio (${desfecho.motivo})`)
        }
      }
    } finally {
      reenviando = false
      if (fila.length === 0) pararReenvio()
    }
  }

  /**
   * O corpo do relato, com os campos cortados. O `contexto` que não vira JSON, ou que deixa o corpo
   * acima do limite, fica de fora (e uma linha vai para o log): o relato em si não se perde.
   */
  function montarCorpo(relato: RelatoDeErro, titulo: string): string {
    const campos = {
      gravidade: relato.gravidade,
      titulo: cortar(relato.titulo, MAXIMO_DO_TITULO),
      detalhe: cortarDetalhe(relato.detalhe),
      agrupamento: cortar(relato.agrupamento, MAXIMO_DO_TITULO),
      ambiente,
    }
    try {
      const completo = JSON.stringify({ ...campos, contexto: relato.contexto }, substituirBigInt)
      if (new TextEncoder().encode(completo).length <= MAXIMO_DO_CORPO_EM_BYTES) return completo
      registrar(
        `relato "${titulo}" enviado sem o contexto: o corpo passou de ` +
          `${MAXIMO_DO_CORPO_EM_BYTES} bytes`,
      )
    } catch (erro) {
      registrar(
        `relato "${titulo}" enviado sem o contexto: não vira JSON ` +
          `(${resumir((erro as Error)?.message ?? erro)})`,
      )
    }
    return JSON.stringify(campos, substituirBigInt)
  }

  /** O mesmo corpo com a hora da chamada original, para o reenvio (o corpo é JSON nosso: lê sem risco). */
  function comOcorridoEm(corpo: string, ocorridoEm: string): string {
    return JSON.stringify({ ...JSON.parse(corpo), ocorridoEm })
  }

  async function relatarErro(relato: RelatoDeErro): Promise<void> {
    if (desligado) return
    let titulo = ''
    try {
      titulo = resumir(relato.titulo, MAXIMO_DO_TITULO_NO_LOG)
      const ocorridoEm = new Date().toISOString()
      const corpo = montarCorpo(relato, titulo)
      // Fila não vazia: o serviço está falhando, e mais um pedido só prenderia a conexão por 3 s.
      // Muitos pedidos abertos: o mesmo, e um laço de erros não pode abrir conexões sem fim.
      if (fila.length > 0 || relatosEmAndamento >= MAXIMO_EM_ANDAMENTO) {
        guardar({ titulo, corpo: comOcorridoEm(corpo, ocorridoEm) })
        return
      }
      relatosEmAndamento++
      let desfecho: Desfecho
      try {
        desfecho = await postar('/v1/eventos', corpo)
      } finally {
        relatosEmAndamento--
      }
      if (desfecho.tipo === 'entregue') return
      if (desfecho.tipo === 'descartar') {
        registrar(
          `relato "${titulo}" recusado pelo serviço (${desfecho.motivo}); não será reenviado`,
        )
        return
      }
      guardar({ titulo, corpo: comOcorridoEm(corpo, ocorridoEm) })
      registrar(
        `relato "${titulo}" não enviado (${desfecho.motivo}); guardado para nova tentativa ` +
          `(${fila.length} na fila)`,
      )
    } catch (erro) {
      registrar(`relato "${titulo}" não enviado: ${resumir((erro as Error)?.message ?? erro)}`)
    }
  }

  async function enviarSinal(monitor: string): Promise<void> {
    try {
      const desfecho = await postar(`/v1/sinais/${encodeURIComponent(monitor)}`)
      if (desfecho.tipo !== 'entregue') {
        registrar(`sinal de vida "${monitor}" não enviado (${desfecho.motivo})`)
      }
    } catch (erro) {
      registrar(
        `sinal de vida "${monitor}" não enviado: ${resumir((erro as Error)?.message ?? erro)}`,
      )
    }
  }

  function iniciarSinalDeVida(monitor: string, intervaloMs: number): () => void {
    if (desligado) return () => {}
    // Zero, negativo, NaN ou 60 (segundos, por engano) viraria um pedido por milissegundo, e
    // estouraria o limite da chave; acima de 2^31 - 1 o `setInterval` do Node também usa 1 ms.
    if (
      !Number.isFinite(intervaloMs) ||
      intervaloMs < INTERVALO_MINIMO_DO_SINAL_MS ||
      intervaloMs > INTERVALO_MAXIMO_DO_SINAL_MS
    ) {
      registrar(
        `sinal de vida "${monitor}" não iniciado: intervalo inválido (${intervaloMs} ms; ` +
          `o aceito vai de ${INTERVALO_MINIMO_DO_SINAL_MS} a ${INTERVALO_MAXIMO_DO_SINAL_MS} ms)`,
      )
      return () => {}
    }
    const enviar = () => {
      void enviarSinal(monitor)
    }
    enviar()
    const temporizador = setInterval(enviar, intervaloMs)
    naoSegurarProcesso(temporizador)
    sinais.add(temporizador)
    return () => {
      clearInterval(temporizador)
      sinais.delete(temporizador)
    }
  }

  function encerrar(): void {
    pararReenvio()
    for (const temporizador of sinais) clearInterval(temporizador)
    sinais.clear()
  }

  if (desligado) {
    registrar('sem url ou sem chave: os avisos ficam desligados')
  }
  return { relatarErro, iniciarSinalDeVida, encerrar }
}
