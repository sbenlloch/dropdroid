import test from "node:test";
import assert from "node:assert/strict";
import { apkFromQuery } from "../src/share-link.ts";

const base = "http://127.0.0.1:4173/";

test("accepts an https APK url", () => {
    const url = apkFromQuery("?apk=https%3A%2F%2Fexample.com%2Fa.apk", base);
    assert.equal(url?.href, "https://example.com/a.apk");
});

test("resolves a relative path against the page", () => {
    assert.equal(apkFromQuery("?apk=apps/a.apk", base)?.href, base + "apps/a.apk");
});

test("ignores other schemes", () => {
    assert.equal(apkFromQuery("?apk=javascript:alert(1)", base), null);
    assert.equal(apkFromQuery("?apk=file:///etc/passwd", base), null);
});

test("returns null without the parameter or with garbage", () => {
    assert.equal(apkFromQuery("", base), null);
    assert.equal(apkFromQuery("?apk=", base), null);
});
