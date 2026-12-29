import * as cheerio from 'cheerio';
import { normalizeTargetUrl, safeFetchText, type SafeFetcher } from './security.js';

export type StorePlatform = 'shopify' | 'woocommerce' | 'jsonld';

export interface NormalizedProduct {
    storeDomain: string;
    platform: StorePlatform;
    productId: string | null;
    title: string;
    vendor: string | null;
    productType: string | null;
    price: number | null;
    compareAtPrice: number | null;
    discountPct: number;
    currency: string;
    inStock: boolean;
    sku: string | null;
    variantsCount: number;
    tags: string[];
    imageUrl: string | null;
    productUrl: string | null;
    updatedAt: string | null;
    error: null;
}

export interface StoreCatalogSummary {
    storeDomain: string;
    platform: StorePlatform;
    productCount: number;
    inStockCount: number;
    inStockPct: number;
    minPrice: number | null;
    maxPrice: number | null;
    avgPrice: number | null;
    avgDiscountPct: number;
    currency: string;
}

export interface StoreCatalogResult {
    summary: StoreCatalogSummary;
    products: NormalizedProduct[];
}

export interface ScrapeStoreOptions {
    maxProductsPerStore?: number;
    includeOutOfStock?: boolean;
    searchQuery?: string;
}

export interface ScrapeStoreDeps {
    fetcher?: SafeFetcher;
}

function round2(n: number): number {
    return Math.round(n * 100) / 100;
}

function parsePriceNumber(raw: unknown): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) return round2(raw);
    if (typeof raw === 'string') {
        let cleaned = raw.trim().replace(/[^0-9.,-]/g, '');
        if (!cleaned) return null;
        if (/^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(cleaned) || /^-?\d+,\d{1,2}$/.test(cleaned)) {
            cleaned = cleaned.replace(/\./g, '').replace(',', '.');
        } else {
            cleaned = cleaned.replace(/,/g, '');
        }
        const parsed = Number(cleaned);
        return Number.isFinite(parsed) ? round2(parsed) : null;
    }
    return null;
}

function calcDiscountPct(price: number | null, compareAt: number | null): number {
    if (price === null || compareAt === null || compareAt <= price || compareAt <= 0) return 0;
    return round2(((compareAt - price) / compareAt) * 100);
}

interface ShopifyVariant {
    price?: string | number;
    compare_at_price?: string | number | null;
    available?: boolean;
    sku?: string | null;
}

interface ShopifyProduct {
    id?: number | string;
    title?: string;
    handle?: string;
    vendor?: string;
    product_type?: string;
    tags?: string[] | string;
    variants?: ShopifyVariant[];
    images?: Array<{ src?: string }>;
    updated_at?: string;
}

async function tryFetchShopifyCurrency(origin: string, fetcher: SafeFetcher): Promise<string> {
    try {
        const res = await fetcher(`${origin}/meta.json`);
        if (!res.ok) return 'USD';
        const parsed = JSON.parse(res.body) as { currency?: unknown };
        if (typeof parsed.currency === 'string' && /^[A-Z]{3}$/i.test(parsed.currency.trim())) {
            return parsed.currency.trim().toUpperCase();
        }
    } catch {
        // Fallback to USD when /meta.json is unavailable
    }
    return 'USD';
}

