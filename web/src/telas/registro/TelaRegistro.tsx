import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { mensagensDoErro } from '@/api/cliente';
import { useDatasDoRegistro, useGcs, useRegistro } from '@/api/consultas';
import type { Desfecho, GcDoRegistro, ItemDoRegistro, RegistroDoDia, ResultadoDoGc } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { Selo, type CorDoSelo } from '@/componentes/ui/selo';
import { DIAS, dataBr, diaDaSemana } from '@/lib/tempo';

/** O `<select>` com a cara do `Input`. */
const CLASSE_DA_LISTA =
  'h-9 w-56 rounded-md border border-border bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

const TH = 'py-1 pr-3 font-normal';
const TD = 'py-1.5 pr-3';

/** O desfecho do item em cor: foi ao ar (verde), não foi ou falhou (vermelho), foi de outro jeito (âmbar). */
function corDoItem(desfecho: Desfecho): CorDoSelo {
  if (desfecho === 'ok' || desfecho === 'limite') return 'verde';
  if (desfecho === 'pulado' || desfecho === 'falhou') return 'vermelho';
  return 'ambar';
}

const COR_DO_GC: Record<ResultadoDoGc, CorDoSelo> = { ok: 'verde', falhou: 'vermelho', 'não foi ao ar': 'ambar' };

/**
 * Os tipos de evento do serviço não têm acento (`TipoEvento`, `api/src/servico/evento.entity.ts`); a tela os escreve
 * como se fala.
 */
const TIPO_DO_EVENTO: Record<string, string> = { edicao: 'edição', conferencia: 'conferência' };

/** 'HH:MM:SS–HH:MM:SS'. */
const faixa = (inicio: string, fim: string): string => `${inicio}–${fim}`;

