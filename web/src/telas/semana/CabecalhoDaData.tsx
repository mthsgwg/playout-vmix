import type { GradeSalva } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Selo } from '@/componentes/ui/selo';
import { DIAS, dataBr, diaDaSemana, hora, quando } from '@/lib/tempo';

/** Por que o Desarmar fica desligado: o runtime já tem a grade (preparo ou no ar) e a API recusaria. */
const DESARMAR_BLOQUEADO = 'A grade já começou ou começa em menos de 10 min: use Assumir manual';

/**
 * O título da data, o estado da grade e as ações dela. Sem grade (ou lendo), só o título. Na armada de hoje que
 * terminou, quando (`terminouEm`, da API; `null` fora disso). **Conferir** sempre que há grade; **Armar** e **Gerar de
 * novo do modelo** na não armada; **Desarmar** na armada, desligado (com a dica) quando `desarmarBloqueado`. `ocupado`
 * (uma mudança a caminho) desliga as ações que mudam a grade; `conferindo`, o Conferir.
 */
export function CabecalhoDaData({
  data,
  grade,
  ocupado,
  conferindo,
  armando,
  terminouEm,
  desarmarBloqueado,
  onConferir,
  onArmar,
  onDesarmar,
  onGerarDeNovo,
}: {
  data: string;
  grade: GradeSalva | null;
  ocupado: boolean;
  conferindo: boolean;
  armando: boolean;
  terminouEm: number | null;
  desarmarBloqueado: boolean;
  onConferir: () => void;
  onArmar: () => void;
  onDesarmar: () => void;
  onGerarDeNovo: () => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <h3 className="text-xl font-semibold">
        {DIAS[diaDaSemana(data)]}, {dataBr(data)}
      </h3>
      {grade?.armada && <Selo cor="verde">armada em {grade.armadaEm === null ? '—' : quando(grade.armadaEm)}</Selo>}
      {grade?.armada && terminouEm !== null && <Selo>terminou às {hora(terminouEm)}</Selo>}
      {grade && !grade.armada && <Selo cor="ambar">não armada: o playout não vai agir neste dia</Selo>}
      {grade && (
        <div className="ml-auto flex gap-2">
          <Button variant="outline" disabled={conferindo} onClick={onConferir}>
            {conferindo ? 'Conferindo…' : 'Conferir'}
          </Button>
          {!grade.armada && (
            <Button disabled={ocupado} onClick={onArmar}>
              {armando ? 'Armando…' : 'Armar'}
            </Button>
          )}
          {grade.armada && (
            // O botão desligado não recebe o mouse: a dica fica também em volta dele.
            <span title={desarmarBloqueado ? DESARMAR_BLOQUEADO : undefined}>
              <Button
                variant="outline"
                disabled={ocupado || desarmarBloqueado}
                title={desarmarBloqueado ? DESARMAR_BLOQUEADO : undefined}
                onClick={onDesarmar}
              >
                Desarmar
              </Button>
            </span>
          )}
          {!grade.armada && (
            <Button variant="ghost" disabled={ocupado} onClick={onGerarDeNovo}>
              Gerar de novo do modelo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