async function tryShopifyCatalog(
    origin: string,
    storeDomain: string,
    maxProducts: number,
    fetcher: SafeFetcher,
): Promise<NormalizedProduct[] | null> {
    const collected: NormalizedProduct[] = [];
    const perPage = Math.min(250, Math.max(1, maxProducts));
    let page = 1;
    let storeCurrency: string | null = null;

    while (collected.length < maxProducts && page <= 5) {
        const url = `${origin}/products.json?limit=${perPage}&page=${page}`;
        let res;
        try {
            res = await fetcher(url);
        } catch {
            return page === 1 ? null : collected;
        }
        if (!res.ok) return page === 1 ? null : collected;

        let parsed: { products?: ShopifyProduct[] };
        try {
            parsed = JSON.parse(res.body) as { products?: ShopifyProduct[] };
        } catch {
            return page === 1 ? null : collected;
        }
        if (!Array.isArray(parsed.products)) return page === 1 ? null : collected;
        if (parsed.products.length === 0) break;

        if (storeCurrency === null) {
            storeCurrency = await tryFetchShopifyCurrency(origin, fetcher);
        }

        for (const p of parsed.products) {
            if (!p.title) continue;
            const variants = Array.isArray(p.variants) ? p.variants : [];
            const firstVariant = variants[0];
            const price = firstVariant ? parsePriceNumber(firstVariant.price) : null;
            const compareAtPrice = firstVariant ? parsePriceNumber(firstVariant.compare_at_price) : null;
            const inStock = variants.length > 0 ? variants.some((v) => v.available !== false) : true;
            const tags = Array.isArray(p.tags)
                ? p.tags.map((t) => String(t).trim()).filter(Boolean)
                : typeof p.tags === 'string'
                  ? p.tags.split(',').map((t) => t.trim()).filter(Boolean)
                  : [];

            collected.push({
                storeDomain,
                platform: 'shopify',
                productId: p.id !== undefined ? String(p.id) : null,
                title: p.title.trim(),
                vendor: p.vendor?.trim() || null,
                productType: p.product_type?.trim() || null,
                price,
                compareAtPrice,
                discountPct: calcDiscountPct(price, compareAtPrice),
                currency: storeCurrency,
                inStock,
                sku: firstVariant?.sku?.trim() || null,
                variantsCount: variants.length || 1,
                tags: tags.slice(0, 12),
                imageUrl: p.images?.[0]?.src || null,
                productUrl: p.handle ? `${origin}/products/${p.handle}` : origin,
                updatedAt: p.updated_at || null,
                error: null,
            });
            if (collected.length >= maxProducts) break;
        }
        if (parsed.products.length < perPage) break;
        page += 1;
    }

    return collected.length > 0 ? collected : null;
}

interface WooProduct {
    id?: number | string;
    name?: string;
    sku?: string;
    permalink?: string;
    is_in_stock?: boolean;
    prices?: {
        price?: string | number;
        regular_price?: string | number;
        currency_code?: string;
        currency_minor_unit?: number;
    };
    categories?: Array<{ name?: string }>;
    tags?: Array<{ name?: string }>;
    images?: Array<{ src?: string }>;
    brands?: Array<{ name?: string }>;
    variations?: unknown[];
}

function fromMinorUnits(raw: unknown, minorUnit: number): number | null {
    const parsed = parsePriceNumber(raw);
    if (parsed === null) return null;
    const divisor = 10 ** Math.max(0, Math.min(4, minorUnit));
    return round2(parsed / divisor);
}

