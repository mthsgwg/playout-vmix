import { Transicao } from './tipos';

/** O que o vMix coloca no ar: um arquivo carregado pelo playout, um input SRT ou um input fixo do preset. */
export type FonteVmix =
  | { tipo: 'carregado'; chave: string }
  | { tipo: 'srt'; input: string }
  | { tipo: 'fixo'; papel: 'redeMinas' | 'contingencia' | 'telaSeguranca' };

export interface PortaVmix {
  carregar(chave: string, caminho: string): Promise<void>;
  descarregar(chave: string): Promise<void>;
  colocarNoAr(fonte: FonteVmix, transicao: Transicao, posicaoMs: number): Promise<void>;
  iniciarGravacao(): Promise<void>;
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
