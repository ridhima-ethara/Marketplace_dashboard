/**
 * With CATALOGUE_SYNC=1 the server re-runs scripts/catalogue-sync.sh every
 * hour (and once shortly after start), so new uploads to the cleared Drive
 * folders appear in the catalogue without anyone running the indexer.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.CATALOGUE_SYNC === "1") {
    const { startCatalogueSync } = await import("./instrumentation-node");
    startCatalogueSync();
  }
}
