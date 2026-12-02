import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_JOBS, CATALOG_QUEUE } from './catalog.constants';

describe('CatalogModule scaffolding', () => {
  it('CA-TASK-4 #1 declares CatalogModule and AppModule imports it', () => {
    const catalogModule = readFileSync(resolve(__dirname, 'catalog.module.ts'), 'utf8');
    const appModule = readFileSync(resolve(__dirname, '../../app.module.ts'), 'utf8');
    expect(catalogModule).toContain('export class CatalogModule');
    expect(appModule).toContain("from './modules/catalog/catalog.module'");
    expect(appModule).toContain('CatalogModule');
  });

  it('CA-TASK-4 #2 registers BullMQ queue catalog with the three job names', () => {
    const catalogModule = readFileSync(resolve(__dirname, 'catalog.module.ts'), 'utf8');
    expect(CATALOG_QUEUE).toBe('catalog');
    expect(CATALOG_JOBS).toEqual({
      INDEX: 'catalog.index',
      EVENT: 'catalog.event',
      EXPIRE_RESERVATIONS: 'catalog.expire-reservations',
    });
    expect(catalogModule).toContain('BullModule.registerQueue');
    expect(catalogModule).toContain('CATALOG_QUEUE');
  });

  it('CA-TASK-4 #3 excludes internal stock controller from OpenAPI', () => {
    const controller = readFileSync(resolve(__dirname, 'controllers/internal-stock.controller.ts'), 'utf8');
    expect(controller).toContain('@ApiExcludeController()');
    expect(controller).toContain('InternalTokenGuard');
  });
});
