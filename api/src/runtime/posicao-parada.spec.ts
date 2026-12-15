import { PosicaoParada } from './posicao-parada';

const DE = 1_000_000;

/** Uma leitura da lista: a posição `posicaoMs` de um vídeo de `duracaoMs`, lida em `lido`. */
function olhar(p: PosicaoParada, lido: number, posicaoMs: number, duracaoMs = 30_000): boolean {
  return p.parada(lido - posicaoMs, lido - posicaoMs + duracaoMs, lido);
}

/** Uma leitura a cada 250 ms de `de` a `ate` (sem `ate`), com a posição de cada uma; devolve os `lido` dados como parada. */
function leituras(p: PosicaoParada, de: number, ate: number, posicao: (lido: number) => number, duracaoMs = 30_000): number[] {
  const paradas: number[] = [];
  for (let lido = de; lido < ate; lido += 250) if (olhar(p, lido, posicao(lido), duracaoMs)) paradas.push(lido);
  return paradas;
}

describe('PosicaoParada', () => {
  it('a posição parada: parada a partir de 4 s depois da referência, e segue parada enquanto não anda', () => {
    const p = new PosicaoParada();
    const paradas = leituras(p, DE, DE + 60_000, () => 10_000);
    expect(paradas[0]).toBe(DE + 4_000);
    expect(paradas).toHaveLength((60_000 - 4_000) / 250);
  });

  it('a posição que anda devagar (menos da metade do tempo) também é parada', () => {
    const p = new PosicaoParada();
    const paradas = leituras(p, DE, DE + 20_000, (lido) => 5_000 + (lido - DE) / 4, 60_000);
    expect(paradas[0]).toBe(DE + 4_000);
    expect(paradas.at(-1)).toBe(DE + 20_000 - 250);
  });

  it('o vídeo tocando, com a leitura oscilando até ±1 s, nunca é parada', () => {
    // O pior caso sem a posição voltar: o erro vai de +1 s a −1 s em 8 leituras (a posição fica igual por 2 s), fica em
    // −1 s até a 16ª e pula de volta a +1 s. A primeira conta (4 s, da leitura com +1 s à com −1 s) vê a posição andar
    // 2 s: a metade exata, que ainda não é parada.
    const p = new PosicaoParada();
    let i = 0;
    const erro = () => Math.max(-1_000, 1_000 - 250 * (i++ % 17));
    expect(leituras(p, DE, DE + 55_000, (lido) => lido - DE + 1_000 + erro(), 60_000)).toEqual([]);

    // Um erro qualquer entre −1 s e +1 s (a posição às vezes volta um pouco).
    const q = new PosicaoParada();
    let semente = 7;
    const aleatorio = () => ((semente = (semente * 48_271) % 2_147_483_647) / 2_147_483_647) * 2_000 - 1_000;
    expect(leituras(q, DE, DE + 55_000, (lido) => lido - DE + 1_000 + aleatorio(), 60_000)).toEqual([]);
  });

  it('o mesmo arquivo duas vezes seguidas (a posição volta perto de 0) não é parada', () => {
    const p = new PosicaoParada();
    expect(leituras(p, DE, DE + 90_000, (lido) => (lido - DE) % 30_000)).toEqual([]);
  });

  it('uma leitura que chega depois de quase um vídeo inteiro não conclui nada: ele pode ter recomeçado', () => {
    // Um vídeo de 5 s que se repete, e uma leitura a cada 5,25 s (o detector de sinal espera um snapshot): a posição
    // anda só 250 ms de uma leitura para a outra, sem nunca voltar.
    const p = new PosicaoParada();
    for (let lido = DE; lido < DE + 60_000; lido += 5_250) expect(olhar(p, lido, (lido - DE) % 5_000, 5_000)).toBe(false);

    // Com as mesmas leituras espaçadas, o vídeo longo parado ainda é visto.
    const q = new PosicaoParada();
    expect(olhar(q, DE, 10_000)).toBe(false);
    expect(olhar(q, DE + 5_250, 10_000)).toBe(true);
  });

  it('volta a andar: deixa de ser parada em até duas contas (8 s), e segue assim', () => {
    const p = new PosicaoParada();
    expect(leituras(p, DE, DE + 10_000, () => 10_000)).not.toEqual([]);
    const volta = DE + 10_000;
    const paradas = leituras(p, volta, volta + 20_000, (lido) => 10_000 + (lido - volta));
    expect(paradas.every((lido) => lido < volta + 8_000)).toBe(true);
  });

  it('outro vídeo (outra duração) ou a posição que volta: recomeça, sem estar parada', () => {
    const p = new PosicaoParada();
    leituras(p, DE, DE + 10_000, () => 10_000);
    expect(olhar(p, DE + 10_000, 10_000)).toBe(true);
    expect(olhar(p, DE + 10_250, 10_250, 45_000)).toBe(false);

    const q = new PosicaoParada();
    leituras(q, DE, DE + 10_000, () => 10_000);
    expect(olhar(q, DE + 10_000, 200)).toBe(false);
  });

  it('esquecer recomeça a conta', () => {
    const p = new PosicaoParada();
    leituras(p, DE, DE + 10_000, () => 10_000);
    p.esquecer();
    expect(leituras(p, DE + 10_000, DE + 14_000, () => 10_000)).toEqual([]);
    expect(olhar(p, DE + 14_000, 10_000)).toBe(true);
  });
});
