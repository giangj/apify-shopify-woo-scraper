import { describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { scrapeStoreCatalog } from '../src/extractor.js';
import { createExpressApp } from '../src/mcpServer.js';
import { assertSafePublicUrl, normalizeTargetUrl, type FetchResponse, type SafeFetcher } from '../src/security.js';

function makeRes(url: string, body: string, status = 200): FetchResponse {
    return {
        url,
        status,
        ok: status >= 200 && status < 300,
        contentType: 'application/json',
        headers: {},
        body,
    };
}

describe('security & normalization', () => {
    it('normalizes bare domains and rejects SSRF targets', () => {
        expect(normalizeTargetUrl('allbirds.com').origin).toBe('https://allbirds.com');
        expect(() => assertSafePublicUrl('http://127.0.0.1/products.json')).toThrow();
        expect(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data')).toThrow();
        expect(() => assertSafePublicUrl('ftp://store.example/')).toThrow();
        expect(() => assertSafePublicUrl('https://user:pass@store.example/')).toThrow();
    });
});

describe('scrapeStoreCatalog platforms', () => {
    it('extracts Shopify products with discount %, stock & search filtering', async () => {
        const shopifyPayload = {
            products: [
                {
                    id: 101,
                    title: 'Wool Runner',
                    handle: 'wool-runner',
                    vendor: 'Allbirds',
                    product_type: 'Shoes',
                    tags: ['merino', 'running'],
                    variants: [
                        { price: '98.00', compare_at_price: '120.00', available: true, sku: 'WR-1' },
                        { price: '98.00', compare_at_price: '120.00', available: false, sku: 'WR-2' },
                    ],
                    images: [{ src: 'https://cdn.example/wr.jpg' }],
                    updated_at: '2026-12-20T00:00:00Z',
                },
                {
                    id: 102,
                    title: 'Sold Out Jacket',
                    handle: 'jacket',
                    vendor: 'Allbirds',
                    product_type: 'Apparel',
                    tags: ['winter'],
                    variants: [{ price: '150.00', compare_at_price: null, available: false, sku: 'JK-1' }],
                },
            ],
        };
        const fetcher: SafeFetcher = async (url) => {
            if (url.includes('/products.json')) return makeRes(url, JSON.stringify(shopifyPayload));
            return makeRes(url, 'Not Found', 404);
        };

        const full = await scrapeStoreCatalog('allbirds.com', { maxProductsPerStore: 10 }, { fetcher });
        expect(full.summary.platform).toBe('shopify');
        expect(full.products).toHaveLength(2);
        expect(full.products[0].discountPct).toBe(18.33);
        expect(full.products[0].inStock).toBe(true);
        expect(full.products[1].inStock).toBe(false);
        expect(full.summary.inStockPct).toBe(50);

        const inStockOnly = await scrapeStoreCatalog(
            'allbirds.com',
            { maxProductsPerStore: 10, includeOutOfStock: false, searchQuery: 'wool' },
            { fetcher },
        );
        expect(inStockOnly.products).toHaveLength(1);
        expect(inStockOnly.products[0].sku).toBe('WR-1');
    });

    it('falls back to WooCommerce Store API and converts minor units accurately', async () => {
        const wooPayload = [
            {
                id: 55,
                name: 'Espresso Grinder',
                sku: 'EG-55',
                permalink: 'https://coffee.example/product/grinder',
                is_in_stock: true,
                prices: { price: '19900', regular_price: '24900', currency_code: 'EUR', currency_minor_unit: 2 },
                categories: [{ name: 'Grinders' }],
                tags: [{ name: 'coffee' }],
                brands: [{ name: 'BrewCo' }],
                images: [{ src: 'https://coffee.example/grinder.jpg' }],
            },
        ];
        const fetcher: SafeFetcher = async (url) => {
            if (url.includes('/wp-json/wc/store/v1/products')) return makeRes(url, JSON.stringify(wooPayload));
            return makeRes(url, 'Not Found', 404);
        };

        const result = await scrapeStoreCatalog('https://coffee.example', { maxProductsPerStore: 5 }, { fetcher });
        expect(result.summary.platform).toBe('woocommerce');
        expect(result.products[0].price).toBe(199);
        expect(result.products[0].compareAtPrice).toBe(249);
        expect(result.products[0].currency).toBe('EUR');
        expect(result.products[0].vendor).toBe('BrewCo');
    });

    it('falls back to JSON-LD Product schema when platform APIs are absent', async () => {
        const html = `<html><head><script type="application/ld+json">
            {"@context":"https://schema.org","@type":"Product","name":"Mechanical Keyboard","sku":"MK-9","brand":{"name":"KeyLab"},"offers":{"price":"149.50","priceCurrency":"USD","availability":"https://schema.org/InStock","url":"https://keylab.example/mk-9"}}
        </script></head><body></body></html>`;
        const fetcher: SafeFetcher = async (url) => {
            if (url === 'https://keylab.example/') return makeRes(url, html);
            return makeRes(url, 'Not Found', 404);
        };

        const result = await scrapeStoreCatalog('https://keylab.example', { maxProductsPerStore: 5 }, { fetcher });
        expect(result.summary.platform).toBe('jsonld');
        expect(result.products[0].title).toBe('Mechanical Keyboard');
        expect(result.products[0].price).toBe(149.5);
        expect(result.products[0].inStock).toBe(true);
    });

    it('detects Shopify /meta.json currency, parses European comma-decimal prices, and handles AggregateOffer SoldOut', async () => {
        const shopifyFetcher: SafeFetcher = async (url) => {
            if (url.includes('/products.json')) {
                return makeRes(
                    url,
                    JSON.stringify({
                        products: [
                            {
                                id: 77,
                                title: 'EU Linen Shirt',
                                handle: 'linen-shirt',
                                variants: [{ price: '29,99', compare_at_price: '49,99', available: true, sku: 'LS-1' }],
                            },
                        ],
                    }),
                );
            }
            if (url.endsWith('/meta.json')) {
                return makeRes(url, JSON.stringify({ currency: 'EUR' }));
            }
            return makeRes(url, 'Not Found', 404);
        };

        const shopifyRes = await scrapeStoreCatalog('eu-boutique.example', { maxProductsPerStore: 5 }, { fetcher: shopifyFetcher });
        expect(shopifyRes.summary.currency).toBe('EUR');
        expect(shopifyRes.products[0].currency).toBe('EUR');
        expect(shopifyRes.products[0].price).toBe(29.99);
        expect(shopifyRes.products[0].compareAtPrice).toBe(49.99);

        const aggHtml = `<html><head><script type="application/ld+json">
            {"@context":"https://schema.org","@type":"Product","name":"Studio Desk","offers":{"@type":"AggregateOffer","offers":[{"price":"1.299,00","priceCurrency":"EUR","availability":"https://schema.org/SoldOut"}]}}
        </script></head><body></body></html>`;
        const jsonLdFetcher: SafeFetcher = async (url) => {
            if (url === 'https://eu-desk.example/') return makeRes(url, aggHtml);
            return makeRes(url, 'Not Found', 404);
        };

        const aggRes = await scrapeStoreCatalog('https://eu-desk.example', { maxProductsPerStore: 5 }, { fetcher: jsonLdFetcher });
        expect(aggRes.products[0].price).toBe(1299);
        expect(aggRes.products[0].currency).toBe('EUR');
        expect(aggRes.products[0].inStock).toBe(false);
    });

    it('throws when no catalog source exists so billing never fires', async () => {
        const fetcher: SafeFetcher = async (url) => makeRes(url, '<html></html>', 404);
        await expect(scrapeStoreCatalog('https://empty.example', {}, { fetcher })).rejects.toThrow(/No public/);
    });
});

describe('MCP Express server', () => {
    it('serves readiness probe, lists tools, and never charges on error', async () => {
        const chargeFn = vi.fn(async () => undefined);
        const failFetcher: SafeFetcher = async (url) => makeRes(url, 'Not Found', 404);
        const app = createExpressApp({ fetcher: failFetcher, chargeFn });
        const server = app.listen(0);
        try {
            const { port } = server.address() as AddressInfo;
            const probe = await fetch(`http://127.0.0.1:${port}/`, {
                headers: { 'x-apify-container-server-readiness-probe': '1' },
            });
            expect(probe.status).toBe(200);
            expect(await probe.text()).toBe('ok\n');

            const listRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
            });
            const listText = await listRes.text();
            expect(listText).toContain('scrape_store_products');
            expect(listText).toContain('get_store_pricing_summary');
            expect(listText).toContain('compare_store_catalogs');

            const callRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 2,
                    method: 'tools/call',
                    params: { name: 'scrape_store_products', arguments: { storeUrl: 'https://none.example' } },
                }),
            });
            expect(await callRes.text()).toContain('not charged');
            expect(chargeFn).not.toHaveBeenCalled();
        } finally {
            server.close();
        }
    });
});
