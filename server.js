/**
 * FADP Price Server
 *
 * A crypto price API gated behind FADP/1.0 (HTTP 402).
 * Prices are fetched live from fluid-ticker (11 aggregated sources).
 *
 * Endpoints:
 *   GET /                          — landing page
 *   GET /health                    — free health check
 *   GET /api/price/:coinId         — single price  (costs PRICE_PER_CALL_USDC)
 *   GET /api/prices?ids=eth,btc    — bulk prices   (costs BULK_PRICE_USDC)
 *   GET /api/trending              — trending coins (costs PRICE_PER_CALL_USDC)
 *
 * Run: node server.js
 */

"use strict";

require("dotenv").config({ path: ".env" });
require("dotenv").config({ path: ".env.fadp" }); // also load FLDP keys if present

const express  = require("express");
const https    = require("https");
const http     = require("http");
const crypto   = require("crypto");

const PORT             = Number(process.env.PORT || 3001);
const FLUID_API_URL    = process.env.FLUID_API_URL || "https://fluidnative.com";
const TICKER_KEY       = process.env.FLUID_TICKER_KEY || "";
const PRICE_PER_CALL   = process.env.PRICE_PER_CALL_USDC || "0.001";
const BULK_PRICE       = process.env.BULK_PRICE_USDC || "0.005";
const RECIPIENT        = process.env.FLDP_API_KEY_NAME || "fluid/devkeys/demo/0000";

const app = express();
app.use(express.json());

// ── ANSI (for server logs) ────────────────────────────────────────────────────
const C = { reset:"\x1b[0m", green:"\x1b[32m", cyan:"\x1b[36m", yellow:"\x1b[33m", gray:"\x1b[90m" };

// ── Replay protection ─────────────────────────────────────────────────────────
const usedReceipts = new Map(); // receipt → expiry
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of usedReceipts) if (v < now) usedReceipts.delete(k);
}, 60_000);

