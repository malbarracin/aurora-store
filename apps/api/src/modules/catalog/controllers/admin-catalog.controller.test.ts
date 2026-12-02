import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('AdminCatalogController OpenAPI + upload limits', () => {
  it('aligns @ApiCookieAuth with OpenAPI security scheme access_token', () => {
    const openapi = JSON.parse(
      readFileSync(resolve(__dirname, '../../../../openapi.json'), 'utf8'),
    ) as {
      components: { securitySchemes: Record<string, { type: string; in: string; name: string }> };
      paths: Record<string, Record<string, { security?: Array<Record<string, unknown>> }>>;
    };

    expect(openapi.components.securitySchemes.access_token).toEqual({
      type: 'apiKey',
      in: 'cookie',
      name: 'access_token',
    });
    expect(openapi.components.securitySchemes.cookie).toBeUndefined();

    const adminCreate = openapi.paths['/admin/products']?.post;
    expect(adminCreate?.security).toEqual([{ access_token: [] }]);
  });

  it('configures FileInterceptor with a 5 MB size limit', () => {
    const source = readFileSync(resolve(__dirname, './admin-catalog.controller.ts'), 'utf8');
    expect(source).toMatch(
      /FileInterceptor\(\s*['"]file['"]\s*,\s*\{\s*limits:\s*\{\s*fileSize:\s*5\s*\*\s*1024\s*\*\s*1024\s*\}\s*\}\s*\)/,
    );
  });
});
