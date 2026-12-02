import { existsSync, readFileSync } from 'node:fs';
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
    const openapi = readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8');
    expect(controller).toContain('@ApiExcludeController()');
    expect(controller).toContain('InternalTokenGuard');
    expect(openapi).not.toContain('/internal/stock');
  });

  it('CA-TASK-4 #7 OpenAPI documents GET /health/ready', () => {
    const openapi = JSON.parse(readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8')) as {
      paths: Record<string, unknown>;
    };
    expect(openapi.paths['/health/ready']).toBeDefined();
  });

  it('CA-TASK-4 scaffolding keeps controllers, services, workers, dto and seed folders', () => {
    for (const folder of ['controllers', 'services', 'workers', 'dto', 'seed', 'guards']) {
      expect(existsSync(resolve(__dirname, folder))).toBe(true);
    }
  });

  it('CA-TASK-10 registers BullMQ workers and expire scheduler', () => {
    const catalogModule = readFileSync(resolve(__dirname, 'catalog.module.ts'), 'utf8');
    expect(catalogModule).toContain('IndexingProcessor');
    expect(catalogModule).toContain('EventsProcessor');
    expect(catalogModule).toContain('ExpirationProcessor');
    expect(existsSync(resolve(__dirname, 'workers/indexing.processor.ts'))).toBe(true);
    expect(existsSync(resolve(__dirname, 'workers/events.processor.ts'))).toBe(true);
    expect(existsSync(resolve(__dirname, 'workers/expiration.processor.ts'))).toBe(true);
  });
});
