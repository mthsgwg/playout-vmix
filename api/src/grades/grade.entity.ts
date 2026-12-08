import { Column, Entity, PrimaryColumn } from 'typeorm';
import { GravacaoModelo, ItemDia } from './tipos';

/** A grade de uma data. Data sem linha é data sem grade; no máximo uma linha por data. */
@Entity('grades')
export class GradeEntidade {
  /** 'AAAA-MM-DD'. */
  @PrimaryColumn({ type: 'varchar', length: 10 })
  data!: string;

  @Column({ type: 'boolean' })
  armada!: boolean;

  /** Epoch em milissegundos de quando foi armada; `null` se não está armada. */
  @Column({ type: 'integer', nullable: true })
  armadaEm!: number | null;

  @Column({ type: 'simple-json' })
  itens!: ItemDia[];

  @Column({ type: 'simple-json' })
  gravacoes!: GravacaoModelo[];

  /** Epoch em milissegundos da última gravação. */
  @Column({ type: 'integer' })
  atualizadoEm!: number;
}
