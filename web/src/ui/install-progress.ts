/** Turns guest logcat and elapsed time into human install guidance. */
import type { InstallStep } from "../engine/types";

const SLOW_INSTALL_MS = 30_000;

export function formatElapsed(ms: number): string {
    const secs = Math.floor(ms / 1000);
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

export function installActivity(chunk: string): string | null {
    const methods = [...chunk.matchAll(/dex2oat.*Compilation of \S+ ([\w$.<>]+)\(/g)];
    const last = methods.at(-1);
    if (last) return `Compiling ${last[1]}`;
    if (/dex2oat/.test(chunk)) return "Checking app code";
    if (/PackageManager|PackageInstaller/.test(chunk)) return "Registering the package";
    return null;
}

export function installHint(step: InstallStep, elapsedMs: number): string {
    if (step !== "install" || elapsedMs < SLOW_INSTALL_MS) return "";
    return "Still working: Android runs on an emulated processor, so this is far " +
        "slower than on a phone. You can keep using the device meanwhile.";
}
