/**
 * FADP Price Agent
 *
 * An interactive AI agent that:
 *  1. Prompts the user to choose a coin / action
 *  2. Shows the FADP payment cost upfront
 *  3. Asks for confirmation before paying
 *  4. Auto-pays via Fluid Wallet (fwag_ key) on confirm
 *  5. Returns the live price from the FADP-gated server
 *
 * Uses agent skills from fluid-wallet-skills (price, balance)
 *
 * Run: node agent.js
 */

"use strict";

require("dotenv").config({ path: ".env" });
require("dotenv").config({ path: ".env.fadp" });

const http     = require("http");
const https    = require("https");
const crypto   = require("crypto");
const readline = require("readline");
const fs       = require("fs");
const path     = require("path");

// ── Config ────────────────────────────────────────────────────────────────────
const SERVER_URL      = `http://localhost:${process.env.PORT || 3001}`;
const FLUID_API_URL   = process.env.FLUID_API_URL || "https://fluidnative.com";
const FLUID_AGENT_KEY = process.env.FLUID_AGENT_KEY || "";
const FLDP_KEY_NAME   = process.env.FLDP_API_KEY_NAME || "";
const FLDP_KEY_JSON   = (() => {
  try { return JSON.parse(process.env.FLDP_API_KEY_PRIVATE_KEY || "null"); }
  catch { return null; }
})();

// ── ANSI ──────────────────────────────────────────────────────────────────────
const C = {
  reset:"\x1b[0m", bold:"\x1b[1m", dim:"\x1b[2m",
  green:"\x1b[32m", cyan:"\x1b[36m", yellow:"\x1b[33m",
  red:"\x1b[31m", gray:"\x1b[90m", white:"\x1b[37m", magenta:"\x1b[35m",
};
const W  = process.stdout.columns || 70;
const hr = () => console.log(C.dim + "─".repeat(W) + C.reset);
const nl = () => console.log();

// ── Readline helpers ──────────────────────────────────────────────────────────
function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(r => rl.question(`  ${C.cyan}?${C.reset}  ${question} `, ans => {
    rl.close(); r(ans.trim());
  }));
}

