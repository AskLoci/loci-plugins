import assert from "node:assert/strict";
import { test } from "node:test";
import { manifest } from "../scripts/stage-hermes.mjs";

test("Hermes migration requires both formats and preserves approval controls", () => {
  for (const schemas of [undefined, [1], [2], "12"])
    assert.throws(() => manifest({agent_discovery_schemas: schemas}));
  assert.throws(() => manifest({agent_discovery_schemas: [1,2]}));
  const pkg = manifest({agent_discovery_schemas: [1,2], agent_tls_pinning: true});
  const server = pkg.extensions["com.nousresearch.hermes"].servers.loci;
  assert.equal(server.trust, "untrusted");
  assert.equal(server.liveness, undefined);
  assert.equal(server.timeout, 600);
});
