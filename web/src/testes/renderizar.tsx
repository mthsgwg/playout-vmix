import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';

/** Desenha `ui` como o app a desenha: com o TanStack Query (sem repetir pedido que falhou) e o roteador na `rota`. */
export function renderizar(ui: ReactElement, { rota = '/' }: { rota?: string } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const resultado = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[rota]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...resultado, queryClient };
}
