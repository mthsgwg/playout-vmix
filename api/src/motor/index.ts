// API pública do motor da grade. Ponto de entrada para os adaptadores e o runtime (Plano 2) e para a
// persistência, API e telas (Planos 3 e 4); os utilitários de `testes/` ficam de fora.
export * from './tipos';
export * from './validar-grade';
export * from './linha-do-tempo';
export * from './conflitos';
export * from './estado-desejado';
export * from './portas';
export * from './executor';
export * from './avisador';
export * from './hora';
export * from './registro';
export * from './edicao';
export * from './motor';
