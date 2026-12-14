#!/usr/bin/env node
/**
 * Verifies an Aphrodel payer check on your own machine, or reads a payer straight from the chain. Nothing is signed or sent.
 *
 *   npx github:Aphrodelme/verify ./check.json     a signed check saved from the Aphrodel API (or - to read stdin)
 *   npx github:Aphrodelme/verify 0xPAYER          the payer's on-chain reading from AphrodelLens, free
 *
 * A signed check passes when its EIP-712 signature recovers to an address AphrodelAttestor lists as a check signer, under
 * the domain "Aphrodel Check" bound to chain 4663 and the attestor (the domain in the file is never trusted), and it is
 * still inside its validity window. Exit code 0 when it passes, 1 when it does not, 2 when the input cannot be read.
 *
 * Options: --rpc <url> (or $ROBINHOOD_RPC_URL), --json for machine-readable output.
 */
import { readFileSync } from "node:fs";
import { createPublicClient, defineChain, getAddress, http, isAddress, parseAbi, recoverTypedDataAddress } from "viem";
import deployment from "../src/deployment-4663.json" with { type: "json" };
import lensAbi from "../src/AphrodelLens.abi.json" with { type: "json" };

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const asJson = args.includes("--json");
if (asJson) args.splice(args.indexOf("--json"), 1);
const RPC = flag("--rpc") ?? process.env.ROBINHOOD_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const input = args[0];

const ATTESTOR = getAddress(deployment.contracts.AphrodelAttestor);
const LENS = getAddress(deployment.contracts.AphrodelLens);
const USDG = getAddress(deployment.external.USDG);
const STATUS = ["none", "active", "paused", "revoked", "expired"];

const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });

const TOKEN_VIEW = [
  { name: "token", type: "address" },
  { name: "perTx", type: "uint128" },
  { name: "perDay", type: "uint128" },
  { name: "floatMax", type: "uint128" },
  { name: "spentToday", type: "uint256" },
];
const V1 = [
  ["signer", "address"], ["account", "address"], ["agentId", "uint256"], ["sessionEpoch", "uint64"], ["sessionCreatedAt", "uint64"],
  ["owner", "address"], ["bound", "bool"], ["installed", "bool"], ["status", "uint8"], ["accountKind", "uint8"],
  ["signerIsAccountOwner", "bool"], ["otherAccountModules", "bool"], ["signerHasCode", "bool"], ["paidAt", "uint64"],
  ["policyHash", "bytes32"], ["caps", "TokenView[]"], ["targetsHash", "bytes32"], ["policyValidUntil", "uint64"],
  ["increaseDelay", "uint32"], ["pendingHash", "bytes32"], ["pendingReadyAt", "uint64"], ["validFor", "uint64"],
  ["verified", "bool"], ["probedAt", "uint64"], ["endpointsLive", "bool"], ["registrationValid", "bool"],
  ["domainVerified", "bool"], ["issuedAt", "uint64"], ["validUntil", "uint64"], ["blockNumber", "uint64"],
].map(([name, type]) => ({ name, type }));
const V2_EXTRA = [["stakeActive", "uint128"], ["stakeLeaving", "uint128"], ["stakeLeavingAt", "uint64"], ["stakeLockedUntil", "uint64"], ["stakedBy", "address"]].map(([name, type]) => ({ name, type }));
const typesFor = (version) => ({ TokenView: TOKEN_VIEW, CheckResult: version === "2" ? [...V1, ...V2_EXTRA] : V1 });

const BIG = new Set(["uint256", "uint128", "uint64"]);
const SMALL = new Set(["uint8", "uint32"]);
function parseResult(raw, version) {
  const out = {};
  for (const { name, type } of typesFor(version).CheckResult) {
    const v = raw[name];
    if (v === undefined) throw new Error(`the check has no ${name}`);
    if (name === "caps") {
      out.caps = v.map((c) => ({ token: getAddress(c.token), perTx: BigInt(c.perTx), perDay: BigInt(c.perDay), floatMax: BigInt(c.floatMax), spentToday: BigInt(c.spentToday) }));
    } else if (BIG.has(type)) out[name] = BigInt(v);
    else if (SMALL.has(type)) out[name] = Number(v);
    else out[name] = v;
  }
  return out;
}

