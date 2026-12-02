import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function toOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}

export class SearchQueryDto {
  @ApiProperty({ description: 'Texto de búsqueda (obligatorio)', example: 'zapatila negra' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'El parámetro q es obligatorio' })
  q!: string;

  @ApiPropertyOptional({ description: 'Slug de categoría' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Slug de colección' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  collection?: string;

  @ApiPropertyOptional({ description: 'Color' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  color?: string;

  @ApiPropertyOptional({ description: 'Talle' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  size?: string;

  @ApiPropertyOptional({ description: 'Precio mínimo en centavos ARS' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  min_price?: number;

  @ApiPropertyOptional({ description: 'Precio máximo en centavos ARS' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  max_price?: number;

  @ApiPropertyOptional({ description: 'Solo con stock' })
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  in_stock?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class AutocompleteQueryDto {
  @ApiProperty({ description: 'Prefijo de búsqueda (mín. 2 caracteres)', example: 'zap' })
  @Transform(trimString)
  @IsString()
  @MinLength(2, { message: 'El parámetro q debe tener al menos 2 caracteres' })
  q!: string;
}
