import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { mensagensDoErro } from '@/api/cliente';
import { useGradesEntre, useModelos } from '@/api/consultas';
import type { ModeloDoDia, ResumoDaGrade } from '@/api/tipos';
import { Cartao } from '@/componentes/ui/cartao';
import { Selo } from '@/componentes/ui/selo';
import { DIAS, dataCurta, diaDaSemana, somarDias } from '@/lib/tempo';

/** De hoje até 14 dias depois, as duas pontas inclusive. */
const DIAS_A_FRENTE = 14;

/** Outra pessoa pode gerar ou armar uma grade: as datas se atualizam a cada 30 s. */
const REPETIR = { refetchInterval: 30_000 };

/** O horário do primeiro item do modelo ('HH:MM:SS'; o primeiro item é sempre fixo); `null` sem itens. */
function primeiroDoModelo(modelo: ModeloDoDia | undefined): string | null {
  const inicio = modelo?.itens[0]?.inicio;
  return inicio?.tipo === 'fixo' ? inicio.horario : null;
}

function EstadoDaData({ grade }: { grade: ResumoDaGrade | undefined }) {
  if (grade === undefined) return <Selo>não gerada</Selo>;
  return grade.armada ? <Selo cor="verde">armada</Selo> : <Selo cor="ambar">gerada, não armada</Selo>;
}

/**
 * Sem grade em andamento: as próximas datas cujo dia da semana tem modelo ou que já têm grade, com o primeiro horário,
 * o estado e o link para abri-las no "Fim de semana". Se hoje tem grade e ela não está armada, a faixa âmbar avisa.
 */
export function ProximasDatas({ hoje }: { hoje: string }) {
  const modelos = useModelos(REPETIR);
  const grades = useGradesEntre(hoje, somarDias(hoje, DIAS_A_FRENTE), REPETIR);
  const porData = new Map((grades.data ?? []).map((grade) => [grade.data, grade]));
  const deHoje = porData.get(hoje);

  let conteudo: ReactNode;
  if (modelos.data === undefined || grades.data === undefined) {
    const erro = grades.error ?? modelos.error;
    conteudo =
      erro === null ? (
        <p className="text-sm text-muted-foreground">Lendo as próximas grades…</p>
      ) : (
        <p className="text-sm text-red-700">Não deu para ler as próximas grades: {mensagensDoErro(erro).join('; ')}</p>
      );
  } else {
    const lista = modelos.data;
    const modeloDe = (data: string) => lista.find((modelo) => modelo.diaSemana === diaDaSemana(data));
    const datas = Array.from({ length: DIAS_A_FRENTE + 1 }, (_, i) => somarDias(hoje, i)).filter(
      (data) => porData.has(data) || (modeloDe(data)?.itens.length ?? 0) > 0,
    );
    conteudo =
      datas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma data com modelo ou grade nos próximos 14 dias.</p>
      ) : (
        <ul aria-label="Próximas grades" className="divide-y divide-border rounded border border-border">
          {datas.map((data) => {
            const grade = porData.get(data);
            const primeiro = grade === undefined ? primeiroDoModelo(modeloDe(data)) : grade.primeiro;
            const nome = `${DIAS[diaDaSemana(data)]} ${dataCurta(data)}`;
            return (
              <li key={data} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="w-40">{nome}</span>
                <span className="w-16 tabular-nums">{primeiro === null ? '—' : primeiro.slice(0, 5)}</span>
                <EstadoDaData grade={grade} />
                <Link
                  to={`/fim-de-semana?data=${data}`}
                  aria-label={`Abrir ${nome}`}
                  className="ml-auto text-primary underline"
                >
                  Abrir
                </Link>
              </li>
            );
          })}
        </ul>
      );
  }

  return (
    <>
      {deHoje !== undefined && !deHoje.armada && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded bg-amber-100 px-4 py-3 text-sm text-amber-900">
          <span aria-hidden>⚠</span>
          <span>A grade de hoje não está armada: o playout não mexe no vMix</span>
          <Link to={`/fim-de-semana?data=${hoje}`} className="underline">
            Abrir a grade
          </Link>
        </div>
      )}
      <Cartao>
        <div className="text-lg font-semibold">Sem grade em andamento</div>
        <div className="mb-3 text-sm text-muted-foreground">
          O playout não mexe no vMix fora de uma grade armada. O que estiver no vMix (Rede Minas, operação da semana) segue
          como está.
        </div>
        <div className="mb-1 text-sm font-medium">Próximas grades</div>
        {conteudo}
      </Cartao>
    </>
  );
}
