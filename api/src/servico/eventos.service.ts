import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Evento, TipoEvento } from './evento.entity';

export interface NovoEvento {
  data: string;
  em: number;
  tipo: TipoEvento;
  chave?: string;
  texto: string;
}

@Injectable()
export class EventosService {
  constructor(@InjectRepository(Evento) private readonly repositorio: Repository<Evento>) {}

  async registrar(e: NovoEvento): Promise<void> {
    await this.repositorio.insert({ data: e.data, em: e.em, tipo: e.tipo, chave: e.chave ?? null, texto: e.texto });
  }

  /** Os eventos da grade daquela data, do mais antigo ao mais novo (empate: na ordem em que foram registrados). */
  daData(data: string): Promise<Evento[]> {
    return this.repositorio.find({ where: { data }, order: { em: 'ASC', id: 'ASC' } });
  }

  existeChave(chave: string): Promise<boolean> {
    return this.repositorio.exists({ where: { chave } });
  }
}
