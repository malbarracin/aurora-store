import { runCatalogSeedCli } from '../src/modules/catalog/seed/catalog.seed';

void runCatalogSeedCli().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
