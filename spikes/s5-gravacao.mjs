// S5 — parar e iniciar a gravação em sequência: quantos arquivos e quanto se perde.
// Fase 1: StopRecording e StartRecording na hora, um atrás do outro.
// Fase 2: como o adaptador do playout, que só manda StartRecording quando o vMix já diz que não está
// gravando: StopRecording, espera <recording> ficar False, StartRecording.
// Só na máquina de teste.
import { agoraIso, args, espera, estadoXml, exigirVmix, fn, raiz, tagCompleta } from './lib/vmix.mjs';

const a = args();
if (a.help) {
  console.log('uso: node spikes/s5-gravacao.mjs [--segundos 10]');
  process.exit(0);
}
const segundos = Number(a.segundos ?? 10);
await exigirVmix();

let anterior = null;
let lendo = false;
const vigia = setInterval(async () => {
  if (lendo) return;
  lendo = true;
  try {
    const tag = tagCompleta(await estadoXml(), 'recording');
    if (tag !== anterior) console.log(`${agoraIso()} ${tag}`);
    anterior = tag;
  } catch (e) {
    console.log(`${agoraIso()} erro: ${e.message}`);
  } finally {
    lendo = false;
  }
}, 100);

const passo = async (nome) => {
  console.log(`${agoraIso()} → ${nome}`);
  await fn(nome);
};

async function esperarGravando(valor, limiteMs = 30_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limiteMs) {
    if ((raiz(await estadoXml(), 'recording') === 'True') === valor) return Date.now() - t0;
    await espera(50);
  }
  return null;
}
const ms = (v) => (v === null ? 'não aconteceu em 30 s' : `${v} ms`);

console.log(`${agoraIso()} === Fase 1: parar e iniciar na hora`);
await passo('StartRecording');
await espera(segundos * 1000);
await passo('StopRecording');
await passo('StartRecording');
await espera(segundos * 1000);
await passo('StopRecording');
console.log(`${agoraIso()} fase 1: o vMix parou de gravar em ${ms(await esperarGravando(false))}`);
await espera(3000);

console.log(`${agoraIso()} === Fase 2: como o adaptador (espera parar antes de iniciar)`);
await passo('StartRecording');
await espera(segundos * 1000);
await passo('StopRecording');
const parou = await esperarGravando(false);
console.log(`${agoraIso()} fase 2: o vMix parou de gravar em ${ms(parou)}`);
await passo('StartRecording');
const voltou = await esperarGravando(true);
console.log(`${agoraIso()} fase 2: o vMix voltou a gravar em ${ms(voltou)}`);
await espera(segundos * 1000);
await passo('StopRecording');
await esperarGravando(false);
await espera(1000);
clearInterval(vigia);
console.log('\nAgora abra a pasta de gravação do vMix e confira: quantos arquivos, a duração de cada um e o trecho perdido entre eles.');
console.log('A fase 1 deve ter gerado 1 ou 2 arquivos e a fase 2, 2 arquivos; os horários acima ajudam a separar.');
