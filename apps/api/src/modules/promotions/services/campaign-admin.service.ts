import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AdminCampaign, CampaignDiscountLink } from '@aurora/contracts/promotions';
import type { Campaign as CampaignRow } from '@prisma/client';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateCampaignDto } from '../dto/create-campaign.dto';
import type { UpdateCampaignDto } from '../dto/update-campaign.dto';
import { safeInternalHref, validateSeasonTheme, type CampaignThemeName } from '../utils/banner-validation';
import { actorId, assertWindow, domainError, isCampaignOver, isCampaignRunning, isUniqueViolation } from './admin-support';
import { AuditService } from './audit.service';
import { toDiscount } from './discount.service';
import { PricingInvalidationService } from './pricing-invalidation.service';

const UNPROCESSABLE = 422;

type BannerInput = NonNullable<CreateCampaignDto['banner']>;
type CampaignData = Pick<
  CampaignRow,
  'name' | 'slug' | 'starts_at' | 'ends_at' | 'banner_image_url' | 'banner_text' | 'banner_href' | 'theme' | 'non_combinable'
>;

export function toAdminCampaign(row: CampaignRow): AdminCampaign {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at.toISOString(),
    banner: { image_url: row.banner_image_url, text: row.banner_text, href: row.banner_href },
    theme: row.theme,
    status: row.status,
    non_combinable: row.non_combinable,
  };
}

/** RN-19: el destino del banner solo puede ser una ruta interna. */
function checkedHref(href: string | null): string | null {
  if (href === null) return null;
  const safe = safeInternalHref(href);
  if (safe === null) {
    throw domainError(UNPROCESSABLE, 'INVALID_HREF', 'banner.href tiene que ser una ruta interna del sitio');
  }
  return safe;
}

function checkedTheme(theme: string): CampaignThemeName {
  const valid = validateSeasonTheme(theme);
  if (valid === null) throw domainError(UNPROCESSABLE, 'INVALID_THEME', 'El tema de la campaña no existe');
  return valid;
}

/** En el banner, un campo que no viene se conserva y uno en `null` se borra. */
function mergeBanner(current: Pick<CampaignData, 'banner_image_url' | 'banner_text' | 'banner_href'>, banner?: BannerInput) {
  return {
    banner_image_url: banner?.image_url === undefined ? current.banner_image_url : banner.image_url,
    banner_text: banner?.text === undefined ? current.banner_text : banner.text,
    banner_href: banner?.href === undefined ? current.banner_href : checkedHref(banner.href),
  };
}

const EMPTY_BANNER = { banner_image_url: null, banner_text: null, banner_href: null };

