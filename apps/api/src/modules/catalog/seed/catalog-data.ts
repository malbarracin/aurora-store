/** Definición determinística de categorías y productos de la semilla del catálogo. */

export type SeedCategoryDef = {
  name: string;
  slug: string;
  description: string;
};

export type SeedVariantDef = {
  sku: string;
  color: string | null;
  size: string | null;
  stock_on_hand: number;
};

export type SeedProductDef = {
  name: string;
  slug: string;
  description: string;
  price_list: number;
  featured: boolean;
  seo_title: string;
  seo_description: string;
  variants: SeedVariantDef[];
};

export const SEED_CATEGORIES: SeedCategoryDef[] = [
  { name: 'Mujer', slug: 'mujer', description: 'Indumentaria y calzado para mujer' },
  { name: 'Hombre', slug: 'hombre', description: 'Indumentaria y calzado para hombre' },
  { name: 'Niños', slug: 'ninos', description: 'Indumentaria y calzado para niños' },
  { name: 'Accesorios', slug: 'accesorios', description: 'Bolsos, cintos, gorras y más' },
];

type CategorySlug = (typeof SEED_CATEGORIES)[number]['slug'];

function variantsFor(
  skuPrefix: string,
  colors: string[],
  sizes: Array<string | null>,
  stockBase: number,
): SeedVariantDef[] {
  const out: SeedVariantDef[] = [];
  for (const color of colors) {
    for (const size of sizes) {
      const sizePart = size ?? 'OS';
      out.push({
        sku: `${skuPrefix}-${color.slice(0, 3).toUpperCase()}-${sizePart}`,
        color,
        size,
        stock_on_hand: stockBase + out.length,
      });
    }
  }
  return out.slice(0, Math.max(2, Math.min(out.length, 4)));
}

function product(
  name: string,
  slug: string,
  price_list: number,
  skuPrefix: string,
  colors: string[],
  sizes: Array<string | null>,
  featured = false,
  stockBase = 3,
): SeedProductDef {
  return {
    name,
    slug,
    description: `${name}. Calidad Aurora Store, envío a todo el país.`,
    price_list,
    featured,
    seo_title: name.slice(0, 70),
    seo_description: `Comprá ${name} en Aurora Store. Envíos a todo el país.`.slice(0, 160),
    variants: variantsFor(skuPrefix, colors, sizes, stockBase),
  };
}

/** 15 productos Mujer — incluye «Zapatilla Running Negra» para CA-2.1 / búsqueda tipográfica. */
const MUJER: SeedProductDef[] = [
  product('Zapatilla Running Negra', 'zapatilla-running-negra', 1_299_900, 'ZRN', ['negro', 'blanco'], ['38', '39'], true, 5),
  product('Zapatilla Urbana Negra', 'zapatilla-urbana-negra', 1_099_900, 'ZUN', ['negro'], ['37', '38', '39'], true, 4),
  product('Remera Algodón Mujer', 'remera-algodon-mujer', 459_900, 'RAM', ['blanco', 'negro'], ['S', 'M'], false, 8),
  product('Jean Slim Mujer', 'jean-slim-mujer', 899_900, 'JSM', ['azul', 'negro'], ['36', '38'], false, 6),
  product('Campera Softshell Mujer', 'campera-softshell-mujer', 2_199_900, 'CSM', ['verde', 'negro'], ['S', 'M'], true, 3),
  product('Vestido Lino Verano', 'vestido-lino-verano', 1_499_900, 'VLV', ['beige', 'rojo'], ['S', 'M'], false, 4),
  product('Pollera Plisada', 'pollera-plisada', 679_900, 'PPL', ['negro', 'beige'], ['S', 'M'], false, 5),
  product('Blazer Oficina', 'blazer-oficina', 1_899_900, 'BLO', ['negro', 'gris'], ['S', 'M'], false, 3),
  product('Top Deportivo', 'top-deportivo', 399_900, 'TDE', ['rosa', 'negro'], ['S', 'M'], false, 10),
  product('Calza Training', 'calza-training', 549_900, 'CTR', ['negro', 'gris'], ['S', 'M'], false, 7),
  product('Sweater Cuello Alto', 'sweater-cuello-alto', 989_900, 'SCA', ['bordo', 'gris'], ['S', 'M'], false, 4),
  product('Short Denim Mujer', 'short-denim-mujer', 599_900, 'SDM', ['azul'], ['36', '38'], false, 6),
  product('Camisa Lino Mujer', 'camisa-lino-mujer', 749_900, 'CLM', ['blanco', 'celeste'], ['S', 'M'], false, 5),
  product('Buzo Oversize Mujer', 'buzo-oversize-mujer', 879_900, 'BOM', ['gris', 'negro'], ['M', 'L'], true, 5),
  product('Sandalia Cuero', 'sandalia-cuero', 1_199_900, 'SCU', ['marron', 'negro'], ['37', '38'], false, 4),
];

