import test from "node:test";
import assert from "node:assert/strict";
import { pickGeometry } from "../src/engine/geometry.ts";

const profile = { w: 720, h: 1616, dpi: 281 };

test("uses the snapshot's lower resolution for the same screen shape", () => {
    const state = { w: 540, h: 1212, dpi: 211 };
    assert.deepEqual(pickGeometry(profile, state), state);
});

test("keeps the profile for a different screen shape", () => {
    assert.deepEqual(pickGeometry(profile, { w: 800, h: 1280, dpi: 213 }), profile);
});

test("keeps the profile without a snapshot", () => {
    assert.deepEqual(pickGeometry(profile, undefined), profile);
});
