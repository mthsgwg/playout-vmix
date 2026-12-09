import { Navigate, Route, Routes } from 'react-router-dom';
import { Casca } from '@/componentes/Casca';

/** O comportamento do React Router 7 já ligado, igual no app e nos testes: sem o aviso a cada execução, e sem surpresa na troca. */
export const FLAGS_DO_ROTEADOR = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

/** Enquanto a tela de verdade não chega: só o título. As tarefas seguintes trocam cada uma por a sua. */
function TelaProvisoria({ titulo }: { titulo: string }) {
  return <h2 className="text-xl font-semibold">{titulo}</h2>;
}

/** As telas dentro da `Casca`. O `main.tsx` as põe num `BrowserRouter`; os testes, num `MemoryRouter`. */
export function RotasDoApp() {
  return (
    <Routes>
      <Route element={<Casca />}>
        <Route path="/" element={<Navigate to="/no-ar" replace />} />
        <Route path="/no-ar" element={<TelaProvisoria titulo="No ar" />} />
        <Route path="/modelo" element={<TelaProvisoria titulo="Grade modelo" />} />
        <Route path="/fim-de-semana" element={<TelaProvisoria titulo="Fim de semana" />} />
        <Route path="/registro" element={<TelaProvisoria titulo="Registro" />} />
        <Route path="/contingencia" element={<TelaProvisoria titulo="Contingência" />} />
        <Route path="/configuracoes" element={<TelaProvisoria titulo="Configurações" />} />
        <Route path="*" element={<Navigate to="/no-ar" replace />} />
      </Route>
    </Routes>
  );
}
