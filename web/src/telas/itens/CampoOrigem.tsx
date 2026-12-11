import { useEffect, useId, useState, type ReactNode } from 'react';
import { mensagensDoErro } from '@/api/cliente';
import { usePreviaDeOrigem } from '@/api/consultas';
import type { Origem } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Input } from '@/componentes/ui/input';
import { Selo } from '@/componentes/ui/selo';
import { duracaoTexto, quando } from '@/lib/tempo';
import { nomeDoCaminho } from '@/lib/texto';
import { SeletorDeArquivo } from './SeletorDeArquivo';

/** Quanto esperar depois da última tecla para pedir a prévia (um pedido por caminho digitado, não por tecla). */
const ESPERA_DA_PREVIA_MS = 400;

/** Uma opção de rádio com o rótulo ao lado. */
export function Opcao({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-1.5">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="accent-primary" />
      {children}
    </label>
  );
}

/** `valor`, só depois de `ms` sem mudar. */
function useAtrasado<T>(valor: T, ms: number): T {
  const [atrasado, setAtrasado] = useState(valor);
  useEffect(() => {
    const espera = setTimeout(() => setAtrasado(valor), ms);
    return () => clearTimeout(espera);
  }, [valor, ms]);
  return atrasado;
}

/** A prévia do que a origem tocaria na `data`, pedida só depois da última tecla do caminho. */
export const usePreviaAtrasada = (origem: Origem | null, data: string) =>
  usePreviaDeOrigem(useAtrasado(origem, ESPERA_DA_PREVIA_MS), data);

/** "Hoje entraria: <arquivo> · <duração> · <quando>", com o episódio antigo em âmbar e o erro em vermelho. */
function PreviaDaOrigem({ origem, data }: { origem: Origem; data: string }) {
  const consulta = usePreviaAtrasada(origem, data);
  if (!origem.caminho.trim()) return null;
  if (consulta.isError) {
    return (
      <div className="mt-2 text-xs">
        <Selo cor="vermelho">✕ {mensagensDoErro(consulta.error).join('; ')}</Selo>
      </div>
    );
  }
  const previa = consulta.data;
  if (previa === undefined) {
    return consulta.isFetching ? <div className="mt-2 text-xs text-muted-foreground">Hoje entraria: …</div> : null;
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
      {previa.arquivo !== null && (
        <span className="text-muted-foreground">
          Hoje entraria: <b className="text-foreground">{nomeDoCaminho(previa.arquivo.caminho)}</b>
          {previa.duracaoMs !== null && ` · ${duracaoTexto(previa.duracaoMs)}`} · {quando(previa.arquivo.modificadoEm)}
        </span>
      )}
      {previa.antigo && <Selo cor="ambar">⚠ mais de 7 dias</Selo>}
      {previa.erro !== null && <Selo cor="vermelho">✕ {previa.erro}</Selo>}
    </div>
  );
}

/**
 * De onde vem um vídeo: a pasta do programa (o mais recente) ou um arquivo fixo e, com `permitirNenhuma`, "sem reserva".
 * O caminho se digita ou se escolhe (**Escolher…**); embaixo, o que entraria na `data`.
 */
export function CampoOrigem({
  rotulo,
  origem,
  permitirNenhuma = false,
  data,
  onMudar,
}: {
  rotulo: string;
  origem: Origem | null;
  permitirNenhuma?: boolean;
  data: string;
  onMudar: (origem: Origem | null) => void;
}) {
  const grupo = useId();
  const [escolhendo, setEscolhendo] = useState(false);
  const tipo = origem?.tipo ?? 'nenhuma';
  return (
    <div className="text-sm">
      <div className="mb-1 font-medium">{rotulo}</div>
      <div className="mb-2 flex flex-wrap gap-4">
        {permitirNenhuma && (
          <Opcao name={grupo} checked={tipo === 'nenhuma'} onChange={() => onMudar(null)}>
            Sem reserva
          </Opcao>
        )}
        <Opcao name={grupo} checked={tipo === 'pasta'} onChange={() => onMudar({ tipo: 'pasta', caminho: '' })}>
          Pasta do programa (o mais recente)
        </Opcao>
        <Opcao name={grupo} checked={tipo === 'arquivo'} onChange={() => onMudar({ tipo: 'arquivo', caminho: '' })}>
          Arquivo fixo
        </Opcao>
      </div>
      {origem !== null && (
        <>
          <div className="flex gap-2">
            <Input
              aria-label={rotulo}
              className="font-mono"
              value={origem.caminho}
              placeholder={origem.tipo === 'pasta' ? 'D:\\Programas\\...' : 'D:\\...\\arquivo.mp4'}
              onChange={(e) => onMudar({ ...origem, caminho: e.target.value })}
            />
            <Button type="button" variant="outline" onClick={() => setEscolhendo(true)}>
              Escolher…
            </Button>
          </div>
          <PreviaDaOrigem origem={origem} data={data} />
          {escolhendo && (
            <SeletorDeArquivo
              modo={origem.tipo}
              inicial={origem.caminho}
              onFechar={() => setEscolhendo(false)}
              onEscolher={(caminho) => {
                onMudar({ ...origem, caminho });
                setEscolhendo(false);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