async function tryWooCatalog(
    origin: string,
    storeDomain: string,
    maxProducts: number,
    fetcher: SafeFetcher,
): Promise<NormalizedProduct[] | null> {
    const collected: NormalizedProduct[] = [];
    const perPage = Math.min(100, Math.max(1, maxProducts));
    let page = 1;

    while (collected.length < maxProducts && page <= 5) {
        const url = `${origin}/wp-json/wc/store/v1/products?per_page=${perPage}&page=${page}`;
        let res;
        try {
            res = await fetcher(url);
        } catch {
            return page === 1 ? null : collected;
        }
        if (!res.ok) return page === 1 ? null : collected;

        let items: WooProduct[];
        try {
            const parsed = JSON.parse(res.body) as unknown;
            if (!Array.isArray(parsed)) return page === 1 ? null : collected;
            items = parsed as WooProduct[];
        } catch {
            return page === 1 ? null : collected;
        }
        if (items.length === 0) break;

        for (const p of items) {
            if (!p.name) continue;
            const minor = typeof p.prices?.currency_minor_unit === 'number' ? p.prices.currency_minor_unit : 2;
            const price = fromMinorUnits(p.prices?.price, minor);
            const regularPrice = fromMinorUnits(p.prices?.regular_price, minor);
            const compareAtPrice = regularPrice !== null && price !== null && regularPrice > price ? regularPrice : null;

            collected.push({
                storeDomain,
                platform: 'woocommerce',
                productId: p.id !== undefined ? String(p.id) : null,
                title: p.name.trim(),
                vendor: p.brands?.[0]?.name?.trim() || null,
                productType: p.categories?.[0]?.name?.trim() || null,
                price,
                compareAtPrice,
                discountPct: calcDiscountPct(price, compareAtPrice),
                currency: p.prices?.currency_code || 'USD',
                inStock: p.is_in_stock !== false,
                sku: p.sku?.trim() || null,
                variantsCount: Array.isArray(p.variations) && p.variations.length > 0 ? p.variations.length : 1,
                tags: (p.tags ?? []).map((t) => String(t.name ?? '').trim()).filter(Boolean).slice(0, 12),
                imageUrl: p.images?.[0]?.src || null,
                productUrl: p.permalink || origin,
                updatedAt: null,
                error: null,
            });
            if (collected.length >= maxProducts) break;
        }
        if (items.length < perPage) break;
        page += 1;
    }

    return collected.length > 0 ? collected : null;
}

function collectJsonLdProducts(node: unknown, out: Array<Record<string, unknown>>) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const item of node) collectJsonLdProducts(item, out);
        return;
    }
    const obj = node as Record<string, unknown>;
    if (obj['@graph']) collectJsonLdProducts(obj['@graph'], out);
    if (obj.itemListElement) collectJsonLdProducts(obj.itemListElement, out);
    if (obj.item) collectJsonLdProducts(obj.item, out);
    const typeStr = String(obj['@type'] ?? '').toLowerCase();
    if (typeStr === 'product' || typeStr.split(',').some((t) => t.trim() === 'product')) {
        out.push(obj);
    }
}

async function tryJsonLdCatalog(
    targetUrl: string,
    storeDomain: string,
    maxProducts: number,
    fetcher: SafeFetcher,
): Promise<NormalizedProduct[] | null> {
    let res;
    try {
        res = await fetcher(targetUrl);
    } catch {
        return null;
    }
    if (!res.ok) return null;

    const $ = cheerio.load(res.body);
    const rawNodes: Array<Record<string, unknown>> = [];
    $('script[type="application/ld+json"]').each((_, el) => {
        try {
            const parsed = JSON.parse($(el).html() ?? '') as unknown;
            collectJsonLdProducts(parsed, rawNodes);
        } catch {
            // ignore malformed JSON-LD
        }
    });

    const products: NormalizedProduct[] = [];
    for (const node of rawNodes) {
        if (products.length >= maxProducts) break;
        const title = typeof node.name === 'string' ? node.name.trim() : '';
        if (!title) continue;
        const offersRaw = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        let offer = offersRaw && typeof offersRaw === 'object' ? (offersRaw as Record<string, unknown>) : {};
        if (offer.price === undefined && offer.lowPrice === undefined && offer.offers) {
            const nested = Array.isArray(offer.offers) ? offer.offers[0] : offer.offers;
            if (nested && typeof nested === 'object') {
                offer = nested as Record<string, unknown>;
            }
        }
        const price = parsePriceNumber(offer.price ?? offer.lowPrice);
        const currency = typeof offer.priceCurrency === 'string' ? offer.priceCurrency : 'USD';
        const availStr = String(offer.availability ?? '').toLowerCase();
        const inStock = availStr ? !availStr.includes('outofstock') && !availStr.includes('soldout') : true;
        const brandObj = node.brand && typeof node.brand === 'object' ? (node.brand as Record<string, unknown>) : null;
        const vendor = typeof node.brand === 'string' ? node.brand : typeof brandObj?.name === 'string' ? brandObj.name : null;
        const image = Array.isArray(node.image) ? String(node.image[0] ?? '') : typeof node.image === 'string' ? node.image : null;

        products.push({
            storeDomain,
            platform: 'jsonld',
            productId: typeof node.sku === 'string' ? node.sku : null,
            title,
            vendor,
            productType: typeof node.category === 'string' ? node.category : null,
            price,
            compareAtPrice: null,
            discountPct: 0,
            currency,
            inStock,
            sku: typeof node.sku === 'string' ? node.sku : null,
            variantsCount: 1,
            tags: [],
            imageUrl: image || null,
            productUrl: typeof offer.url === 'string' ? offer.url : typeof node.url === 'string' ? node.url : targetUrl,
            updatedAt: null,
            error: null,
        });
    }
    return products.length > 0 ? products : null;
}

