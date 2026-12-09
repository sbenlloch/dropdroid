import test from "node:test";
import assert from "node:assert/strict";
import { formatElapsed, installActivity, installHint } from "../src/ui/install-progress.ts";

test("formats elapsed time as m:ss", () => {
    assert.equal(formatElapsed(0), "0:00");
    assert.equal(formatElapsed(65_400), "1:05");
    assert.equal(formatElapsed(661_000), "11:01");
});

test("reports the method dex2oat is compiling", () => {
    const line = "[ 3.1] W/dex2oat64( 17): Compilation of void ik3.a(ik3, dk3) took 282ms\n";
    assert.equal(installActivity(line), "Compiling ik3.a");
});

test("reports package manager work", () => {
    assert.equal(installActivity("D/PackageManager( 4): x"), "Registering the package");
});

test("ignores unrelated log lines", () => {
    assert.equal(installActivity("D/ConnectivityService( 4): x"), null);
});

test("explains long installs only after a while", () => {
    assert.equal(installHint("install", 5_000), "");
    assert.match(installHint("install", 60_000), /emulat/i);
});

test("does not claim compilation when dex2oat only verifies", () => {
    assert.equal(installActivity("I/dex2oat64( 9): verify"), "Checking app code");
});

import { displayedFrom } from "../src/ui/install-progress.ts";

test("reads when Android reports an activity as displayed", () => {
    const line = "I ActivityTaskManager( 431): Displayed com.kgurgul.cpuinfo/.HostActivity: +3m18s433ms\n";
    assert.deepEqual(displayedFrom(line), { pkg: "com.kgurgul.cpuinfo", took: "3m18s433ms" });
});

test("ignores other lines when looking for displayed", () => {
    assert.equal(displayedFrom("D/ConnectivityService( 4): x"), null);
});

test("explains the first draw while launching", () => {
    assert.match(installHint("launch", 20_000), /first/i);
    assert.equal(installHint("launch", 2_000), "");
});
