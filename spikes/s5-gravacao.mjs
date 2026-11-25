// S5 — parar e iniciar a gravação em sequência: quantos arquivos e quanto se perde.
// Só na máquina de teste.
import { agoraIso, args, espera, estadoXml, exigirVmix, fn, tagCompleta } from './lib/vmix.mjs';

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

await passo('StartRecording');
await espera(segundos * 1000);
await passo('StopRecording');
await passo('StartRecording');
await espera(segundos * 1000);
await passo('StopRecording');
await espera(2000);
clearInterval(vigia);
console.log('\nAgora abra a pasta de gravação do vMix e confira: quantos arquivos, a duração de cada um e o trecho perdido entre eles.');
