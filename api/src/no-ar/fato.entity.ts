import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { Fato } from '../motor';

/**
 * Um fato que o motor observou no ar (sinal de uma live que mudou, arquivo que falhou), guardado para o motor que nascer
 * depois de um reinício continuar dele (as sementes) e para o registro. Na ordem do `id`, a ordem em que o motor os
 * produziu.
 */
@Entity('fatos')
export class FatoSalvo {
  @PrimaryGeneratedColumn()
  id!: number;

  /** A data (AAAA-MM-DD) da grade do motor que observou o fato. */
  @Column({ type: 'varchar', length: 10 })
  data!: string;

  /** Os instantes dos fatos são sempre finitos: o JSON os guarda como estão. */
  @Column({ type: 'simple-json' })
  fato!: Fato;
}
