import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { InputFixo } from '@/api/tipos';
import { chaves } from '@/api/consultas';
import { RotasDoApp } from '@/rotas';
import { falhaDaApi, falhaDeRede, instalarApiFalsa, type RotaFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';
import { TelaContingencia } from './TelaContingencia';

/**
 * `GET /api/vmix/fixos` como o `VmixController.fixos` o responde (`api/src/servico/vmix.controller.ts`, `app.spec.ts`): os
 * três papéis na ordem de `PAPEIS_FIXOS` (redeMinas, contingencia, telaSeguranca), com a `ref` como a configuração a
 * escreve (número, key ou título) e o número e o título que o vMix tem.
 */
const FIXOS: InputFixo[] = [
  { papel: 'redeMinas', ref: '2', numero: 2, titulo: 'Rede Minas', problema: null },
  { papel: 'contingencia', ref: 'Contingência', numero: 1, titulo: 'Contingência', problema: null },
  { papel: 'telaSeguranca', ref: 'TELA', numero: 3, titulo: 'TELA', problema: null },
];

const NAO_ACHEI = 'não achei o input "CONTINGENCIA" no vMix';
const PO = 'PO·G:jornal·0123abcd';
const COMECA_COM_PO = `o input 3 "${PO}" tem título começando por "PO·", que é só dos inputs que o playout cria e apaga; renomeie-o no vMix`;
const VMIX_FORA = 'vMix não respondeu (vMix estado: ECONNREFUSED (connect ECONNREFUSED 127.0.0.1:8088))';

function abrir(rotas: Record<string, RotaFalsa> = {}) {
  const falsa = instalarApiFalsa({ 'GET /vmix/fixos': () => FIXOS, ...rotas });
  renderizar(<TelaContingencia />, { rota: '/contingencia' });
  return falsa;
}

const tabela = () => screen.findByRole('table', { name: 'Inputs fixos no vMix' });
/** A linha do papel (a coluna "Papel"). */
const linhaDe = (t: HTMLElement, papel: string): HTMLElement => within(t).getByText(papel).closest('tr')!;
const celulas = (linha: HTMLElement) => within(linha).getAllByRole('cell');

describe('Tela Contingência', () => {
  it('explica o que a contingência é, quando entra e o que vem depois dela', async () => {
    abrir();
    expect(screen.getByRole('heading', { level: 2, name: 'Contingência' })).toBeInTheDocument();
    expect(screen.getByText('Como a contingência funciona')).toBeInTheDocument();
    expect(screen.getByText(/A contingência é um/)).toHaveTextContent(
      'A contingência é um input fixo do preset do vMix: uma lista de peças curtas (vinhetas, chamadas, institucionais) tocando em loop. Ela é montada e mantida no próprio vMix, não aqui.',
    );
    expect(screen.getByText(/Ela entra quando sobra tempo antes de um horário fixo/)).toHaveTextContent(
      'Ela entra quando sobra tempo antes de um horário fixo, quando uma live não chega ou cai, e quando um vídeo falha. Na hora do fixo, o corte é seco, mesmo no meio de uma peça.',
    );
    expect(screen.getByText(/Se a contingência falhar, entra a/)).toHaveTextContent(
      'Se a contingência falhar, entra a tela de segurança (outro input fixo: imagem com logo). Nunca fica preto.',
    );
    // O caminho do ar: item da grade → contingência → tela de segurança.
    const caminho = screen.getByRole('list', { name: 'Do item da grade à tela de segurança' });
    expect(within(caminho).getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'Item da grade',
      'Contingência',
      'Tela de segurança',
    ]);
    await tabela();
  });

  it('o número de cada input fixo, na ordem do protótipo: contingência, tela de segurança, Rede Minas', async () => {
    abrir();
    const t = await tabela();
    expect(within(t).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Papel', 'Configurado', 'No vMix']);
    const linhas = within(t).getAllByRole('row').slice(1);
    expect(linhas.map((l) => celulas(l).map((c) => c.textContent))).toEqual([
      ['Contingência', 'Contingência', 'nº 1 · Contingência'],
      ['Tela de segurança', 'TELA', 'nº 3 · TELA'],
      // O fixo escrito como número na configuração: o título é o que o vMix tem hoje para ele.
      ['Rede Minas', '2', 'nº 2 · Rede Minas'],
    ]);
    expect(within(t).queryByText(/não achei/)).toBeNull();
    expect(screen.getByText('Para trocar as peças, edite a lista do input "Contingência" no vMix e salve o preset.')).toBeInTheDocument();
  });

  it('o input que falta (ou não serve): o problema que a API deu, em vermelho, no lugar do número', async () => {
    abrir({
      'GET /vmix/fixos': () => [
        FIXOS[0],
        { papel: 'contingencia', ref: 'CONTINGENCIA', numero: null, titulo: null, problema: NAO_ACHEI },
        { papel: 'telaSeguranca', ref: '3', numero: 3, titulo: PO, problema: COMECA_COM_PO },
      ] satisfies InputFixo[],
    });
    const t = await tabela();
    const contingencia = linhaDe(t, 'Contingência');
    expect(celulas(contingencia).map((c) => c.textContent)).toEqual(['Contingência', 'CONTINGENCIA', NAO_ACHEI]);
    expect(within(contingencia).getByText(NAO_ACHEI)).toHaveClass('text-red-700');
    expect(within(contingencia).queryByText(/^nº/)).toBeNull();
    // Achou o input, mas ele não serve: o problema manda, mesmo com o número.
    const tela = linhaDe(t, 'Tela de segurança');
    expect(within(tela).getByText(COMECA_COM_PO)).toHaveClass('text-red-700');
    expect(within(tela).queryByText(/^nº/)).toBeNull();
    // Quem está certo continua sem vermelho.
    expect(within(linhaDe(t, 'Rede Minas')).getByText('nº 2 · Rede Minas')).not.toHaveClass('text-red-700');
  });

  it('vMix fora (422): "vMix não respondeu" no lugar da tabela, e o texto da tela continua', async () => {
    abrir({
      'GET /vmix/fixos': () => {
        throw falhaDaApi(422, [VMIX_FORA]);
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(VMIX_FORA);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Como a contingência funciona')).toBeInTheDocument();
    expect(screen.getByText('Inputs fixos no vMix agora')).toBeInTheDocument();
  });

  it('o vMix sai do ar depois de a tela ter lido: a próxima leitura troca os números pelo erro', async () => {
    let fora = false;
    instalarApiFalsa({
      'GET /vmix/fixos': () => {
        if (fora) throw falhaDaApi(422, [VMIX_FORA]);
        return FIXOS;
      },
    });
    const { queryClient } = renderizar(<TelaContingencia />);
    await tabela();
    fora = true;
    await queryClient.refetchQueries({ queryKey: chaves.inputsFixos });
    expect(await screen.findByRole('alert')).toHaveTextContent(VMIX_FORA);
    expect(screen.queryByRole('table')).toBeNull();
    // O vMix voltou: os números voltam com ele.
    fora = false;
    await queryClient.refetchQueries({ queryKey: chaves.inputsFixos });
    expect(await tabela()).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('serviço do playout fora: o que a tela não alcançou, não o vMix', async () => {
    abrir({
      'GET /vmix/fixos': () => {
        throw falhaDeRede();
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('o serviço do playout não respondeu');
    expect(screen.queryByText(/vMix não respondeu/)).toBeNull();
  });

  it('enquanto lê: "Lendo os inputs do vMix…"', async () => {
    abrir();
    expect(screen.getByText('Lendo os inputs do vMix…')).toBeInTheDocument();
    await tabela();
    expect(screen.queryByText('Lendo os inputs do vMix…')).toBeNull();
  });

  it('a rota /contingencia abre esta tela, com a aba Contingência marcada', async () => {
    instalarApiFalsa({ 'GET /vmix/fixos': () => FIXOS });
    renderizar(<RotasDoApp />, { rota: '/contingencia' });
    expect(await tabela()).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Contingência' })).toHaveAttribute('aria-current', 'page');
  });
});
