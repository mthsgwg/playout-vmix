import type { ReactNode } from 'react';
import { mensagensDoErro } from '@/api/cliente';
import { useConfiguracao } from '@/api/consultas';
import type { ConfiguracaoPublica, Tempos } from '@/api/tipos';
import { Cartao } from '@/componentes/ui/cartao';

/** Os dias da semana por extenso, de domingo (0) a sábado (6), como a conferência semanal os diz. */
const DIAS_POR_EXTENSO = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** O tempo da configuração sem perder nada: '5 min', '90 s', '1,5 s', '500 ms'. */
function tempoTexto(ms: number): string {
  if (ms === 0) return '0 s';
  if (ms < 1000) return `${ms} ms`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  return `${String(ms / 1000).replace('.', ',')} s`;
}

/** Cada tempo do motor com o nome que o operador entende, na ordem em que a tela os mostra. */
const TEMPOS: ReadonlyArray<{ chave: keyof Tempos; nome: string; depois?: string }> = [
  { chave: 'reservaAposMs', nome: 'Paciência no começo de uma live' },
  { chave: 'quedaParaContingenciaMs', nome: 'Queda durante a live' },
  { chave: 'esperaVoltaMs', nome: 'Live dada como encerrada', depois: ' sem sinal' },
  { chave: 'avisoSemSinalMs', nome: 'Aviso de live sem sinal' },
  { chave: 'liveEstavelMs', nome: 'Sinal contínuo para a live contar como começada' },
  { chave: 'voltouEstavelMs', nome: 'Live estável para avisar que chegou ou voltou' },
  { chave: 'preCarregarMs', nome: 'Antecedência para carregar o vídeo' },
  { chave: 'retomarMinimoRestanteMs', nome: 'Mínimo restante para retomar um vídeo' },
  { chave: 'retentarFonteFixaMs', nome: 'Nova tentativa de fonte fixa (com a tela de segurança no ar)' },
  { chave: 'retentarGcMs', nome: 'Nova tentativa de tirar um GC do ar' },
  { chave: 'retentarArquivoMs', nome: 'Prazo de um arquivo que não entra no ar' },
  { chave: 'avisoInstavelIntervaloMs', nome: 'Intervalo entre avisos de live instável' },
];

/** Um cartão da configuração: o título e a lista de campo e valor. */
function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section aria-label={titulo}>
      <Cartao titulo={titulo}>
        <dl>{children}</dl>
      </Cartao>
    </section>
  );
}

function Campo({ nome, children }: { nome: string; children: ReactNode }) {
  return (
    <div className="flex gap-4 py-1 text-sm">
      <dt className="w-80 shrink-0 text-muted-foreground">{nome}</dt>
      <dd className="min-w-0 break-all font-mono">{children}</dd>
    </div>
  );
}

const Dica = ({ children }: { children: ReactNode }) => (
  <span className="font-sans text-muted-foreground"> ({children})</span>
);

/** Telegram e sinal de vida só dizem se estão configurados: o token, o chat e o endereço nunca chegam à tela. */
function Configurado({ configurado, dica, semDica }: { configurado: boolean; dica: string; semDica?: string }) {
  if (configurado) {
    return (
      <>
        <span>configurado</span>
        <Dica>{dica}</Dica>
      </>
    );
  }
  return (
    <>
      <span>não configurado</span>
      {semDica !== undefined && <Dica>{semDica}</Dica>}
    </>
  );
}

function Configuracao({ config }: { config: ConfiguracaoPublica }) {
  const { vmix, ntvGc, telegram, sinalDeVida, tempos, servico, midia, conferencia } = config;
  return (
    <div className="max-w-3xl space-y-4">
      <div role="note" className="rounded bg-muted px-4 py-3 text-sm">
        Só leitura. Para mudar, edite o <span className="font-mono">playout.config.json</span> e reinicie o serviço (veja o
        SERVICO.md).
      </div>
      <Secao titulo="vMix">
        <Campo nome="Endereço">{vmix.url}</Campo>
        <Campo nome="Input da Rede Minas">{vmix.inputs.redeMinas}</Campo>
        <Campo nome="Input da contingência">{vmix.inputs.contingencia}</Campo>
        <Campo nome="Input da tela de segurança">{vmix.inputs.telaSeguranca}</Campo>
        <Campo nome="Pasta dos snapshots">{vmix.pastaSnapshots}</Campo>
        <Campo nome="Pasta das gravações">{vmix.pastaGravacoes ?? 'não configurada'}</Campo>
        <Campo nome="Reabrir o vMix">
          {vmix.reabrir === null ? (
            'desligado: o playout não reabre o vMix'
          ) : (
            <>
              <span>pela tarefa {vmix.reabrir.tarefa}</span>
              <ul>
                <li>Programa: {vmix.reabrir.programa}</li>
                <li>Preset: {vmix.reabrir.preset}</li>
              </ul>
            </>
          )}
        </Campo>
      </Secao>
      <Secao titulo="NTV-GC">
        <Campo nome="Endereço">{ntvGc.url}</Campo>
      </Secao>
      <Secao titulo="Avisos">
        <Campo nome="Telegram">
          <Configurado
            configurado={telegram.configurado}
            dica="o token não é mostrado"
            semDica="os avisos ficam só no log do serviço"
          />
        </Campo>
        <Campo nome="Sinal de vida externo">
          <Configurado configurado={sinalDeVida.configurado} dica="o endereço não é mostrado" />
        </Campo>
      </Secao>
      <Secao titulo="Vídeos">
        <Campo nome="Pastas liberadas para escolher">
          {midia.pastas.length === 0 ? (
            'nenhuma (só digitando o caminho)'
          ) : (
            <ul>
              {midia.pastas.map((pasta) => (
                <li key={pasta}>{pasta}</li>
              ))}
            </ul>
          )}
        </Campo>
        <Campo nome="ffprobe">{midia.ffprobe}</Campo>
        <Campo nome="ffmpeg">{midia.ffmpeg}</Campo>
      </Secao>
      <Secao titulo="Conferência">
        <Campo nome="Conferência semanal">
          {DIAS_POR_EXTENSO[conferencia.semanal.diaSemana]}, {conferencia.semanal.horario}
        </Campo>
        <Campo nome="Espaço mínimo para gravações">{String(conferencia.espacoMinimoGb).replace('.', ',')} GB</Campo>
      </Secao>
      <Secao titulo="Tempos">
        {TEMPOS.map(({ chave, nome, depois }) => (
          <Campo key={chave} nome={nome}>
            {tempoTexto(tempos[chave])}
            {depois}
          </Campo>
        ))}
      </Secao>
      <Secao titulo="Serviço">
        <Campo nome="Porta">{servico.porta}</Campo>
        <Campo nome="Banco">{servico.banco}</Campo>
      </Secao>
    </div>
  );
}

/**
 * A tela "Configurações": a configuração do serviço como o `GET /api/configuracao` a dá, só para ler (a mudança se faz no
 * `playout.config.json`, com o serviço reiniciado). Segredos nunca chegam aqui: Telegram e sinal de vida só dizem se
 * estão configurados.
 */
export function TelaConfiguracoes() {
  const consulta = useConfiguracao();
  return (
    <div>
      <h2 className="sr-only">Configurações</h2>
      {consulta.data !== undefined ? (
        <Configuracao config={consulta.data} />
      ) : consulta.isError ? (
        <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
          {`Não deu para ler a configuração: ${mensagensDoErro(consulta.error).join('; ')}`}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Lendo a configuração…</p>
      )}
    </div>
  );
}