async function confirm(msg) {
  const ans = await ask(`${msg} ${C.gray}[y/N]${C.reset}`);
  return ans.toLowerCase() === "y" || ans.toLowerCase() === "yes";
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────
function httpGet(urlStr, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request({
      hostname: url.hostname,
      port:     url.port || (url.protocol === "https:" ? 443 : 80),
      path:     url.pathname + url.search,
      method:   "GET",
      headers:  { "Content-Type": "application/json", ...headers },
    }, res => {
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

function httpPost(urlStr, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const url     = new URL(urlStr);
    const mod     = url.protocol === "https:" ? https : http;
    const payload = JSON.stringify(body);
    const req     = mod.request({
      hostname: url.hostname,
      port:     url.port || (url.protocol === "https:" ? 443 : 80),
      path:     url.pathname,
      method:   "POST",
      headers:  {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
        ...headers,
      },
    }, res => {
      let d = "";
      res.on("data", c => (d += c));
      res.on("end",  () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(d) }); }
        catch { resolve({ status: res.statusCode, body: d }); }
      });
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

// ── FADP payment ──────────────────────────────────────────────────────────────
async function payFADP(paymentInfo) {
  // Real payment via fwag_ key → Fluid API
  if (FLUID_AGENT_KEY) {
    console.log(`  ${C.cyan}→${C.reset}  Paying ${C.yellow}${paymentInfo.amount} ${paymentInfo.currency}${C.reset} via Fluid Wallet…`);
    try {
      const res = await httpPost(
        `${FLUID_API_URL}/v1/agents/send`,
        {
          to:     paymentInfo.recipient,
          amount: paymentInfo.amount,
          token:  paymentInfo.currency,
          chain:  paymentInfo.network,
          memo:   `FADP payment: ${paymentInfo.endpoint}`,
        },
        { "X-Agent-Key": FLUID_AGENT_KEY }
      );
      if (res.body && res.body.txHash) {
        console.log(`  ${C.green}✓${C.reset}  Payment sent — txHash: ${C.gray}${res.body.txHash}${C.reset}`);
        return res.body.txHash;
      }
    } catch (e) {
      console.log(`  ${C.yellow}⚠${C.reset}  Fluid API error: ${e.message}`);
    }
  }

  // FLDP EC key signing (alternative auth)
  if (FLDP_KEY_NAME && FLDP_KEY_JSON) {
    const nonce     = crypto.randomBytes(16).toString("hex");
    const timestamp = Date.now().toString();
    const sign      = crypto.createSign("SHA256");
    sign.update(`${nonce}.${timestamp}`);
    sign.end();
    const signature = sign.sign({ key: FLDP_KEY_JSON.privateKey, dsaEncoding: "ieee-p1363" }, "base64");

    try {
      const res = await httpPost(
        `${FLUID_API_URL}/api/fadp/pay`,
        { amount: paymentInfo.amount, currency: paymentInfo.currency, recipient: paymentInfo.recipient, endpoint: paymentInfo.endpoint },
        { "X-FLDP-Key-Name": FLDP_KEY_NAME, "X-FLDP-Signature": signature, "X-FLDP-Nonce": nonce, "X-FLDP-Timestamp": timestamp }
      );
      if (res.body && res.body.receipt) return res.body.receipt;
    } catch {}
  }

  // Demo fallback — mock receipt so the demo works without live keys
  const mockReceipt = `demo_receipt_${crypto.randomBytes(8).toString("hex")}`;
  console.log(`  ${C.gray}ℹ${C.reset}  No live keys — using demo receipt: ${C.gray}${mockReceipt}${C.reset}`);
  return mockReceipt;
}

// ── Skill loader ──────────────────────────────────────────────────────────────
function loadSkill(name) {
  const paths = [
    path.join(__dirname, "agents", name, "index.js"),
    path.join(__dirname, "fluid-wallet-skills", name, "index.js"),
  ];
  for (const p of paths) if (fs.existsSync(p)) return require(p);
  return null;
}

// ── Format price output ───────────────────────────────────────────────────────
function formatPrice(data, coinId) {
  const p = data.price ?? data[coinId]?.usd ?? data.usd ?? "—";
  const ch = data.change24h ?? data[coinId]?.usd_24h_change ?? "";
  const changeStr = ch
    ? (parseFloat(ch) >= 0
        ? `  ${C.green}▲ ${parseFloat(ch).toFixed(2)}%${C.reset}`
        : `  ${C.red}▼ ${Math.abs(parseFloat(ch)).toFixed(2)}%${C.reset}`)
    : "";
  return `${C.bold}${C.white}$${Number(p).toLocaleString("en-US", { minimumFractionDigits: 2 })}${C.reset}${changeStr}`;
}

// ── Main interactive agent ────────────────────────────────────────────────────
async function main() {
  nl();
  console.log(`${C.bold}${C.cyan}  🤖 FADP Price Agent${C.reset}`);
  console.log(`  ${C.gray}Powered by fluid-ticker · FADP/1.0 · Fluid Wallet${C.reset}`);
  hr();
  nl();

  // Check server
  const health = await httpGet(`${SERVER_URL}/health`).catch(() => null);
  if (!health || health.status !== 200) {
    console.log(`  ${C.red}✗${C.reset}  Server not running — start it first: ${C.cyan}node server.js${C.reset}`);
    process.exit(1);
  }
  console.log(`  ${C.green}✓${C.reset}  Server online at ${C.cyan}${SERVER_URL}${C.reset}`);
  nl();

  // Show pricing
  const pricing = health.body.endpoints || {};
  console.log(`  ${C.bold}Endpoint pricing:${C.reset}`);
  for (const [ep, cost] of Object.entries(pricing)) {
    console.log(`    ${C.gray}${ep.padEnd(30)}${C.reset} ${C.yellow}${cost}${C.reset}`);
  }
  nl();

  // Main loop
  while (true) {
    hr();
    console.log(`\n  ${C.bold}What would you like to fetch?${C.reset}\n`);
    console.log(`  ${C.cyan}[1]${C.reset}  Single coin price   (0.001 USDC)`);
    console.log(`  ${C.cyan}[2]${C.reset}  Bulk prices         (0.005 USDC)`);
    console.log(`  ${C.cyan}[3]${C.reset}  Trending coins      (0.001 USDC)`);
    console.log(`  ${C.cyan}[4]${C.reset}  Run price skill     (from fluid-wallet-skills)`);
    console.log(`  ${C.cyan}[q]${C.reset}  Quit\n`);

    const choice = await ask("Choose an option:");

    if (choice === "q" || choice === "quit") {
      console.log(`\n  ${C.gray}Goodbye!${C.reset}\n`);
      break;
    }

    // ── Option 1: Single price ────────────────────────────────────────────────
    if (choice === "1") {
      const coin = await ask(`Which coin? ${C.gray}(e.g. ethereum, bitcoin, solana)${C.reset}`);
      const coinId = coin.toLowerCase() || "ethereum";
      nl();
      console.log(`  Fetching ${C.cyan}${coinId}${C.reset} price…`);
      console.log(`  ${C.yellow}Cost: 0.001 USDC${C.reset}`);
      nl();

      const ok = await confirm("Pay 0.001 USDC to get the price?");
      if (!ok) { console.log(`  ${C.gray}Skipped.${C.reset}`); continue; }

      // Step 1 — call without receipt → expect 402
      const first = await httpGet(`${SERVER_URL}/api/price/${coinId}`).catch(e => {
        console.log(`  ${C.red}✗${C.reset}  Request failed: ${e.message}`);
        return null;
      });

      if (!first) continue;

      if (first.status === 402) {
        const receipt = await payFADP(first.body.payment);
        if (!receipt) continue;

        // Step 2 — retry with receipt
        const second = await httpGet(`${SERVER_URL}/api/price/${coinId}`, { "x-payment-receipt": receipt });
        if (second.status === 200) {
          nl();
          console.log(`  ${C.green}✓${C.reset}  ${C.bold}${coinId.toUpperCase()}${C.reset}  ${formatPrice(second.body, coinId)}`);
          if (second.body._meta) console.log(`  ${C.gray}    source: ${second.body._meta.source} · ${second.body._meta.sources || ""} aggregated feeds${C.reset}`);
        } else {
          console.log(`  ${C.red}✗${C.reset}  Error: ${JSON.stringify(second.body)}`);
        }
      } else if (first.status === 200) {
        console.log(`  ${C.green}✓${C.reset}  ${coinId.toUpperCase()}  ${formatPrice(first.body, coinId)}`);
      }
    }

    // ── Option 2: Bulk prices ─────────────────────────────────────────────────
    else if (choice === "2") {
      const input = await ask(`Which coins? ${C.gray}(comma-separated, e.g. ethereum,bitcoin,solana)${C.reset}`);
      const ids   = (input || "ethereum,bitcoin,solana").replace(/\s/g, "");
      nl();
      console.log(`  Fetching bulk prices for: ${C.cyan}${ids}${C.reset}`);
      console.log(`  ${C.yellow}Cost: 0.005 USDC${C.reset}`);
      nl();

      const ok = await confirm("Pay 0.005 USDC to get bulk prices?");
      if (!ok) { console.log(`  ${C.gray}Skipped.${C.reset}`); continue; }

      const first = await httpGet(`${SERVER_URL}/api/prices?ids=${ids}`);

      if (first.status === 402) {
        const receipt = await payFADP(first.body.payment);
        if (!receipt) continue;

        const second = await httpGet(`${SERVER_URL}/api/prices?ids=${ids}`, { "x-payment-receipt": receipt });
        if (second.status === 200) {
          nl();
          console.log(`  ${C.green}✓${C.reset}  ${C.bold}Prices:${C.reset}`);
          const prices = second.body.prices || second.body;
          for (const [coin, data] of Object.entries(prices)) {
            if (coin === "_meta") continue;
            const p = typeof data === "object" ? data.usd ?? data.price : data;
            console.log(`    ${C.cyan}${coin.padEnd(15)}${C.reset} ${C.bold}$${Number(p).toLocaleString()}${C.reset}`);
          }
        }
      }
    }

    // ── Option 3: Trending ────────────────────────────────────────────────────
    else if (choice === "3") {
      nl();
      console.log(`  Fetching trending coins…`);
      console.log(`  ${C.yellow}Cost: 0.001 USDC${C.reset}`);
      nl();

      const ok = await confirm("Pay 0.001 USDC to get trending coins?");
      if (!ok) { console.log(`  ${C.gray}Skipped.${C.reset}`); continue; }

      const first = await httpGet(`${SERVER_URL}/api/trending`);

      if (first.status === 402) {
        const receipt = await payFADP(first.body.payment);
        if (!receipt) continue;

        const second = await httpGet(`${SERVER_URL}/api/trending`, { "x-payment-receipt": receipt });
        if (second.status === 200) {
          nl();
          console.log(`  ${C.green}✓${C.reset}  ${C.bold}Trending:${C.reset}`);
          const coins = second.body.trending || second.body.coins || [];
          coins.slice(0, 8).forEach((c, i) => {
            const name = typeof c === "string" ? c : c.name || c.id || JSON.stringify(c);
            console.log(`    ${C.gray}${String(i + 1).padStart(2)}.${C.reset}  ${C.cyan}${name}${C.reset}`);
          });
        }
      }
    }

    // ── Option 4: Price skill ─────────────────────────────────────────────────
    else if (choice === "4") {
      const skill = loadSkill("price");
      if (!skill) {
        console.log(`  ${C.yellow}⚠${C.reset}  Price skill not found in ${C.cyan}./agents/price/${C.reset}`);
        console.log(`  ${C.gray}Run ${C.reset}${C.cyan}npx @fluidwallet/fadp-cli${C.reset}${C.gray} (Mode 2) to install skills${C.reset}`);
        continue;
      }
      nl();
      console.log(`  ${C.green}✓${C.reset}  Running ${C.cyan}price${C.reset} skill…`);
      try {
        const result = await skill.run({ apiUrl: FLUID_API_URL, agentKey: FLUID_AGENT_KEY });
        console.log(`\n${C.gray}${JSON.stringify(result, null, 2)}${C.reset}`);
      } catch (e) {
        console.log(`  ${C.red}✗${C.reset}  Skill error: ${e.message}`);
      }
    }

    nl();
  }
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
