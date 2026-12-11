import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type TipoEvento =
  | 'aviso'
  | 'manual'
  | 'retomar'
  | 'armar'
  | 'desarmar'
  | 'edicao'
  | 'conferencia'
  | 'agenda'
  | 'continuar';

/** Uma linha do registro do que aconteceu: avisos do motor, ações do operador, edições, conferências. */
@Entity('eventos')
export class Evento {
  @PrimaryGeneratedColumn()
  id!: number;

  /** A data (AAAA-MM-DD) da grade a que o evento se refere. */
  @Column({ type: 'varchar', length: 10 })
  data!: string;

  /** Epoch em milissegundos. `integer` do SQLite volta como número JS (cabe nos 53 bits). */
  @Column({ type: 'integer' })
  em!: number;

  @Column({ type: 'varchar' })
  tipo!: TipoEvento;

  /** Identifica o evento para não o repetir (por exemplo, um aviso já registrado). */
  @Column({ type: 'varchar', nullable: true })
  chave!: string | null;

  @Column({ type: 'text' })
  texto!: string;
}
