// S2 — latência de carga (AddInput) e de corte/fade, com e sem pré-carga.
// ATENÇÃO: corta o programa do vMix. Só na máquina de teste.
import { args, espera, estadoXml, exigirVmix, fn, inputs, raiz } from './lib/vmix.mjs';

const USO = 'uso: node spikes/s2-precisao-corte.mjs --arquivo <caminho.mp4> [--repeticoes 10]';
const a = args();
if (a.help || !a.arquivo) {
  console.log(USO);
  process.exit(a.help ? 0 : 1);
}
const repeticoes = Number(a.repeticoes ?? 10);
await exigirVmix();

const chaves = async () => new Set(inputs(await estadoXml()).map((i) => i.key));
const ativo = async () => raiz(await estadoXml(), 'active');

async function esperarNovoInput(antes, limiteMs = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limiteMs) {
    const novo = inputs(await estadoXml()).find((i) => !antes.has(i.key));
    if (novo) return novo;
    await espera(50);
  }
  throw new Error('input novo não apareceu em 30 s');
}

async function esperarAtivo(numero, desde, limiteMs = 10_000) {
  while (Date.now() - desde < limiteMs) {
    if ((await ativo()) === numero) return Date.now() - desde;
    await espera(20);
  }
  throw new Error(`input ${numero} não ficou ativo em ${limiteMs} ms`);
}

async function esperarFronteira(passoMs = 10_000) {
  const alvo = Math.ceil((Date.now() + 1500) / passoMs) * passoMs;
  await espera(alvo - Date.now());
  return alvo;
}

const med = { carga: [], pronto: [], corte: [], fade: [], semPreCarga: [], atrasoComando: [] };
const original = await ativo();
console.log(`Programa original: input ${original}. ${repeticoes} repetições com ${a.arquivo}`);

for (let r = 1; r <= repeticoes; r++) {
  // Com pré-carga
  let antes = await chaves();
  let t0 = Date.now();
  await fn('AddInput', { Value: `Video|${a.arquivo}` });
  const novo = await esperarNovoInput(antes);
  med.carga.push(Date.now() - t0);
  while (Number((inputs(await estadoXml()).find((i) => i.key === novo.key) ?? {}).duration ?? 0) <= 0) await espera(50);
  med.pronto.push(Date.now() - t0);

  let T = await esperarFronteira();
  med.atrasoComando.push(Date.now() - T);
  await fn('Cut', { Input: novo.key });
  med.corte.push(await esperarAtivo(novo.number, T));

  await fn('Cut', { Input: original });
  T = await esperarFronteira();
  await fn('Fade', { Input: novo.key, Duration: '1000' });
  med.fade.push(await esperarAtivo(novo.number, T));

  await fn('Cut', { Input: original });
  await fn('RemoveInput', { Input: novo.key });

  // Sem pré-carga: AddInput e corte no mesmo instante
  antes = await chaves();
  T = await esperarFronteira();
  await fn('AddInput', { Value: `Video|${a.arquivo}` });
  const frio = await esperarNovoInput(antes);
  await fn('Cut', { Input: frio.key });
  med.semPreCarga.push(await esperarAtivo(frio.number, T));
  await fn('Cut', { Input: original });
  await fn('RemoveInput', { Input: frio.key });

  console.log(`#${r}: carga ${med.carga.at(-1)} ms, pronto ${med.pronto.at(-1)} ms, corte ${med.corte.at(-1)} ms, fade ${med.fade.at(-1)} ms, sem pré-carga ${med.semPreCarga.at(-1)} ms`);
}

const est = (xs) => `mín ${Math.min(...xs)} / média ${Math.round(xs.reduce((s, x) => s + x, 0) / xs.length)} / máx ${Math.max(...xs)} ms`;
console.log('\nResumo:');
for (const [nome, xs] of Object.entries(med)) console.log(`  ${nome.padEnd(14)} ${est(xs)}`);
