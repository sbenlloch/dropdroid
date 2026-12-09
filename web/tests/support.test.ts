import test from "node:test";
import assert from "node:assert/strict";
import { assessSupport } from "../src/support.ts";

const good = { isolated: true, mobile: false, memoryGb: 8, cores: 8 };

test("a capable desktop has no problems", () => {
    assert.deepEqual(assessSupport(good), { blocking: [], warnings: [] });
});

test("missing cross-origin isolation blocks the emulator", () => {
    const r = assessSupport({ ...good, isolated: false });
    assert.equal(r.blocking.length, 1);
    assert.match(r.blocking[0], /isolat/i);
});

test("phones are blocked", () => {
    assert.match(assessSupport({ ...good, mobile: true }).blocking[0], /desktop/i);
});

test("low memory or few cores only warn", () => {
    const r = assessSupport({ ...good, memoryGb: 2, cores: 2 });
    assert.equal(r.blocking.length, 0);
    assert.equal(r.warnings.length, 2);
});

test("unknown memory is not a problem", () => {
    assert.deepEqual(assessSupport({ ...good, memoryGb: undefined }).warnings, []);
});
