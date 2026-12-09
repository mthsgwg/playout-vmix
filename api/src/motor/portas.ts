import { Transicao } from './tipos';

/** O que o vMix coloca no ar: um arquivo carregado pelo playout, um input SRT ou um input fixo do preset. */
export type FonteVmix =
  | { tipo: 'carregado'; chave: string }
  | { tipo: 'srt'; input: string }
  | { tipo: 'fixo'; papel: 'redeMinas' | 'contingencia' | 'telaSeguranca' };

/**
 * O vMix não respondeu (rede, timeout, HTTP 5xx): não se sabe se o comando foi aplicado, e nada se sabe do input nem
 * do arquivo. É uma falha do vMix, não do que se pediu: o motor tenta de novo no próximo tick, sem dar o arquivo como
 * falho. Se o pedido segue sem resposta por `retentarArquivoMs` (o vMix pode responder a umas chamadas e não a outras),
 * o motor tenta também a camada de segurança.
 */
export class VmixSemResposta extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'VmixSemResposta';
  }
}

/**
 * O motor repete comandos sem saber o que o vMix já fez (depois de `redefinir`, de uma falha, de um serviço
 * reiniciado no meio da grade): `carregar`, `iniciarGravacao` e `pararGravacao` precisam ser idempotentes.
 *
 * Rejeição: com `VmixSemResposta` quando o vMix não respondeu; com qualquer outro erro quando o input ou o arquivo
 * não pode tocar (input que não existe, arquivo que não abre). Só o segundo caso conta como falha do arquivo.
 */
export interface PortaVmix {
  /**
   * Idempotente: se o arquivo já está carregado (input do mesmo caminho), adota o input em vez de criar outro.
   * `VmixSemResposta` quando a **última** tentativa dentro da espera da carga ficou sem resposta (não se sabe se o
   * arquivo abriu), mesmo que o vMix tenha respondido a tentativas anteriores; erro comum quando a última tentativa teve
   * resposta e o arquivo não pode tocar.
   */
  carregar(chave: string, caminho: string): Promise<void>;
  descarregar(chave: string): Promise<void>;
  colocarNoAr(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void>;
  /**
   * Idempotente: não faz nada se o vMix já está gravando. Logo depois de `pararGravacao` inicia mesmo assim: o vMix
   * demora a mostrar que parou, e dois itens seguidos com gravação param e iniciam na hora.
   */
  iniciarGravacao(): Promise<void>;
  /** Idempotente: não faz nada se o vMix já está parado (logo depois de `iniciarGravacao`, para mesmo assim). */
  pararGravacao(): Promise<void>;
}

export interface PortaGc {
  entrar(gcPadraoId: string): Promise<void>;
  sair(gcPadraoId: string): Promise<void>;
}

export interface Portas {
  vmix: PortaVmix;
  gc: PortaGc;
}

/** Rótulo estável de uma fonte do vMix: `carregado:<chave>`, `srt:<input>` ou `fixo:<papel>`. */
export function rotuloVmix(fonte: FonteVmix): string {
  switch (fonte.tipo) {
    case 'carregado':
      return `carregado:${fonte.chave}`;
    case 'srt':
      return `srt:${fonte.input}`;
    case 'fixo':
      return `fixo:${fonte.papel}`;
  }
}