const HOMBRE: SeedProductDef[] = [
  product('Zapatilla Running Hombre', 'zapatilla-running-hombre', 1_349_900, 'ZRH', ['negro', 'azul'], ['41', '42'], true, 5),
  product('Remera Básica Hombre', 'remera-basica-hombre', 399_900, 'RBH', ['blanco', 'negro'], ['M', 'L'], false, 12),
  product('Jean Recto Hombre', 'jean-recto-hombre', 949_900, 'JRH', ['azul', 'negro'], ['40', '42'], false, 6),
  product('Campera Parka Hombre', 'campera-parka-hombre', 2_499_900, 'CPH', ['verde', 'negro'], ['M', 'L'], true, 3),
  product('Camisa Oxford', 'camisa-oxford', 799_900, 'COX', ['celeste', 'blanco'], ['M', 'L'], false, 5),
  product('Chomba Piqué', 'chomba-pique', 549_900, 'CHP', ['navy', 'rojo'], ['M', 'L'], false, 8),
  product('Short Cargo', 'short-cargo', 629_900, 'SHC', ['beige', 'verde'], ['M', 'L'], false, 6),
  product('Buzo Canguro', 'buzo-canguro', 899_900, 'BCG', ['gris', 'negro'], ['M', 'L'], true, 5),
  product('Pantalón Chino', 'pantalon-chino', 849_900, 'PCH', ['beige', 'azul'], ['40', '42'], false, 5),
  product('Saco Formal', 'saco-formal', 2_799_900, 'SFO', ['gris', 'navy'], ['M', 'L'], false, 2),
  product('Boxer Pack', 'boxer-pack', 299_900, 'BXP', ['negro', 'gris'], ['M', 'L'], false, 15),
  product('Medias Running', 'medias-running', 149_900, 'MDR', ['negro', 'blanco'], ['M', 'L'], false, 20),
  product('Zapatilla Casual Hombre', 'zapatilla-casual-hombre', 1_099_900, 'ZCH', ['blanco', 'gris'], ['41', '42'], false, 4),
  product('Campera Softshell Hombre', 'campera-softshell-hombre', 2_099_900, 'CSH', ['negro', 'azul'], ['M', 'L'], false, 3),
  product('Remera Dry-Fit', 'remera-dry-fit', 459_900, 'RDF', ['azul', 'negro'], ['M', 'L'], false, 9),
];

const NINOS: SeedProductDef[] = [
  product('Zapatilla Kids Negra', 'zapatilla-kids-negra', 799_900, 'ZKN', ['negro', 'rosa'], ['28', '30'], true, 6),
  product('Remera Kids Estampa', 'remera-kids-estampa', 299_900, 'RKE', ['rojo', 'azul'], ['6', '8'], false, 10),
  product('Jean Kids', 'jean-kids', 549_900, 'JKD', ['azul'], ['6', '8'], false, 7),
  product('Buzo Kids', 'buzo-kids', 499_900, 'BKD', ['gris', 'rojo'], ['6', '8'], true, 5),
  product('Campera Kids', 'campera-kids', 999_900, 'CKD', ['azul', 'rosa'], ['6', '8'], false, 4),
  product('Short Kids', 'short-kids', 349_900, 'SKD', ['verde', 'azul'], ['6', '8'], false, 8),
  product('Vestido Kids', 'vestido-kids', 599_900, 'VKD', ['rosa', 'blanco'], ['6', '8'], false, 5),
  product('Pijama Kids', 'pijama-kids', 449_900, 'PKD', ['celeste', 'rosa'], ['6', '8'], false, 6),
  product('Zapatilla Kids Rosa', 'zapatilla-kids-rosa', 749_900, 'ZKR', ['rosa', 'blanco'], ['28', '30'], false, 5),
  product('Remera Manga Larga Kids', 'remera-manga-larga-kids', 329_900, 'RML', ['blanco', 'gris'], ['6', '8'], false, 9),
  product('Calza Kids', 'calza-kids', 279_900, 'CLK', ['negro', 'gris'], ['6', '8'], false, 8),
  product('Camisa Kids', 'camisa-kids', 399_900, 'CMK', ['blanco', 'celeste'], ['6', '8'], false, 5),
  product('Enterito Bebé', 'enterito-bebe', 459_900, 'EBB', ['celeste', 'rosa'], ['1', '2'], false, 6),
  product('Abrigo Kids', 'abrigo-kids', 1_199_900, 'ABK', ['rojo', 'navy'], ['6', '8'], true, 3),
  product('Ojotas Kids', 'ojotas-kids', 249_900, 'OJK', ['azul', 'rosa'], ['28', '30'], false, 12),
];

