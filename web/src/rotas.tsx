import { Navigate, Route, Routes } from 'react-router';
import { Casca } from '@/componentes/Casca';
import { TelaModelo } from '@/telas/modelo/TelaModelo';
import { TelaNoAr } from '@/telas/no-ar/TelaNoAr';
import { TelaSemana } from '@/telas/semana/TelaSemana';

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
        <Route path="/no-ar" element={<TelaNoAr />} />
        <Route path="/modelo" element={<TelaModelo />} />
        <Route path="/fim-de-semana" element={<TelaSemana />} />
        <Route path="/registro" element={<TelaProvisoria titulo="Registro" />} />
        <Route path="/contingencia" element={<TelaProvisoria titulo="Contingência" />} />
        <Route path="/configuracoes" element={<TelaProvisoria titulo="Configurações" />} />
        <Route path="*" element={<Navigate to="/no-ar" replace />} />
      </Route>
    </Routes>
  );
}