/** Uma das tabelas do registro; sem linhas, só o texto de `vazio`. */
function Tabela({
  nome,
  cabecalho,
  vazio,
  children,
}: {
  nome: string;
  cabecalho: string[];
  vazio: string;
  children: ReactNode[];
}) {
  if (children.length === 0) return <p className="text-sm text-muted-foreground">{vazio}</p>;
  return (
    <table aria-label={nome} className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          {cabecalho.map((titulo) => (
            <th key={titulo} className={TH}>
              {titulo}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">{children}</tbody>
    </table>
  );
}

function LinhaDoItem({ item }: { item: ItemDoRegistro }) {
  return (
    <tr>
      <td className={TD}>
        {item.nome} <span className="text-xs text-muted-foreground">({item.tipo})</span>
      </td>
      <td className={`${TD} tabular-nums`}>{faixa(item.previstoInicio, item.previstoFim)}</td>
      <td className={`${TD} tabular-nums`}>{faixa(item.realInicio, item.realFim)}</td>
      <td className={TD}>
        <Selo cor={corDoItem(item.desfecho)}>{item.resultado}</Selo>
      </td>
    </tr>
  );
}

function LinhaDoGc({ gc, nomeDoGc }: { gc: GcDoRegistro; nomeDoGc: (id: string) => string }) {
  return (
    <tr>
      <td className={TD}>{gc.item}</td>
      <td className={TD}>{nomeDoGc(gc.gc)}</td>
      <td className={`${TD} tabular-nums`}>{gc.previsto}</td>
      {/* Sem entrar no ar, o GC não tem real. */}
      <td className={`${TD} tabular-nums`}>
        {gc.realInicio === null || gc.realFim === null ? '—' : faixa(gc.realInicio, gc.realFim)}
      </td>
      <td className={TD}>
        <Selo cor={COR_DO_GC[gc.resultado]}>{gc.resultado}</Selo>
      </td>
    </tr>
  );
}

/** As três tabelas do registro da data: o que foi ao ar, os GCs e os eventos e avisos. */
function Tabelas({ registro, nomeDoGc }: { registro: RegistroDoDia; nomeDoGc: (id: string) => string }) {
  return (
    <div className="space-y-4">
      <Cartao titulo="O que foi ao ar">
        <Tabela
          nome="O que foi ao ar"
          cabecalho={['Item', 'Previsto', 'Real', 'Resultado']}
          vazio="Nenhum item terminou ainda."
        >
          {registro.itens.map((item) => (
            <LinhaDoItem key={item.itemId} item={item} />
          ))}
        </Tabela>
      </Cartao>
      <Cartao titulo="GCs">
        <Tabela
          nome="GCs"
          cabecalho={['Item', 'GC', 'Previsto', 'Real', 'Resultado']}
          vazio="Nenhum GC terminou ainda."
        >
          {registro.gcs.map((gc, i) => (
            <LinhaDoGc key={i} gc={gc} nomeDoGc={nomeDoGc} />
          ))}
        </Tabela>
      </Cartao>
      <Cartao titulo="Eventos e avisos">
        <Tabela nome="Eventos e avisos" cabecalho={['Hora', 'Tipo', 'O que aconteceu']} vazio="Nenhum evento registrado.">
          {registro.eventos.map((evento, i) => (
            <tr key={i}>
              <td className={`${TD} w-24 tabular-nums text-muted-foreground`}>{evento.em}</td>
              <td className={TD}>
                <Selo>{TIPO_DO_EVENTO[evento.tipo] ?? evento.tipo}</Selo>
              </td>
              <td className={TD}>{evento.texto}</td>
            </tr>
          ))}
        </Tabela>
      </Cartao>
    </div>
  );
}

/** O registro da data: lendo, o erro (com o que a API disse) ou as três tabelas. Um por data (`key`). */
function RegistroDaData({ data }: { data: string }) {
  const consulta = useRegistro(data);
  const gcs = useGcs();
  /** O nome do GC padrão; sem ele (o NTV-GC não o conhece, ou não respondeu), o id. */
  const nomeDoGc = (id: string): string => gcs.data?.find((gc) => gc.id === id)?.nome ?? id;

  if (consulta.data !== undefined) return <Tabelas registro={consulta.data} nomeDoGc={nomeDoGc} />;
  if (consulta.isError) {
    return (
      <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
        {`Não deu para ler o registro de ${dataBr(data)}: ${mensagensDoErro(consulta.error).join('; ')}`}
      </div>
    );
  }
  return <p className="text-sm text-muted-foreground">Lendo o registro de {dataBr(data)}…</p>;
}

/**
 * A tela "Registro" (`/registro?data=AAAA-MM-DD`): o que foi ao ar em cada data com grade armada. Abre na data do
 * endereço, se ela tem registro; senão na mais nova. O CSV é o do serviço (`/api/registro/<data>/csv`), que o navegador
 * baixa; a tela só aponta para ele.
 */
export function TelaRegistro() {
  const [parametros, setParametros] = useSearchParams();
  const datas = useDatasDoRegistro();
  const lista = datas.data;
  const pedida = parametros.get('data');
  const data = lista === undefined ? undefined : lista.find((d) => d === pedida) ?? lista[0];

  let cabecalho: ReactNode = null;
  if (lista === undefined) {
    cabecalho = datas.isError ? (
      <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
        {`Não deu para ler as datas do registro: ${mensagensDoErro(datas.error).join('; ')}`}
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Lendo as datas…</p>
    );
  } else if (data === undefined) {
    cabecalho = <p className="text-sm text-muted-foreground">Nenhuma grade armada ainda</p>;
  } else {
    cabecalho = (
      <div className="mb-4 flex items-center gap-3">
        <select
          aria-label="Data do registro"
          className={CLASSE_DA_LISTA}
          value={data}
          onChange={(e) => setParametros({ data: e.target.value }, { replace: true })}
        >
          {lista.map((d) => (
            <option key={d} value={d}>
              {DIAS[diaDaSemana(d)]} {dataBr(d)}
            </option>
          ))}
        </select>
        <Button asChild variant="outline" className="ml-auto">
          <a href={`/api/registro/${data}/csv`}>Baixar CSV</a>
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h2 className="sr-only">Registro</h2>
      {cabecalho}
      {data !== undefined && <RegistroDaData key={data} data={data} />}
    </div>
  );
}
