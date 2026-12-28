# Shopify & WooCommerce Product, Pricing & Inventory Scraper (MCP + Batch)

Fast **HTTP-only** e-commerce catalog scraper and **Model Context Protocol (MCP)** Server for **Shopify** (`/products.json`), **WooCommerce** (`/wp-json/wc/store/v1/products`), and generic **JSON-LD `Product`** storefronts. Built for competitor price monitoring, stock alerts, merchandising research, and AI shopping/analyst agents—with zero headless browser cost.

## Why Use This Actor?

- **Zero-Charge-on-Error Guarantee**: No `actor-start` fee. Billing fires *only* after valid products are extracted. Unreachable or unsupported stores are never billed.
- **3-Tier Automatic Platform Detection**: Tries Shopify public JSON first, falls back to WooCommerce Store API (with exact minor-unit price conversion), then parses JSON-LD `Product` schema markup.
- **Pricing & Discount Intelligence**: Returns `price`, `compareAtPrice`, computed `discountPct`, `inStock`, `sku`, `variantsCount`, `vendor`, and store-level min/max/avg price summaries.
- **Dual Mode (Batch + Standby MCP Server)**: Run on schedules via Apify/n8n/Make or connect directly from Claude Desktop & Cursor over `/mcp`.

## Pricing (Pay-Per-Event)

| Event / Tool | Price (USD) | Per 1,000 | Description |
| :--- | :---: | :---: | :--- |
| `product-extracted` (Primary) | `$0.001` | `$1.00` | Per normalized product record (price, discount, stock, SKU, variants, URL). |
| `store-catalog-summary` | `$0.01` | `$10.00` | Per storefront catalog pricing & inventory benchmark summary. |

## Batch Actor Input Example

```json
{
  "storeUrls": ["https://www.allbirds.com"],
  "maxProductsPerStore": 25,
  "includeOutOfStock": true,
  "searchQuery": ""
}
```

## Connect via MCP (Claude Desktop, Cursor, n8n, Make)

```json
{
  "mcpServers": {
    "shopify-woo-scraper": {
      "url": "https://<your-actor-standby-url>/mcp"
    }
  }
}
```

### Exposed MCP Tools
1. `scrape_store_products` — Normalized product rows + catalog summary for 1 store.
2. `get_store_pricing_summary` — Compact min/max/avg price, discount % & in-stock % summary (`$0.01`).
3. `compare_store_catalogs` — Side-by-side pricing benchmark for 2–10 competing stores.

## Compliance & Security

Only fetches publicly accessible HTTP/HTTPS catalog endpoints and pages. Built-in SSRF guard blocks `localhost`, private IPv4/IPv6 ranges, cloud metadata endpoints (`169.254.169.254`), and embedded URL credentials.

## Related Tools

- [AI Website Intelligence & `llms.txt` Auditor (MCP)](https://apify.com/maroon_jumpstart/apify-mcp-site-intel?fpr=x69q1l)
- [B2B Contact Scraper & MX/SPF/DMARC Enricher (MCP)](https://apify.com/maroon_jumpstart/apify-b2b-contact-enricher?fpr=x69q1l)
- [Free AI API Cost & Automation ROI Calculator](https://giangj.github.io/ai-stack-calc-web/)
- Strategy Lab: [giangj/revenue-engine-lab](https://github.com/giangj/revenue-engine-lab)

## License

[MIT](./LICENSE) © 2026 `giangj`
