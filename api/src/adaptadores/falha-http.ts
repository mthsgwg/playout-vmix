import { isAxiosError } from 'axios';

/**
 * Diz em uma frase curta por que uma chamada HTTP falhou, sem a URL e sem a mensagem do axios: a URL pode carregar
 * segredo (o token do bot do Telegram vai no caminho, a chave de um monitor externo também) e o axios a repete em
 * `message` e em `config.url`. Só sai o status, o código de rede ou um texto fixo.
 */
export function motivoDaFalha(erro: unknown, timeoutMs: number): string {
  if (isAxiosError(erro)) {
    if (erro.response) return `HTTP ${erro.response.status}`;
    if (erro.code === 'ECONNABORTED' || erro.code === 'ETIMEDOUT' || erro.code === 'ERR_CANCELED') {
      return `sem resposta em ${timeoutMs} ms`;
    }
    if (erro.code && /^[A-Z0-9_]+$/.test(erro.code)) return erro.code;
  }
  return 'falha de rede';
}
