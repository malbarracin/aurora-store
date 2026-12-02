import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AssociateCollectionProductDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId!: string;
}
