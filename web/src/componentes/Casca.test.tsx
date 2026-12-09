import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { RotasDoApp } from '@/rotas';
import { instalarApiFalsa } from '@/testes/api-falsa';
import { renderizar } from '@/testes/renderizar';

const ABAS = ['No ar', 'Grade modelo', 'Fim de semana', 'Registro', 'Contingência', 'Configurações'];

describe('Casca e rotas', () => {
  // As telas de verdade já perguntam à API (No ar, a cada 500 ms): sem rotas, a falsa responde 404, sem rede.
  beforeEach(() => {
    instalarApiFalsa({});
  });

  it('as seis abas, na ordem, e "/" abre No ar', async () => {
    renderizar(<RotasDoApp />, { rota: '/' });
    expect(screen.getAllByRole('link').map((l) => l.textContent)).toEqual(ABAS);
    expect(await screen.findByRole('link', { name: 'No ar', current: 'page' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'NTV Playout' })).toBeInTheDocument();
  });

  it('cada rota abre a sua aba', () => {
    const rotas: Array<[string, string]> = [
      ['/no-ar', 'No ar'],
      ['/modelo', 'Grade modelo'],
      ['/fim-de-semana', 'Fim de semana'],
      ['/registro', 'Registro'],
      ['/contingencia', 'Contingência'],
      ['/configuracoes', 'Configurações'],
    ];
    for (const [rota, aba] of rotas) {
      const { unmount } = renderizar(<RotasDoApp />, { rota });
      expect(screen.getByRole('link', { name: aba })).toHaveAttribute('aria-current', 'page');
      expect(screen.getAllByRole('link', { current: 'page' })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 2, name: aba })).toBeInTheDocument();
      unmount();
    }
  });

  it('rota desconhecida cai em No ar', async () => {
    renderizar(<RotasDoApp />, { rota: '/nao-existe' });
    expect(await screen.findByRole('link', { name: 'No ar', current: 'page' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'No ar' })).toBeInTheDocument();
  });

  it('clicar numa aba troca a tela', async () => {
    renderizar(<RotasDoApp />, { rota: '/no-ar' });
    await userEvent.click(screen.getByRole('link', { name: 'Registro' }));
    expect(screen.getByRole('link', { name: 'Registro' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'No ar' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('heading', { level: 2, name: 'Registro' })).toBeInTheDocument();
  });
});