export function computeCatalogSummary(
    storeDomain: string,
    platform: StorePlatform,
    products: NormalizedProduct[],
): StoreCatalogSummary {
    const productCount = products.length;
    const inStockCount = products.filter((p) => p.inStock).length;
    const prices = products.map((p) => p.price).filter((p): p is number => p !== null);
    const discounts = products.map((p) => p.discountPct);
    const currency = products[0]?.currency ?? 'USD';

    return {
        storeDomain,
        platform,
        productCount,
        inStockCount,
        inStockPct: productCount > 0 ? round2((inStockCount / productCount) * 100) : 0,
        minPrice: prices.length > 0 ? Math.min(...prices) : null,
        maxPrice: prices.length > 0 ? Math.max(...prices) : null,
        avgPrice: prices.length > 0 ? round2(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
        avgDiscountPct: discounts.length > 0 ? round2(discounts.reduce((a, b) => a + b, 0) / discounts.length) : 0,
        currency,
    };
}

/**
 * Extracts normalized products from Shopify (/products.json), WooCommerce Store API,
 * or generic JSON-LD Product markup. Throws if all 3 strategies fail so callers never charge.
 */
export async function scrapeStoreCatalog(
    rawStoreUrl: string,
    options: ScrapeStoreOptions = {},
    deps: ScrapeStoreDeps = {},
): Promise<StoreCatalogResult> {
    const fetcher = deps.fetcher ?? safeFetchText;
    const parsed = normalizeTargetUrl(rawStoreUrl);
    const origin = parsed.origin;
    const storeDomain = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const maxProducts = Math.min(250, Math.max(1, options.maxProductsPerStore ?? 25));
    const includeOutOfStock = options.includeOutOfStock ?? true;
    const query = (options.searchQuery ?? '').trim().toLowerCase();

    const shopifyProducts = await tryShopifyCatalog(origin, storeDomain, maxProducts * (query || !includeOutOfStock ? 2 : 1), fetcher);
    let rawProducts: NormalizedProduct[] | null = shopifyProducts;
    let platform: StorePlatform = 'shopify';

    if (!rawProducts) {
        rawProducts = await tryWooCatalog(origin, storeDomain, maxProducts * (query || !includeOutOfStock ? 2 : 1), fetcher);
        platform = 'woocommerce';
    }
    if (!rawProducts) {
        rawProducts = await tryJsonLdCatalog(parsed.toString(), storeDomain, maxProducts, fetcher);
        platform = 'jsonld';
    }
    if (!rawProducts || rawProducts.length === 0) {
        throw new Error(`No public Shopify, WooCommerce, or JSON-LD product catalog found on ${storeDomain}.`);
    }

    const filtered = rawProducts
        .filter((p) => (includeOutOfStock ? true : p.inStock))
        .filter((p) => {
            if (!query) return true;
            const hay = `${p.title} ${p.vendor ?? ''} ${p.productType ?? ''} ${p.tags.join(' ')}`.toLowerCase();
            return hay.includes(query);
        })
        .slice(0, maxProducts);

    return {
        summary: computeCatalogSummary(storeDomain, platform, filtered),
        products: filtered,
    };
}
