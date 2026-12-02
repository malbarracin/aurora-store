import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AutocompleteQueryDto, SearchQueryDto } from '../dto/search-query.dto';
import { SearchController } from './search.controller';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

describe('SearchController validation', () => {
  it('CA-2.4 rejects empty q with 400', async () => {
    await expect(
      pipe.transform({ q: '' }, { type: 'query', metatype: SearchQueryDto }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CA-2.4 rejects missing q with 400', async () => {
    await expect(
      pipe.transform({}, { type: 'query', metatype: SearchQueryDto }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CA-2.4 rejects whitespace-only q with 400', async () => {
    await expect(
      pipe.transform({ q: '   ' }, { type: 'query', metatype: SearchQueryDto }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CA-2.3 rejects autocomplete q shorter than 2 chars', async () => {
    await expect(
      pipe.transform({ q: 'z' }, { type: 'query', metatype: AutocompleteQueryDto }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('delegates search and autocomplete to SearchService', async () => {
    const searchService = {
      search: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        facets: { category: [], color: [], size: [], price_ranges: [] },
      }),
      autocomplete: vi.fn().mockResolvedValue({ suggestions: ['Zapatilla'] }),
    };
    const controller = new SearchController(searchService as never);
    await controller.search({ q: 'zapatilla', page: 1, limit: 20 });
    await controller.autocomplete({ q: 'zap' });
    expect(searchService.search).toHaveBeenCalled();
    expect(searchService.autocomplete).toHaveBeenCalled();
  });
});
