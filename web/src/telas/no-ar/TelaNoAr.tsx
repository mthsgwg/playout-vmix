import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { enviar, mensagensDoErro, statusDoErro } from '@/api/cliente';
import { chaves, useGcs, useNoAr } from '@/api/consultas';
import type { SituacaoNoAr } from '@/api/tipos';
import { Button } from '@/componentes/ui/button';
import { Cartao } from '@/componentes/ui/cartao';
import { Confirmar } from '@/componentes/ui/confirmar';
import { DIAS, dataBr, dataDe, diaDaSemana, horaDe, horaSegDe, restante } from '@/lib/tempo';
import { cn } from '@/lib/utils';
import { CartaoNoAr } from './CartaoNoAr';
import { EstadoDosServicos, Ponto } from './EstadoDosServicos';
import { FaixaDoVmix } from './FaixaDoVmix';
import { GradeDeHoje } from './GradeDeHoje';
import { ProximasDatas } from './ProximasDatas';

/** Os dois únicos pedidos da tela que mexem no ar. */
type Comando = 'assumir' | 'retomar';

const COMANDOS: Record<Comando, { url: string; feito: string }> = {
  assumir: { url: '/no-ar/assumir-manual', feito: 'Operação manual: a automação parou' },
  retomar: { url: '/no-ar/retomar', feito: 'Automação retomada' },
};

/** Relógio e data do serviço (não do navegador) e o estado de vMix, NTV-GC e da central de avisos. */
function Cabecalho({ agora }: { agora: number }) {
  const data = dataDe(agora);
  return (
    <div className="mb-5 flex items-center gap-6">
      <div className="text-4xl font-semibold tabular-nums">{horaSegDe(agora)}</div>
      <div className="text-muted-foreground">
        {DIAS[diaDaSemana(data)]}, {dataBr(data)}
      </div>
      <EstadoDosServicos />
    </div>
  );
}

function Proximo({ s }: { s: SituacaoNoAr }) {
  return (
    <Cartao titulo="Próximo">
      {s.proximo === null ? (
        <div className="text-sm text-muted-foreground">Rede Minas depois do último item</div>
      ) : (
        <>
          <div className="font-semibold">{s.proximo.nome}</div>
          <div className="text-sm tabular-nums text-muted-foreground">
            {horaDe(s.proximo.inicio)} · em {restante(s.proximo.inicio - s.agora)}
          </div>
        </>
      )}
    </Cartao>
  );
}

function SinaisDasLives({ s }: { s: SituacaoNoAr }) {
  return (
    <Cartao titulo="Sinais das lives">
      {s.sinais.length === 0 ? (
        <div className="text-sm text-muted-foreground">Nenhuma live hoje.</div>
      ) : (
        <ul className="space-y-1">
          {s.sinais.map(({ input, presente }) => (
            <li key={input} className="flex items-center gap-2 text-sm">
              <Ponto ok={presente} /> {input}{' '}
              {presente === null ? 'sinal desconhecido' : presente ? 'com sinal' : 'sem sinal'}
            </li>
          ))}
        </ul>
      )}
    </Cartao>
  );
}

/**
 * A tela "No ar": pergunta ao serviço a cada 500 ms e mostra o que ele diz. Com a grade em andamento, o cartão "NO AR",
 * o próximo, os sinais e **Assumir manual** / **Retomar**; fora dela, o cartão com "Rede Minas" e a fase; sem grade, as
 * próximas datas. Se o serviço para de responder, avisa e esmaece o resto, que pode estar velho.
 */
