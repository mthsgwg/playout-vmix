import { Column, Entity, PrimaryColumn } from 'typeorm';
import { GravacaoModelo, ItemDia, ItemModelo, Trecho } from './tipos';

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

  /**
   * Os itens do modelo quando a grade foi gerada, para dizer o que mudou só nesta data (`excecoesDaData`); `null` nas
   * grades gravadas antes desta coluna existir.
   */
  @Column({ type: 'simple-json', nullable: true })
  modelo!: ItemModelo[] | null;

  /** Os trechos abertos por continuação; `null` nas grades gravadas antes desta coluna existir (vale como lista vazia). */
  @Column({ type: 'simple-json', nullable: true })
  trechos!: Trecho[] | null;

  /** Epoch em milissegundos da última gravação; é a versão da grade (`proximaVersao`), sempre crescente. */
  @Column({ type: 'integer' })
  atualizadoEm!: number;
}
