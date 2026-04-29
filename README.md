# fadp-price-demo

A demo project showing the full **FADP/1.0** payment flow with live crypto prices.

- **Server** — Express API gated behind HTTP 402, prices from [`fluid-ticker`](https://github.com/fluidbase9/fluid-ticker) (11 aggregated sources)
- **Agent** — Interactive CLI agent that prompts you to pay, auto-pays via Fluid Wallet, and returns live price data
- **Skills** — Supports agent skills installed by [`@fluidwallet/fadp-cli`](https://www.npmjs.com/package/@fluidwallet/fadp-cli)

## Quick start

```bash
# 1. Clone
git clone https://github.com/fluidbase9/fadp-price-demo
cd fadp-price-demo

# 2. Install
npm install

# 3. Set up keys (from npx @fluidwallet/fadp-cli)
cp .env.example .env
# fill in FLUID_AGENT_KEY and FLDP_API_KEY_NAME

# 4. Terminal 1 — start the price server
node server.js

# 5. Terminal 2 — run the interactive agent
node agent.js
```

## How it works

```
agent.js asks: "Fetch ETH price? Costs 0.001 USDC. Pay? [y/N]"
      ↓ user types y
agent → GET /api/price/ethereum         (no receipt)
server → 402 { amount: "0.001", currency: "USDC", ... }
agent pays via Fluid Wallet → gets receipt
agent → GET /api/price/ethereum         (x-payment-receipt: ...)
server verifies → 200 { price: 3241.55, change24h: +2.4%, ... }
agent prints the price
```

## Endpoints

| Endpoint | Cost | Description |
|----------|------|-------------|
| `GET /health` | Free | Server status |
| `GET /api/price/:coinId` | 0.001 USDC | Single coin price |
| `GET /api/prices?ids=eth,btc` | 0.005 USDC | Bulk prices |
| `GET /api/trending` | 0.001 USDC | Trending coins |

## Keys needed

| Key | Where to get it | Used for |
|-----|----------------|----------|
| `FLUID_AGENT_KEY` (fwag_...) | Developer Dashboard → API Keys | Paying for endpoints |
| `FLDP_API_KEY_NAME` + private key | `npx @fluidwallet/fadp-cli` | FADP identity / signing |

## Agent skills

If you ran `npx @fluidwallet/fadp-cli` (Mode 2) and installed skills, the agent will find them in `./agents/`. Option 4 in the agent menu runs the `price` skill directly.

## Related

- [`@fluidwallet/fadp-cli`](https://www.npmjs.com/package/@fluidwallet/fadp-cli) — setup CLI
- [`fluid-fadp`](https://www.npmjs.com/package/fluid-fadp) — FADP protocol library
- [`@fluidwallet/fluid-ticker`](https://github.com/fluidbase9/fluid-ticker) — price data
- [FADP protocol spec](https://github.com/fluidbase9/fadp) — open standard

## License

MIT — Fluid Wallet
