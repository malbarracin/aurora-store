import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, MinLength, NotEquals } from 'class-validator';

export class StockAdjustmentDto {
  @ApiProperty({ example: 5, description: 'Variación de stock (≠ 0)' })
  @Type(() => Number)
  @IsInt()
  @NotEquals(0, { message: 'delta no puede ser 0' })
  delta!: number;

  @ApiProperty({ example: 'inventario físico', minLength: 1, maxLength: 200 })
  @IsString()
  @IsNotEmpty({ message: 'El motivo es obligatorio' })
  @MinLength(1, { message: 'El motivo es obligatorio' })
  @MaxLength(200)
  reason!: string;
}
