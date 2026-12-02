import type { ProductVariant } from '@aurora/contracts/catalog';

/** Calcula stock_available, in_stock y low_stock a partir del stock en mano y reservado. */
export function toProductVariant(input: {
  id: string;
  sku: string;
  color: string | null;
  size: string | null;
  stock_on_hand: number;
  stock_reserved: number;
}): ProductVariant {
  const stock_available = input.stock_on_hand - input.stock_reserved;
  return {
    id: input.id,
    sku: input.sku,
    color: input.color,
    size: input.size,
    stock_on_hand: input.stock_on_hand,
    stock_reserved: input.stock_reserved,
    stock_available,
    in_stock: stock_available > 0,
    low_stock: stock_available > 0 && stock_available <= 3,
  };
}
