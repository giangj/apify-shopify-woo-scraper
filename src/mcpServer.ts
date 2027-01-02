import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { chargeEventSafe, type ChargeFn } from './billing.js';
import { scrapeStoreCatalog } from './extractor.js';
import { safeFetchText, type SafeFetcher } from './security.js';

export interface McpServerDeps {
    fetcher?: SafeFetcher;
    chargeFn?: ChargeFn;
}

export const TOOL_NAMES = [
    'scrape_store_products',
    'get_store_pricing_summary',
    'compare_store_catalogs',
] as const;

function jsonResult(payload: Record<string, unknown>): CallToolResult {
    return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
    };
}

function errorResult(message: string): CallToolResult {
    return {
        isError: true,
        content: [{ type: 'text', text: `Error (not charged): ${message}` }],
    };
}

export function createMcpServer(deps: McpServerDeps = {}): McpServer {
    const fetcher = deps.fetcher ?? safeFetchText;
    const chargeFn = deps.chargeFn ?? chargeEventSafe;

    const server = new McpServer(
        { name: 'shopify-woo-scraper-mcp', version: '1.0.0' },
        { capabilities: { logging: {} } },
    );

    server.registerTool(
        'scrape_store_products',
        {
            description:
                'Extracts products, prices, compare-at discounts, SKU, stock availability, and variants from a public Shopify, WooCommerce, or JSON-LD store. Never charged on error.',
            inputSchema: {
                storeUrl: z.string().min(3).describe('Public store URL or domain, e.g. https://www.allbirds.com'),
                maxProducts: z.number().int().min(1).max(250).optional().default(25),
                includeOutOfStock: z.boolean().optional().default(true),
                searchQuery: z.string().optional().default(''),
            },
        },
        async ({ storeUrl, maxProducts, includeOutOfStock, searchQuery }) => {
            try {
                const catalog = await scrapeStoreCatalog(
                    storeUrl,
                    { maxProductsPerStore: maxProducts, includeOutOfStock, searchQuery },
                    { fetcher },
                );
                await chargeFn('product-extracted', catalog.products.length);
                await chargeFn('store-catalog-summary', 1);
                return jsonResult(catalog as unknown as Record<string, unknown>);
            } catch (error) {
                return errorResult(error instanceof Error ? error.message : String(error));
            }
        },
    );

    server.registerTool(
        'get_store_pricing_summary',
        {
            description:
                'Returns pricing distribution (min, max, avg price, avg discount %, in-stock %) for a Shopify, WooCommerce, or JSON-LD storefront without bloating context with full product rows. Never charged on error.',
            inputSchema: {
                storeUrl: z.string().min(3).describe('Public store URL or domain'),
                maxProducts: z.number().int().min(1).max(250).optional().default(50),
            },
        },
        async ({ storeUrl, maxProducts }) => {
            try {
                const catalog = await scrapeStoreCatalog(storeUrl, { maxProductsPerStore: maxProducts }, { fetcher });
                await chargeFn('store-catalog-summary', 1);
                return jsonResult(catalog.summary as unknown as Record<string, unknown>);
            } catch (error) {
                return errorResult(error instanceof Error ? error.message : String(error));
            }
        },
    );

    server.registerTool(
        'compare_store_catalogs',
        {
            description:
                'Benchmarks 2-10 e-commerce storefronts side-by-side by min/avg/max price, discount intensity, and in-stock rate. Charged only for stores that succeed.',
            inputSchema: {
                storeUrls: z.array(z.string().min(3)).min(2).max(10),
                maxProductsPerStore: z.number().int().min(1).max(100).optional().default(30),
            },
        },
        async ({ storeUrls, maxProductsPerStore }) => {
            const summaries = [];
            for (const url of Array.from(new Set(storeUrls)).slice(0, 10)) {
                try {
                    const catalog = await scrapeStoreCatalog(url, { maxProductsPerStore }, { fetcher });
                    await chargeFn('store-catalog-summary', 1);
                    summaries.push({ ...catalog.summary, error: null });
                } catch (error) {
                    summaries.push({
                        storeDomain: url,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            }
            return jsonResult({
                totalStores: summaries.length,
                successfulStores: summaries.filter((s) => s.error === null).length,
                stores: summaries,
            });
        },
    );

    return server;
}

export function createExpressApp(deps: McpServerDeps = {}): Express {
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use(cors({ origin: '*', exposedHeaders: ['Mcp-Session-Id'] }));

    app.get('/', (req: Request, res: Response) => {
        if (req.headers['x-apify-container-server-readiness-probe']) {
            res.status(200).send('ok\n');
            return;
        }
        res.status(200).json({
            name: 'shopify-woo-scraper-mcp',
            version: '1.0.0',
            status: 'ok',
            mcpPath: '/mcp',
            tools: TOOL_NAMES,
        });
    });

    app.post('/mcp', async (req: Request, res: Response) => {
        const server = createMcpServer(deps);
        try {
            const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
            await server.connect(transport);
            await transport.handleRequest(req, res, req.body);
            res.on('close', () => {
                transport.close().catch(() => undefined);
                server.close().catch(() => undefined);
            });
        } catch (error) {
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: {
                        code: -32603,
                        message: error instanceof Error ? error.message : 'Internal server error',
                    },
                    id: null,
                });
            }
        }
    });

    app.get('/mcp', (_req: Request, res: Response) => {
        res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Use POST /mcp.' }, id: null });
    });

    app.delete('/mcp', (_req: Request, res: Response) => {
        res.status(405).json({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed. Stateless transport does not support session DELETE.' },
            id: null,
        });
    });

    return app;
}
