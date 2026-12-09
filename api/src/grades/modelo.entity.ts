import { Column, Entity, PrimaryColumn } from 'typeorm';
import { GravacaoModelo, ItemModelo } from './tipos';

/** O modelo de um dia da semana. Dia sem linha é dia sem modelo; no máximo uma linha por dia. */
@Entity('modelos')
export class ModeloEntidade {
  /** 0 = domingo ... 6 = sábado. */
  @PrimaryColumn({ type: 'integer' })
  diaSemana!: number;

  @Column({ type: 'simple-json' })
  itens!: ItemModelo[];

  @Column({ type: 'simple-json' })
  gravacoes!: GravacaoModelo[];

  /** Epoch em milissegundos da última gravação; é a versão do modelo (`proximaVersao`), sempre crescente. */
  @Column({ type: 'integer' })
  atualizadoEm!: number;
}
