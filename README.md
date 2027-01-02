# Shopify & WooCommerce Product, Pricing & Inventory Scraper (MCP + Batch)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-giangj-apify-shopify-woo-scraper-05acdb88/badge.svg)](https://www.tensorblock.co/mcp/servers/github-giangj-apify-shopify-woo-scraper-05acdb88)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/giangj/apify-shopify-woo-scraper)
[![giangj/apify-shopify-woo-scraper MCP server](https://glama.ai/mcp/servers/giangj/apify-shopify-woo-scraper/badges/score.svg)](https://glama.ai/mcp/servers/giangj/apify-shopify-woo-scraper)

Fast **HTTP-only** e-commerce catalog scraper and **Model Context Protocol (MCP)** Server for **Shopify** (`/products.json`), **WooCommerce** (`/wp-json/wc/store/v1/products`), and generic **JSON-LD `Product`** storefronts. Built for competitor price monitoring, discount tracking, inventory alerts, and AI shopping/analyst agents—with zero headless browser cost.

- **Lowest-Cost PPE Pricing:** `$0.001` per extracted product (**`$1 / 1,000 products`**) and `$0.01` per catalog pricing summary.
- **Zero-Charge-on-Error:** No `actor-start` fee. Unreachable or unsupported stores are never billed.
- **Standby MCP Server (`/mcp`):** Compare competing catalogs directly inside **Claude Desktop**, **Cursor**, **n8n**, or **Make.com**.

---

## Top Use Cases

- **Competitor Price & Discount Monitoring:** Track `price`, `compareAtPrice`, and computed `discountPct` across competing Shopify and WooCommerce brands on automated schedules.
- **Stock & Restock Alerts:** Detect `inStock` transitions and `variantsCount` changes without paying for browser automation.
- **Catalog Merchandising Benchmarks:** Pull min/max/avg price, discount rates, and in-stock percentages for up to 10 competing stores side-by-side via MCP.
- **E-Commerce Lead & Product Feeds:** Build clean structured product catalogs filtered by `searchQuery` and `includeOutOfStock`.

---

## Pricing & Cost Comparison (Pay-Per-Event)

| Option | Price per 1,000 Products | Browser Overhead | Charge on Failed Stores |
| :--- | :---: | :---: | :---: |
| **This Actor (`product-extracted`)** | **$1.00** (`$0.001`/product) | **$0** (Direct JSON/HTTP) | **No ($0)** |
| **Catalog Summary (`store-catalog-summary`)** | **$0.01 / store** | **$0** (Direct JSON/HTTP) | **No ($0)** |
| Headless Browser E-Commerce Scraper | $10 – $35+ | High (Playwright + proxies) | Usually yes |
| Price Monitoring SaaS | $49 – $299 / mo | Monthly plan lock-in | Fixed fee |

Estimate your monthly savings with the free [Scraping & MCP Cost Benchmark](https://giangj.github.io/ai-stack-calc-web/?tab=scraping&wl=ecommerce&rec=50000).

---

## 3-Tier Automatic Platform Detection

1. **Shopify Public JSON** (`/products.json`) — extracts full normalized product, vendor, category, price, compare-at price, currency, stock, and variant counts.
2. **WooCommerce Store API** (`/wp-json/wc/store/v1/products`) — handles exact minor-unit price conversion automatically.
3. **JSON-LD `Product` Fallback** — extracts structured Schema.org `Product` data from non-Shopify/Woo storefronts.

---

## Batch Actor Input Example

```json
{
  "storeUrls": ["https://www.allbirds.com"],
  "maxProductsPerStore": 25,
  "includeOutOfStock": true,
  "searchQuery": ""
}
```

## Sample Output (Dataset Item)

```json
{
  "storeDomain": "www.allbirds.com",
  "platform": "shopify",
  "title": "Men's Tree Runner",
  "vendor": "Allbirds",
  "productType": "Shoes",
  "price": 78,
  "compareAtPrice": 98,
  "discountPct": 20.41,
  "currency": "USD",
  "inStock": true,
  "variantsCount": 14,
  "productUrl": "https://www.allbirds.com/products/mens-tree-runner",
  "error": null
}
```

---

## Quick Start Integrations

### cURL (Synchronous Apify API)

```bash
curl -X POST "https://api.apify.com/v2/acts/maroon_jumpstart~apify-shopify-woo-scraper/run-sync-get-dataset-items?token=$APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "storeUrls": ["https://www.allbirds.com"],
    "maxProductsPerStore": 25,
    "includeOutOfStock": true
  }'
```

### Node.js (`apify-client`)

```javascript
import { ApifyClient } from 'apify-client';

const client = new ApifyClient({ token: process.env.APIFY_TOKEN });
const run = await client.actor('maroon_jumpstart/apify-shopify-woo-scraper').call({
    storeUrls: ['https://www.allbirds.com'],
    maxProductsPerStore: 25,
    includeOutOfStock: true,
    searchQuery: '',
});

const { items } = await client.dataset(run.defaultDatasetId).listItems();
console.log(items);
```

### Python (`apify-client`)

```python
import os
from apify_client import ApifyClient

client = ApifyClient(os.environ["APIFY_TOKEN"])
run = client.actor("maroon_jumpstart/apify-shopify-woo-scraper").call(run_input={
    "storeUrls": ["https://www.allbirds.com"],
    "maxProductsPerStore": 25,
})

for item in client.dataset(run["defaultDatasetId"]).iterate_items():
    print(item["storeDomain"], item["title"], item["price"], item["inStock"])
```

### MCP Server (Claude Desktop, Cursor, n8n, Make)

```json
{
  "mcpServers": {
    "shopify-woo-scraper": {
      "url": "https://<your-actor-standby-url>/mcp"
    }
  }
}
```

**Exposed MCP Tools:**
1. `scrape_store_products` — Normalized product rows + catalog summary for 1 store.
2. `get_store_pricing_summary` — Compact min/max/avg price, discount %, and in-stock % summary (`$0.01`).
3. `compare_store_catalogs` — Side-by-side pricing benchmark for 2–10 competing stores.

---

## FAQ

### How much does it cost to scrape 10,000 Shopify or WooCommerce products?
At `$0.001` per extracted product (`product-extracted`), 10,000 products cost **`$10.00`** with no `actor-start` fee and no proxy surcharges.

### Does it work if a store disables `/products.json`?
If Shopify JSON is disabled or the store runs WooCommerce or another platform, the Actor automatically tries the WooCommerce Store API and then JSON-LD `Product` schema markup.

### Can I filter out sold-out products or search by keyword?
Yes. Set `includeOutOfStock: false` to return only in-stock items, and use `searchQuery` to match titles, vendors, product types, or tags case-insensitively.

### Am I billed if a store returns 404 or blocks requests?
No. Zero-charge-on-error guarantees billing fires only when valid products or catalog summaries are extracted.

---

## Full HTTP + MCP Actor Suite

| Actor | Best For | Starting Price |
| :--- | :--- | :---: |
| **[B2B Contact Scraper & MX/SPF/DMARC Enricher (MCP)](https://apify.com/maroon_jumpstart/apify-b2b-contact-enricher?fpr=x69q1l)** | Emails, phones, socials, 30+ tech/ad pixels & live DNS checks | `$8 / 1,000` |
| **[AI Website Intelligence & `llms.txt` Auditor (MCP)](https://apify.com/maroon_jumpstart/apify-mcp-site-intel?fpr=x69q1l)** | AI-readiness score (`0–100`), `robots.txt` AI crawlers & clean RAG Markdown | `$5 / 1,000` |
| **[Greenhouse, Lever & Ashby ATS Jobs Scraper (MCP)](https://apify.com/maroon_jumpstart/apify-ats-jobs-scraper?fpr=x69q1l)** | Open roles, remote flags, departments & salary ranges | `$2 / 1,000` |
| **[Bulk URL Status, SSL/TLS & Broken Link Checker (MCP)](https://apify.com/maroon_jumpstart/apify-ssl-broken-link-auditor?fpr=x69q1l)** | Status codes, redirects, TTFB, TLS expiry & broken links | `$3 / 1,000` |

- Free FinOps Tool: [AI API Cost & Automation ROI Calculator](https://giangj.github.io/ai-stack-calc-web/)
- Strategy Lab: [giangj/revenue-engine-lab](https://github.com/giangj/revenue-engine-lab)

## Compliance & Security

Only fetches publicly accessible HTTP/HTTPS catalog endpoints and pages. Built-in SSRF guard blocks `localhost`, private IPv4/IPv6 ranges, cloud metadata endpoints (`169.254.169.254`), and embedded URL credentials.

## Try it on Glama

View this server's listing on [Glama](https://glama.ai/mcp/servers/giangj/apify-shopify-woo-scraper) to:

- browse the server's tools and check its quality score
- test the server online using [MCP Inspector](https://glama.ai/mcp/inspector)

## License

[MIT](./LICENSE) © 2026 `giangj`