/** Accesorios: talla puede ser null (talle único). */
const ACCESORIOS: SeedProductDef[] = [
  product('Gorra Classic', 'gorra-classic', 349_900, 'GCL', ['negro', 'blanco'], [null], true, 10),
  product('Cinto Cuero', 'cinto-cuero', 499_900, 'CCU', ['marron', 'negro'], [null, '90'], false, 8),
  product('Mochila Urbana', 'mochila-urbana', 1_299_900, 'MUR', ['negro', 'gris'], [null], true, 5),
  product('Riñonera Sport', 'rinonera-sport', 399_900, 'RSP', ['negro', 'verde'], [null], false, 7),
  product('Bufanda Lana', 'bufanda-lana', 449_900, 'BFL', ['gris', 'bordo'], [null], false, 6),
  product('Guantes Touch', 'guantes-touch', 299_900, 'GTH', ['negro', 'gris'], ['M', 'L'], false, 9),
  product('Cartera Sobre', 'cartera-sobre', 1_599_900, 'CSO', ['negro', 'beige'], [null], true, 4),
  product('Bolso Tote', 'bolso-tote', 899_900, 'BTO', ['crudo', 'negro'], [null], false, 5),
  product('Gorro Beanie', 'gorro-beanie', 249_900, 'GBN', ['negro', 'gris'], [null], false, 12),
  product('Cinturón Trenzado', 'cinturon-trenzado', 379_900, 'CTR', ['beige', 'azul'], [null], false, 7),
  product('Porta Celular', 'porta-celular', 199_900, 'PCL', ['negro', 'rosa'], [null], false, 15),
  product('Paraguas Compacto', 'paraguas-compacto', 549_900, 'PCO', ['negro', 'azul'], [null], false, 6),
  product('Lentes Sol', 'lentes-sol', 799_900, 'LSO', ['negro', 'carey'], [null], false, 8),
  product('Reloj Deportivo', 'reloj-deportivo', 2_199_900, 'RDE', ['negro', 'blanco'], [null], true, 3),
  product('Neceser Viaje', 'neceser-viaje', 459_900, 'NVI', ['gris', 'navy'], [null], false, 5),
];

export const SEED_PRODUCTS_BY_CATEGORY: Record<CategorySlug, SeedProductDef[]> = {
  mujer: MUJER,
  hombre: HOMBRE,
  ninos: NINOS,
  accesorios: ACCESORIOS,
};

export const SEED_PRODUCT_COUNT = 60;

export const SEED_PER_CATEGORY = 15;

/** Valida en compile-time / load-time que hay exactamente 60 productos (15×4). */
export function assertSeedCatalogShape(): void {
  const total = Object.values(SEED_PRODUCTS_BY_CATEGORY).reduce((n, list) => n + list.length, 0);
  if (total !== SEED_PRODUCT_COUNT) {
    throw new Error(`Seed catalog must have ${SEED_PRODUCT_COUNT} products, got ${total}`);
  }
  for (const cat of SEED_CATEGORIES) {
    const list = SEED_PRODUCTS_BY_CATEGORY[cat.slug] ?? [];
    if (list.length !== SEED_PER_CATEGORY) {
      throw new Error(`Category ${cat.slug} must have ${SEED_PER_CATEGORY} products, got ${list.length}`);
    }
    for (const p of list) {
      if (p.variants.length < 2) {
        throw new Error(`Product ${p.slug} must have at least 2 variants`);
      }
      if (p.variants.some((v) => v.stock_on_hand <= 0)) {
        throw new Error(`Product ${p.slug} has variant with stock_on_hand <= 0`);
      }
    }
  }
  const slugs = new Set<string>();
  const skus = new Set<string>();
  for (const list of Object.values(SEED_PRODUCTS_BY_CATEGORY)) {
    for (const p of list) {
      if (slugs.has(p.slug)) throw new Error(`Duplicate product slug: ${p.slug}`);
      slugs.add(p.slug);
      for (const v of p.variants) {
        if (skus.has(v.sku)) throw new Error(`Duplicate SKU: ${v.sku}`);
        skus.add(v.sku);
      }
    }
  }
}

assertSeedCatalogShape();
