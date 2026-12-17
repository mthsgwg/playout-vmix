import { Aviso, PortaAvisos } from '../../motor';
import { CentralDoServico, EstadoDaCentral, Falha } from '../central-de-avisos';

/**
 * A central de avisos de mentira, para os testes do runtime e do serviço: guarda o que recebe (avisos, falhas, cada
 * `manterSinal`) e devolve o estado que o teste puser em `situacao`. Nenhum pedido sai daqui.
 */
export class CentralFalsa implements PortaAvisos, CentralDoServico {
  ligada = false;
  ambiente = 'producao';
  situacao: EstadoDaCentral = { situacao: 'desligada' };
  readonly avisos: { aviso: Aviso; data: string }[] = [];
  readonly falhas: Falha[] = [];
  /** Cada `manterSinal`, em ordem. */
  readonly sinal: boolean[] = [];
  encerrada = false;

  estado(): EstadoDaCentral {
    return this.situacao;
  }

  enviar(aviso: Aviso, data: string): Promise<void> {
    this.avisos.push({ aviso, data });
    return Promise.resolve();
  }

  relatarFalha(falha: Falha): void {
    this.falhas.push(falha);
  }

  manterSinal(saudavel: boolean): void {
    this.sinal.push(saudavel);
  }

  encerrar(): void {
    this.encerrada = true;
  }
}
