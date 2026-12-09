import { Navigate, Route, Routes } from 'react-router';
import { Casca } from '@/componentes/Casca';
import { TelaConfiguracoes } from '@/telas/configuracoes/TelaConfiguracoes';
import { TelaContingencia } from '@/telas/contingencia/TelaContingencia';
import { TelaModelo } from '@/telas/modelo/TelaModelo';
import { TelaNoAr } from '@/telas/no-ar/TelaNoAr';
import { TelaRegistro } from '@/telas/registro/TelaRegistro';
import { TelaSemana } from '@/telas/semana/TelaSemana';

/** As telas dentro da `Casca`. O `main.tsx` as põe num `BrowserRouter`; os testes, num `MemoryRouter`. */
export function RotasDoApp() {
  return (
    <Routes>
      <Route element={<Casca />}>
        <Route path="/" element={<Navigate to="/no-ar" replace />} />
        <Route path="/no-ar" element={<TelaNoAr />} />
        <Route path="/modelo" element={<TelaModelo />} />
        <Route path="/fim-de-semana" element={<TelaSemana />} />
        <Route path="/registro" element={<TelaRegistro />} />
        <Route path="/contingencia" element={<TelaContingencia />} />
        <Route path="/configuracoes" element={<TelaConfiguracoes />} />
        <Route path="*" element={<Navigate to="/no-ar" replace />} />
      </Route>
    </Routes>
  );
}
