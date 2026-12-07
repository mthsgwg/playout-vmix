// S1/S4 — como o vMix mostra a queda/ausência de sinal num input SRT.
// Grava todos os atributos do input a cada --ms em CSV, imprime só o que mudou,
// detecta áudio mudo pelos medidores e imagem parada por snapshots iguais.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { acharInput, agoraIso, args, espera, estadoXml, exigirVmix, fn, inputs, raiz } from './lib/vmix.mjs';

const USO = `uso: node spikes/s1-sinal-srt.mjs --input <número ou título do input SRT> [--ms 250] [--saida s1.csv]
                [--snapshots ./snapshots] [--ignorar position,meterF1,meterF2]
  --ignorar: atributos que mudam o tempo todo e não devem poluir o console (continuam no CSV).`;

const a = args();
if (a.help || !a.input) {
  console.log(USO);
  process.exit(a.help ? 0 : 1);
}
const ms = Number(a.ms ?? 250);
const saida = a.saida ?? 's1.csv';
const pasta = resolve(a.snapshots ?? 'snapshots');
const ignorar = new Set(String(a.ignorar ?? 'position,meterF1,meterF2').split(','));
mkdirSync(pasta, { recursive: true });

const xml0 = await exigirVmix();
const todos = inputs(xml0);
console.log(`vMix ${raiz(xml0, 'version')} — edição ${raiz(xml0, 'edition')} — ${todos.length} inputs`);
const alvo = acharInput(todos, a.input);
if (!alvo) {
  console.error(`Input "${a.input}" não encontrado. Use o número ou o título:\n${todos.map((i) => `  ${i.number}  "${i.title}"`).join('\n')}`);
  process.exit(1);
}
const chave = alvo.key;
console.log(`Input ${alvo.number} "${alvo.title}" (tipo ${alvo.type}, key ${chave})`);

writeFileSync(saida, 'instante;atributos\n');
console.log(`Gravando em ${saida} a cada ${ms} ms; snapshots em ${pasta}. Ctrl+C para parar.`);

let anterior = null;
let audioMudo = null;
let lendo = false;
async function ler() {
  if (lendo) return;
  lendo = true;
  try {
    const xml = await estadoXml();
    const t = agoraIso();
    const inp = inputs(xml).find((i) => i.key === chave);
    if (!inp) {
      console.log(`${t} INPUT SUMIU do XML`);
      return;
    }
    const atual = { ...inp, _external: raiz(xml, 'external'), _recording: raiz(xml, 'recording') };
    appendFileSync(saida, `${t};${JSON.stringify(atual)}\n`);
    if (anterior) {
      const mudou = Object.keys({ ...anterior, ...atual })
        .filter((k) => !ignorar.has(k) && anterior[k] !== atual[k])
        .map((k) => `${k}: ${anterior[k]} → ${atual[k]}`);
      if (mudou.length) console.log(`${t} ${mudou.join(' | ')}`);
    }
    const medidores = Object.keys(atual).filter((k) => k.startsWith('meter'));
    if (medidores.length) {
      const mudo = medidores.every((k) => Number(atual[k]) === 0);
      if (mudo !== audioMudo) console.log(`${t} ${mudo ? 'ÁUDIO MUDO' : 'áudio presente'} (${medidores.map((k) => `${k}=${atual[k]}`).join(' ')})`);
      audioMudo = mudo;
    }
    anterior = atual;
  } catch (e) {
    console.log(`${agoraIso()} erro ao ler: ${e.message}`);
  } finally {
    lendo = false;
  }
}

let n = 0;
let hashAnterior = null;
async function snapshot() {
  const arq = join(pasta, `snap-${String(n++).padStart(5, '0')}.jpg`);
  try {
    await fn('SnapshotInput', { Input: chave, Value: arq });
    await espera(600);
    if (!existsSync(arq)) {
      console.log(`${agoraIso()} snapshot não foi gerado (${arq})`);
      return;
    }
    const h = createHash('sha1').update(readFileSync(arq)).digest('hex');
    if (h === hashAnterior) console.log(`${agoraIso()} IMAGEM IGUAL à anterior (${arq})`);
    hashAnterior = h;
  } catch (e) {
    console.log(`${agoraIso()} erro no snapshot: ${e.message}`);
  }
}

setInterval(ler, ms);
setInterval(snapshot, 2000);
