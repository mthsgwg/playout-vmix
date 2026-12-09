import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { mensagensDoErro } from '@/api/cliente';
import { useGradesEntre, useModelos } from '@/api/consultas';
import { Cartao } from '@/componentes/ui/cartao';
import { Selo } from '@/componentes/ui/selo';
import { DIAS, dataCurta, diaDaSemana, somarDias } from '@/lib/tempo';
import { DIAS_A_FRENTE, proximasDatas, type EstadoDaData } from '@/telas/semana/datas';

/** Outra pessoa pode gerar ou armar uma grade: as datas se atualizam a cada 30 s. */
const REPETIR = { refetchInterval: 30_000 };

function SeloDoEstado({ estado }: { estado: EstadoDaData }) {
  if (estado === 'naoGerada') return <Selo>não gerada</Selo>;
  return estado === 'armada' ? <Selo cor="verde">armada</Selo> : <Selo cor="ambar">gerada, não armada</Selo>;
}

/**
 * Sem grade em andamento: as próximas datas cujo dia da semana tem modelo ou que já têm grade, com o primeiro horário,
 * o estado e o link para abri-las no "Fim de semana". Se hoje tem grade e ela não está armada, a faixa âmbar avisa.
 */
export function ProximasDatas({ hoje }: { hoje: string }) {
  const modelos = useModelos(REPETIR);
  const grades = useGradesEntre(hoje, somarDias(hoje, DIAS_A_FRENTE), REPETIR);
  const deHoje = grades.data?.find((grade) => grade.data === hoje);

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
    const datas = proximasDatas(hoje, modelos.data, grades.data);
    conteudo =
      datas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma data com modelo ou grade nos próximos 14 dias.</p>
      ) : (
        <ul aria-label="Próximas grades" className="divide-y divide-border rounded border border-border">
          {datas.map(({ data, estado, primeiro }) => {
            const nome = `${DIAS[diaDaSemana(data)]} ${dataCurta(data)}`;
            return (
              <li key={data} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="w-40">{nome}</span>
                <span className="w-16 tabular-nums">{primeiro === null ? '—' : primeiro.slice(0, 5)}</span>
                <SeloDoEstado estado={estado} />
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
