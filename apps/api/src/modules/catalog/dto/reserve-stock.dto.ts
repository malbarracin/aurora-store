import { IsInt, IsString, IsUUID, Min, MinLength } from 'class-validator';

/** Body de `POST /internal/stock/reserve`. */
export class ReserveStockDto {
  @IsUUID()
  variant_id!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsString()
  @MinLength(1)
  order_id!: string;
}
