// S2 — precisão do corte, pelo mesmo caminho do executor do playout (Plano 2):
//   - normal: o arquivo é carregado com antecedência (o motor carrega 2 min antes) e, na hora marcada,
//     o executor manda Play e depois Cut (ou Fade);
//   - retomada (serviço reiniciado no meio do item): AddInput na hora, espera o arquivo abrir,
//     SetPosition no ponto onde o item estaria, Play e Cut.
// Mede, a partir da hora marcada, quando o input vira o programa (<active>) e quando o vídeo anda (position).
// ATENÇÃO: corta o programa do vMix. Só na máquina de teste.
import { args, espera, estadoXml, exigirVmix, fn, inputs, raiz } from './lib/vmix.mjs';

const USO = 'uso: node spikes/s2-precisao-corte.mjs --arquivo <caminho.mp4> [--repeticoes 10] [--retomarEm 30000]';
const a = args();
if (a.help || !a.arquivo) {
  console.log(USO);
  process.exit(a.help ? 0 : 1);
}
const repeticoes = Number(a.repeticoes ?? 10);
const retomarEm = Number(a.retomarEm ?? 30_000);
await exigirVmix();

const ler = async () => {
  const xml = await estadoXml();
  return { ativo: raiz(xml, 'active'), lista: inputs(xml) };
};
const chaves = async () => new Set((await ler()).lista.map((i) => i.key));

async function esperarNovoInput(antes, limiteMs = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limiteMs) {
    const novo = (await ler()).lista.find((i) => !antes.has(i.key));
    if (novo) return novo;
    await espera(50);
  }
  throw new Error(`o input novo não apareceu em ${limiteMs / 1000} s`);
}

async function esperarAbrir(key, limiteMs = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limiteMs) {
    const input = (await ler()).lista.find((i) => i.key === key);
    if (Number(input?.duration ?? 0) > 0) return;
    await espera(50);
  }
  throw new Error(`o arquivo não abriu (duração 0) em ${limiteMs / 1000} s`);
}

/** Espera a próxima hora "redonda" de 10 s do relógio (pelo menos 1,5 s à frente) e devolve esse instante. */
async function esperarFronteira(passoMs = 10_000) {
  const alvo = Math.ceil((Date.now() + 1500) / passoMs) * passoMs;
  await espera(alvo - Date.now());
  return alvo;
}

/**
 * Lê o XML a cada 20 ms até o input estar no programa e o vídeo passar de `alvoMs`.
 * Devolve os ms desde `desde` de cada um (null se não aconteceu em `limiteMs`) e a posição do vídeo quando ele
 * entrou no programa. Compara pela key: o vMix renumera os inputs quando um é removido.
 */
async function medir(key, desde, alvoMs, limiteMs) {
  let noAr = null;
  let anda = null;
  let posicaoAoEntrar = null;
  while (Date.now() - desde < limiteMs && (noAr === null || anda === null)) {
    const { ativo, lista } = await ler();
    const passou = Date.now() - desde;
    const input = lista.find((i) => i.key === key);
    const posicao = Number(input?.position ?? NaN);
    if (noAr === null && input && ativo === input.number) {
      noAr = passou;
      posicaoAoEntrar = posicao;
    }
    if (anda === null && posicao > alvoMs) anda = passou;
    await espera(20);
  }
  return { noAr, anda, posicaoAoEntrar };
}

const inicio = await ler();
const original = inicio.lista.find((i) => i.number === inicio.ativo);
if (!original) {
  console.error('Nenhum input no programa. Ponha um input qualquer no ar (uma cor, por exemplo) e rode de novo.');
  process.exit(1);
}
console.log(`Programa original: ${original.number} "${original.title}". ${repeticoes} repetições com ${a.arquivo}.`);
console.log('Na hora marcada o script manda Play e depois Cut/Fade, como o executor do playout.\n');

const med = {
  carga: [], abriu: [], atrasoDoScript: [],
  corteNoAr: [], corteAnda: [], fadeNoAr: [], fadeAnda: [], retomadaNoAr: [], retomadaAnda: [],
};
const posicoesAoEntrar = [];
const falhas = [];
const criados = new Set();
const anotar = (nome, valor, r) => (valor === null ? falhas.push(`#${r} ${nome}: não aconteceu no prazo`) : med[nome].push(valor));
const ms = (v) => (v === null ? '—' : `${v} ms`);

