import { mensagensDoErro } from '@/api/cliente';
import { useInputsFixos } from '@/api/consultas';
import type { InputFixo, PapelFixo } from '@/api/tipos';
import { Cartao } from '@/componentes/ui/cartao';
import { Ponto } from '@/telas/no-ar/EstadoDosServicos';

/** Os inputs fixos na ordem do protótipo (a API os manda na da configuração: Rede Minas primeiro), com o nome de cada um. */
const PAPEIS: ReadonlyArray<{ papel: PapelFixo; nome: string }> = [
  { papel: 'contingencia', nome: 'Contingência' },
  { papel: 'telaSeguranca', nome: 'Tela de segurança' },
  { papel: 'redeMinas', nome: 'Rede Minas' },
];

/** Item da grade → Contingência → Tela de segurança: o caminho de quem cai, como o protótipo o desenha. */
const CAMINHO = ['Item da grade', 'Contingência', 'Tela de segurança'];

const CELULA = 'py-1.5 pr-3';

/** O que o vMix tem para o input: o número e o título, ou, se ele não serve, o problema (em vermelho). */
function NoVmix({ fixo }: { fixo: InputFixo }) {
  if (fixo.problema !== null) return <span className="text-red-700">{fixo.problema}</span>;
  if (fixo.numero === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span>
      nº {fixo.numero}
      {fixo.titulo !== null && ` · ${fixo.titulo}`}
    </span>
  );
}

function InputsFixos() {
  const consulta = useInputsFixos();

  // Uma leitura que falhou depois de dar certo não deixa os números de antes na tela: o vMix pode ter saído do ar.
  if (consulta.isError) {
    return (
      <div role="alert" className="rounded bg-destructive px-4 py-3 font-medium text-destructive-foreground">
        {mensagensDoErro(consulta.error).join('; ')}
      </div>
    );
  }
  if (consulta.data === undefined) return <p className="text-sm text-muted-foreground">Lendo os inputs do vMix…</p>;

  const fixos = consulta.data;
  return (
    <table aria-label="Inputs fixos no vMix" className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1 pr-3 font-normal">Papel</th>
          <th className="py-1 pr-3 font-normal">Configurado</th>
          <th className="py-1 font-normal">No vMix</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {PAPEIS.flatMap(({ papel, nome }) => {
          const fixo = fixos.find((f) => f.papel === papel);
          if (fixo === undefined) return [];
          return (
            <tr key={papel}>
              <td className={CELULA}>
                <span className="flex items-center gap-2">
                  <Ponto ok={fixo.problema === null} />
                  {nome}
                </span>
              </td>
              <td className={`${CELULA} font-mono`}>{fixo.ref}</td>
              <td className="py-1.5">
                <NoVmix fixo={fixo} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * A tela "Contingência": o que a contingência é e quando entra (texto fixo, do protótipo) e os três inputs fixos do
 * vMix como estão agora. A tela só lê: as peças da contingência se montam no vMix, não aqui.
 */
export function TelaContingencia() {
  return (
    <div className="max-w-3xl space-y-4">
      <h2 className="sr-only">Contingência</h2>
      <Cartao titulo="Como a contingência funciona">
        <div className="space-y-2 text-sm">
          <p>
            A contingência é um <b>input fixo do preset do vMix</b>: uma lista de peças curtas (vinhetas, chamadas,
            institucionais) tocando em loop. Ela é montada e mantida no próprio vMix, não aqui.
          </p>
          <p>
            Ela entra quando sobra tempo antes de um horário fixo, quando uma live não chega ou cai, e quando um vídeo
            falha. Na hora do fixo, o corte é seco, mesmo no meio de uma peça.
          </p>
          <p>
            Se a contingência falhar, entra a <b>tela de segurança</b> (outro input fixo: imagem com logo). Nunca fica
            preto.
          </p>
        </div>
        <ol aria-label="Do item da grade à tela de segurança" className="mt-4 flex items-center gap-2 text-sm">
          {CAMINHO.flatMap((passo, i) => [
            i > 0 && (
              <li key={`seta-${passo}`} aria-hidden>
                →
              </li>
            ),
            <li key={passo} className="rounded border border-border px-3 py-1.5">
              {passo}
            </li>,
          ])}
        </ol>
      </Cartao>
      <Cartao titulo="Inputs fixos no vMix agora">
        <InputsFixos />
        <div className="mt-2 text-xs text-muted-foreground">
          Para trocar as peças, edite a lista do input "Contingência" no vMix e salve o preset.
        </div>
      </Cartao>
    </div>
  );
}
