import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AutocompleteQueryDto, SearchQueryDto } from '../dto/search-query.dto';
import { SearchService } from '../services/search.service';

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(@Inject(SearchService) private readonly searchService: SearchService) {}

  @Get()
  @ApiOperation({ summary: 'Búsqueda de productos con filtros y facetas (Meilisearch)' })
  @ApiOkResponse({ description: 'Resultados paginados con facetas' })
  @ApiBadRequestResponse({ description: 'Parámetro q vacío o inválido' })
  search(@Query() query: SearchQueryDto) {
    return this.searchService.search(query);
  }

  @Get('autocomplete')
  @ApiOperation({ summary: 'Autocompletado de búsqueda (máx. 5 sugerencias)' })
  @ApiOkResponse({ description: 'Lista de sugerencias' })
  @ApiBadRequestResponse({ description: 'Parámetro q con menos de 2 caracteres' })
  autocomplete(@Query() query: AutocompleteQueryDto) {
    return this.searchService.autocomplete(query);
  }
}
