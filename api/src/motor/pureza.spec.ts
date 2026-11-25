import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const PROIBIDOS = ['@nestjs/', 'typeorm', 'axios', 'fs', 'http', 'child_process'];

// Módulo importado em `import ... from 'x'`, `import 'x'`, `require('x')` ou `import('x')`.
const PADRAO_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

function arquivosDoMotor(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === 'testes' ? [] : arquivosDoMotor(join(dir, e.name));
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [join(dir, e.name)] : [];
  });
}

function proibido(modulo: string): boolean {
  const nome = modulo.replace(/^node:/, '');
  return PROIBIDOS.some((p) => (p.endsWith('/') ? nome.startsWith(p) : nome === p || nome.startsWith(`${p}/`)));
}

function importsProibidos(): string[] {
  const achados: string[] = [];
  for (const arquivo of arquivosDoMotor(__dirname)) {
    const codigo = readFileSync(arquivo, 'utf8');
    for (const m of codigo.matchAll(PADRAO_IMPORT)) {
      if (proibido(m[1])) achados.push(`${arquivo.slice(__dirname.length + 1)}: ${m[1]}`);
    }
  }
  return achados;
}

describe('pureza do motor', () => {
  it('motor não depende de infraestrutura', () => {
    expect(arquivosDoMotor(__dirname).length).toBeGreaterThan(0);
    expect(importsProibidos()).toEqual([]);
  });
});