const day = (s) => (s > 0n ? new Date(Number(s) * 1000).toISOString().replace(".000Z", "Z") : "none");
const usd = (v) => `${(Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDG`;
function print(report) {
  if (asJson) {
    console.log(JSON.stringify(report, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    return;
  }
  console.log(`${report.ok ? "PASS" : "FAIL"}  ${report.title}`);
  for (const r of report.reasons) console.log(`      ${r}`);
  for (const [k, v] of Object.entries(report.facts)) console.log(`      ${k.padEnd(18)} ${v}`);
}
function describe(r) {
  const usdg = r.caps.find((c) => c.token === USDG);
  return {
    payer: getAddress(r.signer),
    account: getAddress(r.account),
    agent: r.agentId > 0n ? `#${r.agentId}` : "none",
    session: STATUS[r.status] ?? "none",
    verified: r.verified ? "yes" : "no",
    "endpoints live": r.endpointsLive ? "yes" : "no",
    "domain verified": r.domainVerified ? "yes" : "no",
    "USDG cap": usdg ? `${usd(usdg.perTx)} per payment, ${usd(usdg.perDay)} a day, float ${usd(usdg.floatMax)}` : "none",
  };
}

async function checkFile(path) {
  let res;
  try {
    res = JSON.parse(path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`Cannot read a check from ${path}: ${e.message}`);
    process.exit(2);
  }
  const reasons = [];
  const version = String(res?.domain?.version ?? "");
  if (!["1", "2"].includes(version)) {
    print({ ok: false, title: "signed check", reasons: ["unsupported check version"], facts: {} });
    process.exit(1);
  }
  let result;
  try {
    const hasV2 = V2_EXTRA.map((f) => f.name in (res.result ?? {}));
    if (version === "2" ? !hasV2.every(Boolean) : hasV2.some(Boolean)) throw new Error("result fields disagree with the check version");
    result = parseResult(res.result ?? {}, version);
  } catch (e) {
    print({ ok: false, title: "signed check", reasons: [e.message], facts: {} });
    process.exit(1);
  }
  const chainId = await client.getChainId();
  if (chainId !== 4663) reasons.push(`the RPC answers for chain ${chainId}, not Robinhood Chain (4663)`);
  const domain = { name: "Aphrodel Check", version, chainId: 4663, verifyingContract: ATTESTOR };
  let recovered;
  try {
    recovered = await recoverTypedDataAddress({ domain, types: typesFor(version), primaryType: "CheckResult", message: result, signature: res.signature });
  } catch {
    reasons.push("the signature cannot be recovered");
  }
  if (recovered) {
    const active = await client.readContract({ address: ATTESTOR, abi: parseAbi(["function isCheckSigner(address) view returns (bool)"]), functionName: "isCheckSigner", args: [recovered] });
    if (!active) reasons.push(`the check was signed by ${recovered}, which AphrodelAttestor does not list as a check signer`);
  }
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (result.validUntil < now) reasons.push(`the check expired at ${day(result.validUntil)}`);
  print({
    ok: reasons.length === 0,
    title: `signed check (version ${version})`,
    reasons,
    facts: { "signed by": recovered ?? "unknown", "issued": day(result.issuedAt), "valid until": day(result.validUntil), "at block": result.blockNumber.toString(), ...describe(result) },
  });
  process.exit(reasons.length === 0 ? 0 : 1);
}

async function checkPayer(address) {
  const v = await client.readContract({ address: LENS, abi: lensAbi, functionName: "checkBySigner", args: [getAddress(address)] });
  const now = BigInt(Math.floor(Date.now() / 1000));
  const r = {
    ...v,
    endpointsLive: v.attestation.endpointsLive && v.attestation.expiresAt > now,
    domainVerified: v.attestation.domainVerified && v.attestation.expiresAt > now,
    caps: v.caps.map((c) => ({ ...c, token: getAddress(c.token) })),
  };
  // the payer gate's default rules (SDK payerGate): an active, bounded agent signer with a USDG cap
  const reasons = [];
  if (!r.bound) reasons.push("not an Aphrodel agent signer");
  else if (!r.installed) reasons.push("the account does not have the Aphrodel policy module installed");
  else if (r.status !== 1) reasons.push(`the session is ${STATUS[r.status] ?? "none"}`);
  if (r.bound && r.signerIsAccountOwner) reasons.push("the signer also owns its account, so its caps do not bind it");
  if (r.bound && !r.caps.some((c) => c.token === USDG)) reasons.push("the policy sets no USDG cap");
  print({ ok: reasons.length === 0, title: `payer reading from AphrodelLens ${LENS}`, reasons, facts: describe(r) });
  process.exit(reasons.length === 0 ? 0 : 1);
}

if (!input || input === "--help" || input === "-h") {
  console.log("Usage: npx github:Aphrodelme/verify <check.json | - | 0xPAYER> [--rpc <url>] [--json]");
  process.exit(input ? 0 : 2);
}
try {
  if (isAddress(input)) await checkPayer(input);
  else await checkFile(input);
} catch (e) {
  console.error(`Could not finish: ${e.shortMessage ?? e.message}`);
  process.exit(2);
}
