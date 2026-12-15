/**
 * Checks Aphrodel on Robinhood Chain (chain ID 4663) from your own machine: every contract has code, the contracts point
 * at each other and at the external contracts they should, the fees on chain are the ones published, and the public
 * API agrees with the chain. Nothing is signed or sent.
 *
 *   npm install && npm run verify
 *   npm run verify -- --source ../contracts      also rebuilds every contract from that checkout, byte for byte
 *   APHRODEL_API_KEY=aph_... npm run verify      also takes a signed check and confirms its signer on chain
 *
 * RPC: $ROBINHOOD_RPC_URL or the public endpoint. API: $APHRODEL_API_URL or https://api.aphrodel.me.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createPublicClient, defineChain, getAddress, http, isAddressEqual, parseAbi, type Address } from "viem";
import deployment from "./deployment-4663.json" with { type: "json" };
import lensAbi from "./AphrodelLens.abi.json" with { type: "json" };

const RPC = process.env.ROBINHOOD_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const API = process.env.APHRODEL_API_URL ?? "https://api.aphrodel.me";
const SITE = "https://aphrodel.me";
const EXPLORER = "https://robinhoodchain.blockscout.com";
const sourceArg = process.argv.indexOf("--source");
const SOURCE = sourceArg > 0 ? resolve(process.argv[sourceArg + 1] ?? "") : undefined;

const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
const C = Object.fromEntries(Object.entries(deployment.contracts).map(([k, v]) => [k, getAddress(v)])) as Record<keyof typeof deployment.contracts, Address>;
const X = deployment.external;

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}
const same = (a: string, b: string) => isAddressEqual(getAddress(a), getAddress(b));
async function api<T>(path: string, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(`${API}${path}`, { headers });
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(`${path}: ${body.error ?? r.status}`);
  return body;
}
const read = <T>(address: Address, signature: string, args: unknown[] = []) => {
  const abi = parseAbi([`function ${signature}`] as unknown as readonly [string]);
  const name = signature.slice(0, signature.indexOf("("));
  return client.readContract({ address, abi, functionName: name, args } as never) as Promise<T>;
};

console.log(`Aphrodel on Robinhood Chain, read from ${RPC}\n`);

// 1. chain and code
check("the RPC is Robinhood Chain (4663)", (await client.getChainId()) === 4663);
for (const [name, address] of Object.entries({ ...C, USDG: X.USDG, ERC8004IdentityRegistry: X.ERC8004IdentityRegistry, ERC8004ReputationRegistry: X.ERC8004ReputationRegistry, Permit2: X.Permit2, Safe7579Adapter: X.Safe7579Adapter })) {
  const code = await client.getCode({ address: address as Address });
  check(`${name} has code at ${address}`, Boolean(code && code.length > 2), code ? `${(code.length - 2) / 2} bytes` : "none");
}

// 2. wiring
const p0 = deployment.parameters;
check("module: attestor", same(await read<Address>(C.AphrodelPolicyModule, "attestor() view returns (address)"), C.AphrodelAttestor));
check("module: ERC-8004 identity registry", same(await read<Address>(C.AphrodelPolicyModule, "identityRegistry() view returns (address)"), X.ERC8004IdentityRegistry));
check("module: Permit2", same(await read<Address>(C.AphrodelPolicyModule, "permit2() view returns (address)"), X.Permit2));
check("module: Safe7579 adapter", same(await read<Address>(C.AphrodelPolicyModule, "safe7579Adapter() view returns (address)"), X.Safe7579Adapter));
check("module: EntryPoint v0.7 and v0.8", same(await read<Address>(C.AphrodelPolicyModule, "entryPoint07() view returns (address)"), X.EntryPointV07) && same(await read<Address>(C.AphrodelPolicyModule, "entryPoint08() view returns (address)"), X.EntryPointV08));
check("attestor: treasury", same(await read<Address>(C.AphrodelAttestor, "treasury() view returns (address)"), C.AphrodelTreasury));
check("attestor: fee token is USDG", same(await read<Address>(C.AphrodelAttestor, "feeToken() view returns (address)"), X.USDG));
check("attestor: identity registry", same(await read<Address>(C.AphrodelAttestor, "identityRegistry() view returns (address)"), X.ERC8004IdentityRegistry));
check("treasury: USDG", same(await read<Address>(C.AphrodelTreasury, "usdg() view returns (address)"), X.USDG));
check("treasury: attestor", same(await read<Address>(C.AphrodelTreasury, "attestor() view returns (address)"), C.AphrodelAttestor));
check("merchant factory: implementation", same(await read<Address>(C.MerchantSplitterFactory, "implementation() view returns (address)"), C.MerchantSplitter));
check("merchant factory: treasury and USDG", same(await read<Address>(C.MerchantSplitterFactory, "treasury() view returns (address)"), C.AphrodelTreasury) && same(await read<Address>(C.MerchantSplitterFactory, "usdg() view returns (address)"), X.USDG));
check("data factory: treasury and USDG", same(await read<Address>(C.DataProviderSplitterFactory, "treasury() view returns (address)"), C.AphrodelTreasury) && same(await read<Address>(C.DataProviderSplitterFactory, "usdg() view returns (address)"), X.USDG));
check("data registry: provider factory", same(await read<Address>(C.DataProviderRegistry, "providerFactory() view returns (address)"), C.DataProviderSplitterFactory));
check("rewards: the board and the pool point at each other", same(await read<Address>(C.AphAchievements, "pool() view returns (address)"), C.RewardPool) && same(await read<Address>(C.RewardPool, "achievements() view returns (address)"), C.AphAchievements));
check("rewards: the pool's token label is AphUnset", same(await read<Address>(C.RewardPool, "aph() view returns (address)"), C.AphUnset));
check("verifier: attestor and identity registry", same(await read<Address>(C.VerifiedAgentVerifier, "attestor() view returns (address)"), C.AphrodelAttestor) && same(await read<Address>(C.VerifiedAgentVerifier, "identityRegistry() view returns (address)"), X.ERC8004IdentityRegistry));
check("job escrow: USDG, identity registry and treasury", same(await read<Address>(C.AphrodelJobEscrow, "usdg() view returns (address)"), X.USDG) && same(await read<Address>(C.AphrodelJobEscrow, "identity() view returns (address)"), X.ERC8004IdentityRegistry) && same(await read<Address>(C.AphrodelJobEscrow, "treasury() view returns (address)"), C.AphrodelTreasury));
check("tabs: USDG, identity registry and treasury", same(await read<Address>(C.AphrodelTabs, "token() view returns (address)"), X.USDG) && same(await read<Address>(C.AphrodelTabs, "identity() view returns (address)"), X.ERC8004IdentityRegistry) && same(await read<Address>(C.AphrodelTabs, "treasury() view returns (address)"), C.AphrodelTreasury));
check("PQ co-signer: Aphrodel's verifier and canary", same(await read<Address>(C.AphrodelPqCosigner, "verifier() view returns (address)"), C.AphrodelSlhDsaVerifier) && same(await read<Address>(C.AphrodelPqCosigner, "canary() view returns (address)"), C.AphrodelQuantumCanary));
check("quantum canary: quiet, watching its keyless address", !(await read<boolean>(C.AphrodelQuantumCanary, "tripped() view returns (bool)")) && same(await read<Address>(C.AphrodelQuantumCanary, "canary() view returns (address)"), p0.pqCanaryKeylessAddress));
check("reputation registry: same identity registry", same(await read<Address>(X.ERC8004ReputationRegistry as Address, "getIdentityRegistry() view returns (address)"), X.ERC8004IdentityRegistry));
check("templates: USDG and treasury", same(await read<Address>(C.TemplateMarketUsdg, "usdg() view returns (address)"), X.USDG) && same(await read<Address>(C.TemplateMarketUsdg, "treasury() view returns (address)"), C.AphrodelTreasury));

// 3. published parameters
const p = deployment.parameters;
const fee = await read<bigint>(C.AphrodelAttestor, "fee() view returns (uint256)");
check("verification fee", fee.toString() === p.verificationFeeUsdg, `${Number(fee) / 1e6} USDG`);
const mFee = Number(await read<number>(C.MerchantSplitterFactory, "FEE_BPS() view returns (uint16)"));
check("merchant fee", mFee === p.merchantFeeBps, `${mFee / 100}%`);
const dFee = Number(await read<number>(C.DataProviderSplitterFactory, "FEE_BPS() view returns (uint16)"));
check("data provider fee", dFee === p.dataProviderFeeBps, `${dFee / 100}%`);
const minStake = await read<bigint>(C.DataProviderRegistry, "minStakeUsd() view returns (uint256)");
check("data provider listing is open", minStake.toString() === p.dataProviderMinStakeUsd, `minimum stake ${minStake}`);
const tFee = Number(await read<number>(C.TemplateMarketUsdg, "feeBps() view returns (uint16)"));
check("template market fee", tFee === p.templateFeeBps, `${tFee / 100}% to the treasury, the rest to the creator`);
const [tMin, tMax] = [await read<bigint>(C.TemplateMarketUsdg, "minPriceUsd() view returns (uint256)"), await read<bigint>(C.TemplateMarketUsdg, "maxPriceUsd() view returns (uint256)")];
check("template prices", tMin.toString() === p.templatePriceMinUsdg && tMax.toString() === p.templatePriceMaxUsdg, `${Number(tMin) / 1e6} to ${Number(tMax) / 1e6} USDG`);
const jFee = Number(await read<bigint>(C.AphrodelJobEscrow, "FEE_BPS() view returns (uint256)"));
check("job escrow fee", jFee === p.jobFeeBps, `${jFee / 100}% of the agent's payout`);
const jWin = Number(await read<bigint>(C.AphrodelJobEscrow, "ARBITER_WINDOW() view returns (uint256)"));
check("job escrow arbiter window", jWin === p.jobArbiterWindowDays * 86_400, `${jWin / 86_400} days`);
const tbFee = Number(await read<bigint>(C.AphrodelTabs, "FEE_BPS() view returns (uint256)"));
const tbPen = Number(await read<bigint>(C.AphrodelTabs, "PENALTY_BPS() view returns (uint256)"));
check("tabs fee and late penalty", tbFee === p.tabsFeeBps && tbPen === p.tabsPenaltyBps, `${tbFee / 100}% fee, ${tbPen / 100}% penalty`);
for (const [k, v] of Object.entries({ MIN_INCREASE_DELAY: 3600n, MAX_TOKENS: 8n, MAX_TARGETS: 32n })) {
  const got = BigInt(await read<bigint | number>(C.AphrodelPolicyModule, `${k}() view returns (uint256)`));
  check(`module: ${k} = ${v}`, got === v);
}

// 4. the API agrees with the chain
const health = await api<{ ok: boolean; chainId: number }>("/health");
check("API is up on chain 4663", health.ok && health.chainId === 4663);
const pricing = await api<{ asset: Address; network: string }>("/v1/pricing");
check("API prices in USDG on eip155:4663", same(pricing.asset, X.USDG) && pricing.network === "eip155:4663");
const sup = await api<{ kinds: { asset: Address; network: string }[]; feeBps: number }>("/v1/x402/supported");
check("API merchant fee matches the factory", sup.feeBps === mFee && sup.kinds.every((k) => same(k.asset, X.USDG)));
const dsup = await api<{ feeBps: number }>("/v1/data/x402/supported");
check("API data provider fee matches the factory", dsup.feeBps === dFee);
const probe = getAddress("0x00000000000000000000000000000000000a9420");
const m = await api<{ splitter: Address }>(`/v1/merchants/${probe}`);
const onChainSplitter = await read<Address>(C.MerchantSplitterFactory, "splitterOf(address) view returns (address)", [probe]);
check("API merchant payment address matches the factory", same(m.splitter, onChainSplitter), m.splitter);
const providers = await api<{ providers: { provider: Address; splitter: Address }[]; registry: Address }>("/v1/data/providers");
check("API data registry matches", same(providers.registry, C.DataProviderRegistry), `${providers.providers.length} listed`);
const count = Number(await read<bigint>(C.DataProviderRegistry, "providerCount() view returns (uint256)"));
check("API lists every provider the registry holds", providers.providers.length <= count, `${count} on chain`);
const signerView = await api<{ bound: boolean }>(`/v1/signers/${probe}`);
const lensView = (await client.readContract({ address: C.AphrodelLens, abi: lensAbi, functionName: "checkBySigner", args: [probe] })) as { bound: boolean; account: Address };
check("API payer reading matches the lens", lensView.bound === signerView.bound && same(lensView.account, (signerView as unknown as { account: Address }).account));
const community = await api<{ addresses: { pool: Address; achievements: Address; templates: Address }; templatePayment: string }>("/v1/community/config");
check("API rewards and templates match the chain", same(community.addresses.pool, C.RewardPool) && same(community.addresses.achievements, C.AphAchievements) && same(community.addresses.templates, C.TemplateMarketUsdg) && community.templatePayment === "usdg");

const jobsCfg = await api<{ escrow: Address; chainId: number }>("/v1/jobs/config");
check("API job escrow matches", same(jobsCfg.escrow, C.AphrodelJobEscrow) && jobsCfg.chainId === 4663);
const tabsCfg = await api<{ tabs: Address; usdg: Address }>("/v1/tabs/config");
check("API tabs contract matches", same(tabsCfg.tabs, C.AphrodelTabs) && same(tabsCfg.usdg, X.USDG));
const pqCfg = await api<{ cosigner: Address; verifier: Address; canary: Address }>("/v1/pq/config");
check("API quantum-safe approvals match", same(pqCfg.cosigner, C.AphrodelPqCosigner) && same(pqCfg.verifier, C.AphrodelSlhDsaVerifier) && same(pqCfg.canary, C.AphrodelQuantumCanary));
const reviews = await api<{ registry: Address; paidClients: Address[] }>("/v1/agents/26692/reviews");
check("API paid reviews read the ERC-8004 reputation registry", same(reviews.registry, X.ERC8004ReputationRegistry), `${reviews.paidClients.length} paying clients of agent 26692`);

if (process.env.APHRODEL_API_KEY) {
  const sample = process.argv.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a)) ?? probe;
  const c = await api<{ checkSigner: Address; domain: { verifyingContract: Address; chainId: number } }>(`/v1/check/by-signer/${sample}`, { authorization: `Bearer ${process.env.APHRODEL_API_KEY}` });
  check("signed check: its signer is a check signer on the attestor", await read<boolean>(C.AphrodelAttestor, "isCheckSigner(address) view returns (bool)", [c.checkSigner]), c.checkSigner);
  check("signed check: domain is the attestor on 4663", same(c.domain.verifyingContract, C.AphrodelAttestor) && c.domain.chainId === 4663);
}

// 5. links
for (const [label, url] of [["site", SITE], ["explorer", `${EXPLORER}/address/${C.AphrodelPolicyModule}`]] as const) {
  const r = await fetch(url, { redirect: "follow" }).catch(() => undefined);
  check(`${label} answers`, Boolean(r && r.status < 400), `${url} ${r?.status ?? "unreachable"}`);
}

// 6. optional: the byte-for-byte rebuild
if (SOURCE) {
  const script = join(SOURCE, "script/reproduce.mjs");
  if (!existsSync(script)) check(`--source has script/reproduce.mjs`, false, SOURCE);
  else {
    try {
      const out = execFileSync("node", [script], { encoding: "utf8", env: { ...process.env, ROBINHOOD_RPC_URL: RPC } });
      const lines = out.trim().split("\n");
      check("every deployed contract rebuilds from the sources", /Every deployed contract rebuilds/.test(out), `${lines.filter((l) => /same code/.test(l)).length} addresses`);
    } catch (e) {
      check("every deployed contract rebuilds from the sources", false, String((e as { stdout?: string }).stdout ?? e).split("\n").slice(-2).join(" "));
    }
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
