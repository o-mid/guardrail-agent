import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { payloadHash, payloadHashMatches } from "./payloadHash.js";

describe("payload hash", () => {
  it("is stable across key order", () => {
    const a = payloadHash({ action: "transfer", amount: "5", to: "0xabc", token: "MOCK_USDC" });
    const b = payloadHash({ token: "MOCK_USDC", to: "0xabc", amount: "5", action: "transfer" });
    assert.equal(a, b);
  });

  it("changes when amount changes", () => {
    const original = { action: "transfer", token: "MOCK_USDC", to: "0xabc", amount: "5" };
    const mutated = { ...original, amount: "50" };
    assert.equal(payloadHashMatches(original, payloadHash(original)), true);
    assert.equal(payloadHashMatches(mutated, payloadHash(original)), false);
  });
});