@Injectable()
export class CampaignAdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PricingInvalidationService) private readonly invalidation: PricingInvalidationService,
  ) {}

  async create(input: CreateCampaignDto, user: AuthUser): Promise<AdminCampaign> {
    const performedBy = actorId(user);
    const data: CampaignData = {
      name: input.name,
      slug: input.slug,
      starts_at: new Date(input.starts_at),
      ends_at: new Date(input.ends_at),
      ...mergeBanner(EMPTY_BANNER, input.banner),
      theme: checkedTheme(input.theme ?? 'default'),
      non_combinable: input.non_combinable ?? false,
    };
    assertWindow(data.starts_at, data.ends_at);

    const created = await this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.campaign.create({ data: { ...data, created_by: performedBy } });
        await this.audit.record(tx, {
          entity_type: 'campaign',
          entity_id: row.id,
          action: 'create',
          performed_by: performedBy,
          after: toAdminCampaign(row),
        });
        return row;
      }),
    );
    return toAdminCampaign(created);
  }

  async update(id: string, input: UpdateCampaignDto, user: AuthUser): Promise<AdminCampaign> {
    const performedBy = actorId(user);
    const current = await this.findOrFail(id);
    const data: CampaignData = {
      name: input.name ?? current.name,
      slug: input.slug ?? current.slug,
      starts_at: input.starts_at ? new Date(input.starts_at) : current.starts_at,
      ends_at: input.ends_at ? new Date(input.ends_at) : current.ends_at,
      ...mergeBanner(current, input.banner),
      theme: input.theme === undefined ? current.theme : checkedTheme(input.theme),
      non_combinable: input.non_combinable ?? current.non_combinable,
    };
    assertWindow(data.starts_at, data.ends_at);

    const updated = await this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.campaign.update({ where: { id }, data });
        await this.audit.record(tx, {
          entity_type: 'campaign',
          entity_id: id,
          action: 'update',
          performed_by: performedBy,
          before: toAdminCampaign(current),
          after: toAdminCampaign(row),
        });
        return row;
      }),
    );
    await this.invalidation.forCampaign(id);
    return toAdminCampaign(updated);
  }

  /**
   * Borra una campaña que no está corriendo, junto con sus descuentos y ofertas relámpago: sueltos volverían a
   * aplicar sin el límite de fechas de la campaña. Las que ya terminaron solo las borra `admin` (RN-16).
   */
  async remove(id: string, user: AuthUser): Promise<void> {
    const performedBy = actorId(user);
    const current = await this.findOrFail(id);
    const now = new Date();
    if (isCampaignRunning(current, now)) {
      throw domainError(UNPROCESSABLE, 'CAMPAIGN_ACTIVE', 'No se puede eliminar una campaña activa');
    }
    if (isCampaignOver(current, now) && user.role !== 'admin') {
      throw new ForbiddenException('Solo un administrador puede eliminar campañas terminadas');
    }

    const discounts = await this.prisma.discount.findMany({ where: { campaign_id: id } });
    const discountIds = discounts.map((discount) => discount.id);
    const offerFilter = { OR: [{ campaign_id: id }, { discount_id: { in: discountIds } }] };
    const offers = await this.prisma.flashOffer.findMany({ where: offerFilter, select: { product_id: true } });

    await this.prisma.$transaction(async (tx) => {
      await tx.flashOffer.deleteMany({ where: offerFilter });
      await tx.discount.deleteMany({ where: { id: { in: discountIds } } });
      await tx.campaign.delete({ where: { id } });
      await this.audit.record(tx, {
        entity_type: 'campaign',
        entity_id: id,
        action: 'delete',
        performed_by: performedBy,
        before: { ...toAdminCampaign(current), discounts: discounts.map(toDiscount), flash_offers: offers.length },
      });
    });
    await this.invalidation.forScopes(discounts);
    await this.invalidation.forProducts(offers.map((offer) => offer.product_id));
  }

  async associateDiscount(id: string, discountId: string, user: AuthUser): Promise<CampaignDiscountLink> {
    const performedBy = actorId(user);
    await this.findOrFail(id);
    const discount = await this.prisma.discount.findUnique({ where: { id: discountId } });
    if (!discount) throw new NotFoundException('Descuento no encontrado');

    if (discount.campaign_id !== id) {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.discount.update({ where: { id: discountId }, data: { campaign_id: id } });
        await this.audit.record(tx, {
          entity_type: 'discount',
          entity_id: discountId,
          action: 'update',
          performed_by: performedBy,
          before: toDiscount(discount),
          after: toDiscount(row),
        });
      });
      await this.invalidation.forScopes([discount]);
    }
    return { campaign_id: id, discount_id: discountId };
  }

  private async findOrFail(id: string): Promise<CampaignRow> {
    const row = await this.prisma.campaign.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Campaña no encontrada');
    return row;
  }

  private async saveUnique(save: () => Promise<CampaignRow>): Promise<CampaignRow> {
    try {
      return await save();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw domainError(UNPROCESSABLE, 'SLUG_DUPLICATE', 'Ya existe una campaña con ese slug');
      }
      throw error;
    }
  }
}
