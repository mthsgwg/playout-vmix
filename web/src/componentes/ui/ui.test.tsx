import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Cartao } from './cartao';
import { Confirmar } from './confirmar';
import { Selo } from './selo';

describe('Selo', () => {
  it('mostra o texto, o title e a cor', () => {
    render(<Selo cor="vermelho" title="sem sinal">AO VIVO</Selo>);
    const selo = screen.getByText('AO VIVO');
    expect(selo).toHaveAttribute('title', 'sem sinal');
    expect(selo.className).toContain('bg-red-100');
  });

  it('sem cor é cinza', () => {
    render(<Selo>x</Selo>);
    expect(screen.getByText('x').className).toContain('bg-muted');
  });
});

describe('Cartao', () => {
  it('título, ações e conteúdo', () => {
    render(
      <Cartao titulo="Grade de hoje" acoes={<button>Atualizar</button>} className="minha-classe">
        <p>conteúdo</p>
      </Cartao>,
    );
    expect(screen.getByText('Grade de hoje')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar' })).toBeInTheDocument();
    expect(screen.getByText('conteúdo')).toBeInTheDocument();
    expect(document.querySelector('.minha-classe')).not.toBeNull();
  });

  it('sem título não tem cabeçalho', () => {
    render(<Cartao>só o conteúdo</Cartao>);
    expect(screen.getByText('só o conteúdo')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('Confirmar', () => {
  it('mostra título e texto; Confirmar chama onSim e Cancelar chama onNao', async () => {
    const onSim = vi.fn();
    const onNao = vi.fn();
    render(<Confirmar titulo="Armar a grade?" texto={'Escolhe os arquivos.\nNão dá para desfazer.'} onSim={onSim} onNao={onNao} />);
    expect(screen.getByRole('dialog', { name: 'Armar a grade?' })).toBeInTheDocument();
    expect(screen.getByText(/Escolhe os arquivos/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(onSim).toHaveBeenCalledTimes(1);
    expect(onNao).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onNao).toHaveBeenCalledTimes(1);
  });

  it('o rótulo do botão é o que a tela pedir; Esc cancela', async () => {
    const onSim = vi.fn();
    const onNao = vi.fn();
    render(<Confirmar titulo="Assumir o manual?" texto="O motor para de comandar o ar." botao="Assumir manual" perigo onSim={onSim} onNao={onNao} />);
    const botao = screen.getByRole('button', { name: 'Assumir manual' });
    expect(botao.className).toContain('bg-destructive');
    await userEvent.keyboard('{Escape}');
    expect(onNao).toHaveBeenCalledTimes(1);
    expect(onSim).not.toHaveBeenCalled();
  });
});
