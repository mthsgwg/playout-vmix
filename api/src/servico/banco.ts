import { GradeEntidade } from '../grades/grade.entity';
import { ModeloEntidade } from '../grades/modelo.entity';
import { FatoSalvo } from '../no-ar/fato.entity';
import { Evento } from './evento.entity';

/** As entidades do banco. Cada tarefa acrescenta a sua aqui (`TypeOrmModule.forRoot` e `forFeature` leem esta lista). */
export const ENTIDADES = [Evento, ModeloEntidade, GradeEntidade, FatoSalvo];
