import test from "node:test";
import assert from "node:assert/strict";
import { engineBase, gpuRequested } from "../src/engine/mode.ts";

test("the default engine is the CPU-rendered one", () => {
    assert.equal(engineBase(""), "/engine/");
    assert.equal(gpuRequested(""), false);
});

test("?gpu=1 selects the GPU engine", () => {
    assert.equal(engineBase("?gpu=1"), "/engine-gpu/");
    assert.equal(gpuRequested("?gpu=1&autoboot"), true);
});

test("?gpu=0 stays on the CPU engine", () => {
    assert.equal(gpuRequested("?gpu=0"), false);
});

test("?enginegpu=1 loads the GPU engine without the GPU machine", () => {
    assert.equal(engineBase("?enginegpu=1"), "/engine-gpu/");
    assert.equal(gpuRequested("?enginegpu=1"), false);
});
