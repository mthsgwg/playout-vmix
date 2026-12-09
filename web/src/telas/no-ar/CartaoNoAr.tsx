import type { SituacaoNoAr } from '@/api/tipos';
import { Selo } from '@/componentes/ui/selo';
import { horaSegDe, restante } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { horarioDoTrecho, progresso, textoDaFase, tituloDoTrecho } from './situacao';

/**
 * O cartão "NO AR". Com motor, em `noAr` ou `preparo`: o trecho de agora (título, o texto do serviço e o horário),
 * quanto falta e a barra. Fora disso (antes, preparo sem motor, encerrada): "Rede Minas" e o texto da fase. Nos dois,
 * "● REC" se o vMix está gravando e os GCs no ar. Em manual fica esmaecido: é o que o relógio diria, não o que está no
 * ar.
 */
export function CartaoNoAr({ s, nomeDoGc }: { s: SituacaoNoAr; nomeDoGc: (id: string) => string }) {
  const trecho = s.atual !== null && (s.fase === 'noAr' || s.fase === 'preparo') ? s.atual : null;
  const fase = textoDaFase(s);
  const titulo = trecho === null ? 'Rede Minas' : tituloDoTrecho(trecho);
  const detalhe = (trecho === null ? [fase] : [s.noAr, horarioDoTrecho(trecho), fase])
    .filter((parte): parte is string => parte !== null && parte !== '')
    .join(' · ');
  const falta = trecho !== null && trecho.fim !== null ? restante(trecho.fim - s.agora) : null;
  const andamento = trecho === null ? null : progresso(s);

  return (
    <section
      aria-label="No ar"
      className={cn('rounded-lg border-2 p-5', s.manual ? 'border-border opacity-60' : 'border-onair')}
    >
      {s.manual && <div className="mb-1 text-xs uppercase text-muted-foreground">Pelo relógio, agora seria:</div>}
      <div className="flex items-center gap-3">
        <span className="rounded bg-onair px-2 py-0.5 text-xs font-bold text-white">NO AR</span>
        <span className="text-2xl font-semibold">{titulo}</span>
        {s.gravando === true && <span className="text-sm font-bold text-onair">● REC</span>}
        {falta !== null && (
          <span className="ml-auto text-3xl tabular-nums">
            restam <span>{falta}</span>
          </span>
        )}
      </div>
      {detalhe !== '' && <div className="mt-1 text-sm text-muted-foreground">{detalhe}</div>}
      {andamento !== null && (
        <div
          role="progressbar"
          aria-label="Quanto do trecho já foi"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(andamento * 100)}
          className="mt-3 h-2 rounded bg-muted"
        >
          <div className="h-2 rounded bg-primary" style={{ width: `${andamento * 100}%` }} />
        </div>
      )}
      {s.gcsNoAr.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {s.gcsNoAr.map(({ gcPadraoId, ate }) => (
            <Selo key={gcPadraoId} cor="azul">
              {/* `ate` null: o GC está saindo (um tique) ou nenhuma ação o põe no ar agora; não é erro. */}
              {ate === null
                ? `GC "${nomeDoGc(gcPadraoId)}" no ar`
                : `GC "${nomeDoGc(gcPadraoId)}" até ${horaSegDe(ate)}`}
            </Selo>
          ))}
        </div>
      )}
    </section>
  );
}
