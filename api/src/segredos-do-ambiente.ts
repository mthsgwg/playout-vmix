/** As variáveis com o proxy que o Node segue (`NODE_USE_ENV_PROXY`): as duas grafias, que fora do Windows são variáveis diferentes. */
const VARIAVEIS_DO_PROXY = ['HTTPS_PROXY', 'https_proxy'] as const;

/**
 * A senha de uma URL de proxy com credenciais (`http://usuario:senha@host:porta`), decodificada (`%40` → `@`): é assim
 * que um cliente HTTP a manda, e assim que ela pode aparecer num erro. Com `%` malformado, a senha como veio na URL.
 * Vazia se a URL não tem senha ou não é uma URL.
 */
function senhaDaUrl(valor: string): string {
  try {
    const { password } = new URL(valor);
    try {
      return decodeURIComponent(password);
    } catch {
      return password;
    }
  } catch {
    return '';
  }
}

/**
 * Os segredos do ambiente que nenhum log nem relato pode repetir: cada valor não vazio de `HTTPS_PROXY` e de
 * `https_proxy` (os dois, não um ou outro) e, se o proxy leva usuário e senha, a senha sozinha. Só o `main.ts` lê o
 * `process.env`; aqui só se lê o `ambiente` que ele passa. Nunca lança.
 */
export function segredosDoAmbiente(ambiente: Readonly<Record<string, string | undefined>>): string[] {
  const segredos = new Set<string>();
  for (const nome of VARIAVEIS_DO_PROXY) {
    const valor = ambiente[nome]?.trim() ?? '';
    if (valor === '') continue;
    segredos.add(valor);
    const senha = senhaDaUrl(valor);
    if (senha !== '') segredos.add(senha);
  }
  return [...segredos];
}
