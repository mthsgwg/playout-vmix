import { Link } from 'react-router';
import type { LinhaDoDia, SituacaoNoAr } from '@/api/tipos';
import { Cartao } from '@/componentes/ui/cartao';
import { Selo } from '@/componentes/ui/selo';
import { DIAS, diaDaSemana, duracaoTexto, horaDe } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { indiceNoAr } from './situacao';

/** 'HH:MM–HH:MM'; o item pulado, que não dura, só 'HH:MM'. */
const horario = (linha: LinhaDoDia): string =>
  linha.inicio === linha.fim ? horaDe(linha.inicio) : `${horaDe(linha.inicio)}–${horaDe(linha.fim)}`;

/**
 * A "Grade de hoje": a lista do dia que o serviço montou (com motor, o que aconteceu de fato; sem, o plano). A linha no
 * ar destacada, as que acabaram esmaecidas, a contingência entre itens numa linha cinza com a duração, conflito em
 * âmbar e o item pulado marcado. Depois do fim, tudo esmaecido e o caminho para o Registro.
 */
export function GradeDeHoje({ s }: { s: SituacaoNoAr }) {
  const noAr = indiceNoAr(s);
  const encerrada = s.fase === 'encerrada';
  const dia = s.data === null ? '' : ` (${DIAS[diaDaSemana(s.data)].toLowerCase()})`;
  return (
    <Cartao titulo={`Grade de hoje${dia}`} className="mt-4">
      <ul aria-label="Grade de hoje" className={cn('divide-y divide-border', encerrada && 'opacity-60')}>
        {s.lista.map((linha, indice) => {
          const acabou = linha.fim <= s.agora;
          const agora = indice === noAr;
          return (
            <li
              key={`${linha.tipo}-${linha.itemId ?? ''}-${linha.inicio}`}
              className={cn(
                'flex flex-wrap items-center gap-3 px-1 py-1.5 text-sm',
                linha.tipo === 'contingencia' && 'bg-muted/60 italic text-muted-foreground',
                acabou && 'text-muted-foreground',
                agora && 'font-semibold',
              )}
            >
              <span className="w-28 tabular-nums">{horario(linha)}</span>
              {linha.tipo === 'contingencia' ? (
                <span>contingência · {duracaoTexto(linha.fim - linha.inicio)}</span>
              ) : (
                <span>{linha.nome ?? linha.itemId}</span>
              )}
              {agora && <Selo cor="vermelho">no ar</Selo>}
              {linha.conflito !== null && <Selo cor="ambar">⚠ {linha.conflito}</Selo>}
              {linha.desfecho === 'pulado' && <Selo cor="vermelho">✕ {acabou ? 'pulado' : 'será pulado'}</Selo>}
            </li>
          );
        })}
      </ul>
      {encerrada && s.data !== null && (
        <Link to={`/registro?data=${s.data}`} className="mt-3 inline-block text-sm text-primary underline">
          o que foi ao ar de fato está no Registro
        </Link>
      )}
    </Cartao>
  );
}
