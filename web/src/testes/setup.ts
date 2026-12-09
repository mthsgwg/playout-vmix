import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { desinstalarApiFalsa } from './api-falsa';

// O adaptador falso do axios é do teste que o instalou: o seguinte começa de novo.
afterEach(() => {
  desinstalarApiFalsa();
});
