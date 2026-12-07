// Biblioteca mínima para os spikes: fala com a API HTTP do vMix sem dependências.
// Uso: VMIX_URL=http://127.0.0.1:8088 node spikes/<script>.mjs ...

export const VMIX_URL = process.env.VMIX_URL ?? 'http://127.0.0.1:8088';

export const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fn(nome, params = {}) {
  const q = new URLSearchParams({ Function: nome, ...params });
  const res = await fetch(`${VMIX_URL}/api/?${q}`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`vMix ${nome} → HTTP ${res.status}: ${await res.text()}`);
}

export async function estadoXml() {
  const res = await fetch(`${VMIX_URL}/api/`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`vMix estado → HTTP ${res.status}`);
  return res.text();
}

/** Atributos de cada <input ...> do XML, mais `texto` com o conteúdo interno. */
export function inputs(xml) {
  const lista = [];
  const re = /<input\s([^>]*?)(\/>|>([\s\S]*?)<\/input>)/g;
  for (const m of xml.matchAll(re)) {
    const attrs = {};
    for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    attrs.texto = (m[3] ?? '').trim();
    lista.push(attrs);
  }
  return lista;
}

const normal = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Acha um input pelo número, pela key ou pelo título (ignora espaços repetidos e maiúsculas). */
export function acharInput(lista, ref) {
  const r = String(ref);
  return lista.find((i) => i.number === r || i.key === r || i.title === r)
    ?? lista.find((i) => normal(i.title) === normal(r));
}

/** Conteúdo de uma tag de primeiro nível (<external>, <recording>, <edition>, <version>, <active>...). */
export function raiz(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : null;
}

/** A tag inteira, com atributos — útil para logar <recording duration="..">True</recording>. */
export function tagCompleta(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?</${tag}>|<${tag}(?:\\s[^>]*)?/>`));
  return m ? m[0] : null;
}

/** `--chave valor` e `--flag` → objeto. */
export function args(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const chave = argv[i].slice(2);
    const prox = argv[i + 1];
    if (prox === undefined || prox.startsWith('--')) out[chave] = true;
    else { out[chave] = prox; i++; }
  }
  return out;
}

export const agoraIso = () => new Date().toISOString();

export async function exigirVmix() {
  try {
    return await estadoXml();
  } catch (e) {
    console.error(`Não consegui falar com o vMix em ${VMIX_URL} (${e.message}). O Web Controller está ligado?`);
    process.exit(2);
  }
}