async function adicionar() {
  const antes = await chaves();
  await fn('AddInput', { Value: `Video|${a.arquivo}` });
  const novo = await esperarNovoInput(antes);
  criados.add(novo.key);
  return novo;
}
async function remover(key) {
  await fn('Cut', { Input: original.key });
  await fn('RemoveInput', { Input: key });
  criados.delete(key);
}

for (let r = 1; r <= repeticoes; r++) {
  try {
    // 1. Carga com antecedência
    const t0 = Date.now();
    const novo = await adicionar();
    med.carga.push(Date.now() - t0);
    await esperarAbrir(novo.key);
    med.abriu.push(Date.now() - t0);

    // 2. Corte na hora marcada
    let T = await esperarFronteira();
    med.atrasoDoScript.push(Date.now() - T);
    await fn('Play', { Input: novo.key });
    await fn('Cut', { Input: novo.key });
    const corte = await medir(novo.key, T, 0, 10_000);
    anotar('corteNoAr', corte.noAr, r);
    anotar('corteAnda', corte.anda, r);

    // 3. Fade de 1 s na hora marcada, com o vídeo de volta ao começo
    await fn('Cut', { Input: original.key });
    await fn('Pause', { Input: novo.key });
    await fn('SetPosition', { Input: novo.key, Value: '0' });
    T = await esperarFronteira();
    await fn('Play', { Input: novo.key });
    await fn('Fade', { Input: novo.key, Duration: '1000' });
    const fade = await medir(novo.key, T, 0, 10_000);
    anotar('fadeNoAr', fade.noAr, r);
    anotar('fadeAnda', fade.anda, r);
    await remover(novo.key);

    // 4. Retomada sem pré-carga: tudo a partir da hora marcada
    T = await esperarFronteira();
    const frio = await adicionar();
    await esperarAbrir(frio.key);
    await fn('SetPosition', { Input: frio.key, Value: String(retomarEm) });
    await fn('Play', { Input: frio.key });
    await fn('Cut', { Input: frio.key });
    const retomada = await medir(frio.key, T, retomarEm, 30_000);
    anotar('retomadaNoAr', retomada.noAr, r);
    anotar('retomadaAnda', retomada.anda, r);
    posicoesAoEntrar.push(retomada.posicaoAoEntrar);
    await remover(frio.key);

    console.log(
      `#${r}: carga ${ms(med.carga.at(-1))} (abriu ${ms(med.abriu.at(-1))})` +
        ` | corte: no ar ${ms(corte.noAr)}, anda ${ms(corte.anda)}` +
        ` | fade: no ar ${ms(fade.noAr)}, anda ${ms(fade.anda)}` +
        ` | retomada: no ar ${ms(retomada.noAr)}, anda ${ms(retomada.anda)}, entrou em ${retomada.posicaoAoEntrar} ms do vídeo`,
    );
  } catch (e) {
    falhas.push(`#${r} erro: ${e.message}`);
    console.log(`#${r}: erro — ${e.message}`);
    await fn('Cut', { Input: original.key }).catch(() => undefined);
    for (const key of criados) await fn('RemoveInput', { Input: key }).then(() => criados.delete(key), () => undefined);
  }
}

const est = (xs) =>
  xs.length === 0
    ? 'sem medidas'
    : `mín ${Math.min(...xs)} / média ${Math.round(xs.reduce((s, x) => s + x, 0) / xs.length)} / máx ${Math.max(...xs)} ms (${xs.length}x)`;
console.log('\nResumo (carga e abriu contam do AddInput; o resto conta da hora marcada):');
for (const [nome, xs] of Object.entries(med)) console.log(`  ${nome.padEnd(15)} ${est(xs)}`);
console.log(`  posição ao entrar na retomada (pedido: ${retomarEm} ms): ${posicoesAoEntrar.join(', ') || '—'}`);
if (falhas.length > 0) console.log(`\nFalhas:\n  ${falhas.join('\n  ')}`);
if (criados.size > 0) console.log(`\nInputs que ficaram no vMix (apague à mão): ${[...criados].join(', ')}`);
