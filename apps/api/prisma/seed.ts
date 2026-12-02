import { runCatalogSeedCli } from '../src/modules/catalog/seed/catalog.seed';
import { runPromotionsSeedCli } from '../src/modules/promotions/seed/promotions.seed';

void (async () => {
  await runCatalogSeedCli();
  await runPromotionsSeedCli();
})().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
