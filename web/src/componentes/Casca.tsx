import { NavLink, Outlet } from 'react-router-dom';
import { Toaster } from 'sonner';
import { cn } from '@/lib/utils';

/** As abas, na ordem do cabeçalho. */
const ABAS = [
  { para: '/no-ar', nome: 'No ar' },
  { para: '/modelo', nome: 'Grade modelo' },
  { para: '/fim-de-semana', nome: 'Fim de semana' },
  { para: '/registro', nome: 'Registro' },
  { para: '/contingencia', nome: 'Contingência' },
  { para: '/configuracoes', nome: 'Configurações' },
];

/** O cabeçalho com as abas e, embaixo, a tela da rota aberta. */
export function Casca() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-6 bg-primary px-6 py-3 text-primary-foreground">
        <h1 className="text-lg font-bold">NTV Playout</h1>
        <nav className="flex gap-2">
          {ABAS.map((aba) => (
            <NavLink
              key={aba.para}
              to={aba.para}
              className={({ isActive }) => cn('rounded px-3 py-1 transition', isActive ? 'bg-white/15' : 'hover:bg-white/10')}
            >
              {aba.nome}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 p-6">
        <Outlet />
      </main>
      <Toaster richColors position="top-right" />
    </div>
  );
}