export function TelaNoAr() {
  const consulta = useNoAr();
  const gcs = useGcs();
  const queryClient = useQueryClient();
  const [confirmar, setConfirmar] = useState<Comando | null>(null);

  const comando = useMutation({
    mutationFn: (qual: Comando) => enviar<SituacaoNoAr>('post', COMANDOS[qual].url),
    onSuccess: async (nova, qual) => {
      // Uma leitura que saiu antes do comando e chega depois traria o estado de antes: fica de fora.
      await queryClient.cancelQueries({ queryKey: chaves.noAr });
      queryClient.setQueryData(chaves.noAr, nova);
      toast.success(COMANDOS[qual].feito);
    },
    onError: (erro) => {
      const texto = mensagensDoErro(erro).join('; ');
      const status = statusDoErro(erro);
      // A recusa (4xx) não mudou nada: aviso comum. O 500 é o comando que valeu mas não foi gravado (um reinício o
      // desfaz), e sem resposta não se sabe se valeu: o aviso fica até o operador fechar.
      if (status !== null && status < 500) toast.error(texto);
      else toast.error(texto, { duration: Infinity, closeButton: true });
    },
  });

  const executar = (qual: Comando) => {
    setConfirmar(null);
    comando.mutate(qual);
  };
  const nomeDoGc = (id: string): string => gcs.data?.find((gc) => gc.id === id)?.nome ?? id;

  const s = consulta.data;
  if (s === undefined) {
    return (
      <div>
        <h2 className="sr-only">No ar</h2>
        {consulta.isError ? (
          <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
            Não deu para ler o que está no ar: {mensagensDoErro(consulta.error).join('; ')}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lendo o que está no ar…</p>
        )}
      </div>
    );
  }

  // A consulta falhou depois de ter dado certo: o que a tela tem é o da última resposta boa.
  const velho = consulta.isError;
  const emAndamento = s.atual !== null && (s.fase === 'noAr' || s.fase === 'preparo');
  // Cada pergunta só vale enquanto o botão dela está na tela: se o estado muda com ela aberta (outra pessoa assumiu ou
  // retomou, a grade acabou), ela fecha sem mandar nada, e não volta sozinha se o estado voltar.
  const oferecido: Record<Comando, boolean> = { assumir: emAndamento && !s.manual, retomar: s.manual };
  if (confirmar !== null && !oferecido[confirmar]) setConfirmar(null);

  return (
    <div>
      <h2 className="sr-only">No ar</h2>
      {velho && (
        <div role="alert" className="mb-4 rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
          O serviço do playout não responde desde {horaSegDe(s.agora)} (o que aparece abaixo pode estar velho)
        </div>
      )}
      <div className={cn(velho && 'opacity-50')}>
        <Cabecalho agora={s.agora} />
        <FaixaDoVmix vmix={s.vmix} />
        {s.manual && (
          <div className="mb-4 flex items-center gap-3 rounded bg-orange-500 px-4 py-3 text-white">
            <div>
              <span className="font-semibold">
                {s.manualDesde === null
                  ? 'Automação parada — operação manual'
                  : `Automação parada — operação manual desde ${horaSegDe(s.manualDesde)}`}
              </span>
              <span>. O playout não mexe no vMix até você retomar.</span>
            </div>
            <Button
              variant="outline"
              className="ml-auto text-foreground"
              disabled={comando.isPending}
              onClick={() => setConfirmar('retomar')}
            >
              Retomar
            </Button>
          </div>
        )}
        {s.fase === 'semGrade' ? (
          <ProximasDatas hoje={dataDe(s.agora)} />
        ) : (
          <>
            <CartaoNoAr s={s} nomeDoGc={nomeDoGc} />
            {emAndamento && (
              <div className="mt-4 grid grid-cols-3 gap-4">
                <Proximo s={s} />
                <SinaisDasLives s={s} />
                <Cartao titulo="Operação">
                  {s.manual ? (
                    <Button disabled={comando.isPending} onClick={() => setConfirmar('retomar')}>
                      Retomar
                    </Button>
                  ) : (
                    <Button variant="destructive" disabled={comando.isPending} onClick={() => setConfirmar('assumir')}>
                      Assumir manual
                    </Button>
                  )}
                  <div className="mt-2 text-xs text-muted-foreground">
                    Assumir manual para a automação na hora e deixa o vMix como está.
                  </div>
                </Cartao>
              </div>
            )}
            <GradeDeHoje s={s} />
          </>
        )}
      </div>

      {confirmar === 'assumir' && oferecido.assumir && (
        <Confirmar
          titulo="Assumir manual?"
          perigo
          botao="Assumir manual"
          texto={
            'A automação para agora e o vMix fica exatamente como está.\n' +
            'Nenhum corte, GC ou gravação acontece sozinho até você clicar em Retomar.'
          }
          onNao={() => setConfirmar(null)}
          onSim={() => executar('assumir')}
        />
      )}
      {confirmar === 'retomar' && oferecido.retomar && (
        <Confirmar
          titulo="Retomar a automação?"
          botao="Retomar"
          texto={
            'O playout volta a seguir o relógio: vai para o que o plano diz que deveria estar no ar agora.\n' +
            'Um vídeo retoma na posição correspondente à hora.'
          }
          onNao={() => setConfirmar(null)}
          onSim={() => executar('retomar')}
        />
      )}
    </div>
  );
}