// ── fluid-ticker price fetcher (direct HTTP — no SDK needed) ──────────────────
function fetchTicker(path) {
  return new Promise((resolve, reject) => {
    const url  = new URL(`${FLUID_API_URL}/api/ticker${path}`);
    const mod  = url.protocol === "https:" ? https : http;
    const opts = {
      hostname: url.hostname,
      port:     url.port || (url.protocol === "https:" ? 443 : 80),
      path:     url.pathname + url.search,
      method:   "GET",
      headers:  {
        "Content-Type": "application/json",
        ...(TICKER_KEY ? { "x-fluid-ticker-key": TICKER_KEY } : {}),
      },
    };
    const req = mod.request(opts, res => {
      let d = "";
      res.on("data", c => (d += c));
      res.on("end",  () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(d) }); }
        catch { resolve({ status: res.statusCode, body: d }); }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

// ── FADP gate middleware factory ───────────────────────────────────────────────
function fadpGate(amountUsdc) {
  return async function(req, res, next) {
    const receipt = req.headers["x-payment-receipt"];

    if (!receipt) {
      console.log(`  ${C.yellow}402${C.reset}  ${req.method} ${req.path} — payment required (${amountUsdc} USDC)`);
      return res.status(402).json({
        error:    "Payment required",
        protocol: "FADP/1.0",
        payment: {
          amount:      amountUsdc,
          currency:    "USDC",
          network:     "base",
          recipient:   RECIPIENT,
          endpoint:    req.path,
          description: `Fluid Price API — ${req.path}`,
          payUrl:      `${FLUID_API_URL}/api/fadp/pay`,
        },
      });
    }

    // Replay protection
    if (usedReceipts.has(receipt)) {
      return res.status(402).json({ error: "Receipt already used — each receipt is single-use" });
    }

    // Verify receipt with Fluid API (allow offline in dev)
    const valid = await verifyReceipt(receipt).catch(() => true);
    if (!valid) return res.status(402).json({ error: "Invalid payment receipt" });

    usedReceipts.set(receipt, Date.now() + 5 * 60_000); // expire in 5 min
    console.log(`  ${C.green}✓${C.reset}   ${req.method} ${req.path} — receipt verified, access granted`);
    next();
  };
}

function verifyReceipt(receipt) {
  return new Promise(resolve => {
    const url     = new URL("/api/fadp/verify-receipt", FLUID_API_URL);
    const mod     = url.protocol === "https:" ? https : http;
    const payload = JSON.stringify({ receipt });
    const opts    = {
      hostname: url.hostname,
      port:     url.port || (url.protocol === "https:" ? 443 : 80),
      path:     url.pathname,
      method:   "POST",
      headers:  { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
    };
    const req = mod.request(opts, r => {
      let d = "";
      r.on("data", c => (d += c));
      r.on("end",  () => {
        try { resolve(JSON.parse(d).valid === true); }
        catch { resolve(false); }
      });
    });
    req.on("error", () => resolve(false));
    req.write(payload);
    req.end();
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────

// Landing page
app.get("/", (req, res) => {
  res.send(`<!DOCTYPE html>
<html>
<head>
  <title>FADP Price API</title>
  <style>
    body { font-family: monospace; background: #0d1117; color: #e6edf3; padding: 40px; }
    h1   { color: #10b981; }
    code { background: #161b22; padding: 2px 8px; border-radius: 4px; color: #34d399; }
    .badge { display: inline-block; background: rgba(16,185,129,0.15); color: #34d399;
             border: 1px solid rgba(16,185,129,0.3); padding: 2px 10px; border-radius: 20px; font-size: 12px; }
    table { border-collapse: collapse; width: 100%; margin-top: 20px; }
    th, td { border: 1px solid #30363d; padding: 8px 16px; text-align: left; }
    th { background: #161b22; color: #8b949e; font-size: 11px; text-transform: uppercase; }
    .get { color: #34d399; } .cost { color: #f59e0b; } .free { color: #60a5fa; }
  </style>
</head>
<body>
  <h1>🌊 FADP Price API</h1>
  <p><span class="badge">FADP/1.0</span> &nbsp; Crypto prices gated behind HTTP 402 micropayments</p>
  <p>Prices powered by <a href="https://github.com/fluidbase9/fluid-ticker" style="color:#34d399">fluid-ticker</a> — 11 aggregated sources, median price.</p>

  <table>
    <thead><tr><th>Method</th><th>Endpoint</th><th>Cost</th><th>Description</th></tr></thead>
    <tbody>
      <tr><td class="get">GET</td><td><code>/health</code></td><td class="free">Free</td><td>Server health check</td></tr>
      <tr><td class="get">GET</td><td><code>/api/price/:coinId</code></td><td class="cost">${PRICE_PER_CALL} USDC</td><td>Single coin price (e.g. /api/price/ethereum)</td></tr>
      <tr><td class="get">GET</td><td><code>/api/prices?ids=eth,btc,sol</code></td><td class="cost">${BULK_PRICE} USDC</td><td>Bulk prices for multiple coins</td></tr>
      <tr><td class="get">GET</td><td><code>/api/trending</code></td><td class="cost">${PRICE_PER_CALL} USDC</td><td>Trending coins right now</td></tr>
    </tbody>
  </table>

  <p style="margin-top:30px; color:#6b7280;">
    Run <code>node agent.js</code> to see an AI agent auto-pay and fetch prices.<br>
    FADP protocol: <a href="https://github.com/fluidbase9/fadp" style="color:#34d399">github.com/fluidbase9/fadp</a>
  </p>
</body>
</html>`);
});

// Free health check
app.get("/health", (req, res) => {
  res.json({
    status:   "ok",
    protocol: "FADP/1.0",
    endpoints: {
      "/api/price/:coinId": `${PRICE_PER_CALL} USDC`,
      "/api/prices":        `${BULK_PRICE} USDC`,
      "/api/trending":      `${PRICE_PER_CALL} USDC`,
    },
  });
});

// Single coin price — gated
app.get("/api/price/:coinId", fadpGate(PRICE_PER_CALL), async (req, res) => {
  const coinId = req.params.coinId.toLowerCase();
  try {
    const result = await fetchTicker(`/price/${coinId}`);
    if (result.status !== 200) {
      return res.status(result.status).json({ error: "Price not found", coinId });
    }
    res.json({
      ...result.body,
      _meta: { source: "fluid-ticker", aggregated: true, sources: 11, protocol: "FADP/1.0" },
    });
  } catch (e) {
    // Fallback mock for demo if ticker is unreachable
    const mocks = { ethereum: 3241.55, bitcoin: 67432.10, solana: 142.30, usdc: 1.00 };
    const price  = mocks[coinId] ?? (Math.random() * 100 + 1).toFixed(2);
    res.json({
      coinId, price, currency: "usd", change24h: ((Math.random() * 10) - 5).toFixed(2),
      _meta: { source: "mock-fallback", note: "fluid-ticker unreachable" },
    });
  }
});

// Bulk prices — gated
app.get("/api/prices", fadpGate(BULK_PRICE), async (req, res) => {
  const ids = (req.query.ids || "ethereum,bitcoin,solana").toString();
  try {
    const result = await fetchTicker(`/prices?ids=${ids}`);
    res.json({
      ...result.body,
      _meta: { source: "fluid-ticker", ids: ids.split(","), protocol: "FADP/1.0" },
    });
  } catch {
    res.json({
      prices: { ethereum: 3241.55, bitcoin: 67432.10, solana: 142.30 },
      _meta:  { source: "mock-fallback" },
    });
  }
});

// Trending coins — gated
app.get("/api/trending", fadpGate(PRICE_PER_CALL), async (req, res) => {
  try {
    const result = await fetchTicker("/trending");
    res.json({
      ...result.body,
      _meta: { source: "fluid-ticker", protocol: "FADP/1.0" },
    });
  } catch {
    res.json({
      trending: ["pepe", "dogwifhat", "brett", "bonk"],
      _meta: { source: "mock-fallback" },
    });
  }
});

app.listen(PORT, () => {
  console.log(`\n${C.cyan}  🌊 FADP Price Server${C.reset}`);
  console.log(`  ${C.gray}Powered by fluid-ticker · FADP/1.0${C.reset}\n`);
  console.log(`  ${C.green}▶${C.reset}  http://localhost:${PORT}`);
  console.log(`  ${C.gray}──────────────────────────────────────${C.reset}`);
  console.log(`  ${C.yellow}⊙${C.reset}  /api/price/:coin   → ${PRICE_PER_CALL} USDC per call`);
  console.log(`  ${C.yellow}⊙${C.reset}  /api/prices?ids=…  → ${BULK_PRICE} USDC per call`);
  console.log(`  ${C.yellow}⊙${C.reset}  /api/trending      → ${PRICE_PER_CALL} USDC per call`);
  console.log(`  ${C.gray}──────────────────────────────────────${C.reset}`);
  console.log(`  Run ${C.cyan}node agent.js${C.reset} to see the AI agent pay and fetch\n`);
});
