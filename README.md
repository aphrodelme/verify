# Aphrodel verify

Checks [Aphrodel](https://aphrodel.me) on Robinhood Chain (chain ID 4663) from your own machine, with your own RPC if you
like. Nothing is signed or sent.

```bash
git clone https://github.com/Aphrodelme/verify && cd verify
npm install
npm run verify
```

What it checks:

1. **Code.** Every Aphrodel contract, and USDG, the ERC-8004 identity and reputation registries, Permit2 and the
   Safe7579 adapter, has code at its published address.
2. **Wiring.** The policy module points at the attestor, the identity registry, Permit2, the Safe7579 adapter and both
   EntryPoints; the attestor at the treasury and USDG; each payment address factory at its implementation, the treasury
   and USDG; the data registry at its factory; the Achievement Board and its Reward Pool at each other; the agent
   verifier at the attestor and the identity registry; the template market at USDG and the treasury; the job escrow and
   the tabs contract at USDG, the identity registry and the treasury; the reputation registry at the same identity registry; the quantum-safe co-signer at Aphrodel's SLH-DSA verifier and
   quantum canary, and the canary quiet.
3. **Parameters.** The verification fee (5 USDG), the merchant fee (0.2%), the data provider fee (1%), open provider
   listing, the template market's fee (20%) and price range (1 to 1,000 USDG), the job escrow's fee (0.2%) and arbiter
   window (14 days), the tabs fee (0.2%) and late penalty (1%), and the module's limits (1 hour minimum increase delay,
   8 tokens, 32 targets).
4. **The API agrees with the chain.** Prices in USDG on `eip155:4663`, the facilitator fees, a merchant payment address
   against the factory, the provider list against the registry, a payer reading against `AphrodelLens`, and the rewards
   and template addresses, the job escrow and tabs contracts, the reputation registry and the quantum-safe contracts the API serves.
5. **Links.** aphrodel.me and the explorer answer.

```
ok    AphrodelPolicyModule has code at 0x3F496403EDa144Bc6506cbf95c763F2cc6FE577A  (15615 bytes)
ok    module: attestor
ok    verification fee  (5 USDG)
ok    API merchant payment address matches the factory  (0x68C57372cAE65E1155dD53D1233E356a55067774)
...
75 passed, 0 failed
```

## Check a payer

A merchant holding a signed check, or only a paying address, can check it without cloning anything:

```bash
npx github:Aphrodelme/verify ./check.json     # a signed check saved from /v1/check (or - for stdin)
npx github:Aphrodelme/verify 0xPAYING_ADDRESS  # the payer's reading from AphrodelLens, free
```

A signed check passes when its EIP-712 signature recovers to a check signer `AphrodelAttestor` lists, under the domain
"Aphrodel Check" on chain 4663 (the domain written in the file is never used), and it is still valid. A paying address
passes when it is an active agent signer that does not own its account and has a USDG cap. Add `--json` for machine
output and `--rpc <url>` for your own RPC. The exit code is 0 for a pass, 1 for a fail and 2 for input it cannot read.

## More

- `npm run verify -- --source ../contracts` also rebuilds every deployed contract from a checkout of
  [Aphrodelme/contracts](https://github.com/Aphrodelme/contracts) and compares it with the chain, byte for byte.
- `APHRODEL_API_KEY=aph_... npm run verify -- 0xPAYING_ADDRESS` also takes a signed payer check and confirms its signer
  is a check signer on `AphrodelAttestor`.
- `ROBINHOOD_RPC_URL` and `APHRODEL_API_URL` point it elsewhere.

## License

MIT
