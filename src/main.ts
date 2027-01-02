import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Actor, log } from 'apify';
import { chargeEventSafe } from './billing.js';
import { scrapeStoreCatalog } from './extractor.js';
import { createExpressApp, createMcpServer } from './mcpServer.js';

interface BatchActorInput {
    storeUrls?: string[];
    maxProductsPerStore?: number;
    includeOutOfStock?: boolean;
    searchQuery?: string;
}

const useStdio =
    process.argv.includes('--stdio') ||
    process.env.MCP_TRANSPORT === 'stdio' ||
    (!process.env.APIFY_IS_AT_HOME &&
        !process.env.APIFY_TOKEN &&
        process.env.APIFY_META_ORIGIN !== 'STANDBY' &&
        process.env.MCP_SERVER_MODE !== '1' &&
        !process.stdin.isTTY &&
        !process.env.APIFY_LOCAL_STORAGE_DIR);

if (useStdio) {
    const mcpServer = createMcpServer();
    const transport = new StdioServerTransport();
    await mcpServer.connect(transport);
} else {
await Actor.init();

const isStandby =
    process.env.APIFY_META_ORIGIN === 'STANDBY' || process.env.MCP_SERVER_MODE === '1';

if (isStandby) {
    const app = createExpressApp();
    const port = process.env.APIFY_CONTAINER_PORT
        ? Number.parseInt(process.env.APIFY_CONTAINER_PORT, 10)
        : 3000;

    const server = app.listen(port, () => {
        log.info(`shopify-woo-scraper-mcp Standby MCP Server listening on port ${port} (/mcp)`);
    });

    const shutdown = () => {
        log.info('Shutting down Standby MCP Server...');
        server.close(() => process.exit(0));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
} else {
    const input = (await Actor.getInput<BatchActorInput>()) ?? {};
    const storeUrls = Array.from(
        new Set((input.storeUrls ?? ['https://www.allbirds.com']).map((u) => u.trim()).filter(Boolean)),
    ).slice(0, 25);
    const maxProductsPerStore = Math.min(250, Math.max(1, input.maxProductsPerStore ?? 25));
    const includeOutOfStock = input.includeOutOfStock ?? true;
    const searchQuery = input.searchQuery ?? '';

    log.info(`Scraping ${storeUrls.length} store(s) (maxProducts=${maxProductsPerStore}, includeOutOfStock=${includeOutOfStock})`);

    for (const storeUrl of storeUrls) {
        try {
            const catalog = await scrapeStoreCatalog(storeUrl, {
                maxProductsPerStore,
                includeOutOfStock,
                searchQuery,
            });
            if (catalog.products.length > 0) {
                await chargeEventSafe('product-extracted', catalog.products.length);
            }
            await chargeEventSafe('store-catalog-summary', 1);
            await Actor.pushData(catalog.products);
            log.info(`Store ${catalog.summary.storeDomain} (${catalog.summary.platform}): ${catalog.products.length} product(s)`);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log.warning(`Failed store (not charged): ${storeUrl} -> ${message}`);
            await Actor.pushData({ storeDomain: storeUrl, platform: null, error: message });
        }
    }

    await Actor.exit();
}
}
