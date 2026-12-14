export interface Environment {
    isolated: boolean;
    mobile: boolean;
    /** navigator.deviceMemory (capped at 8 by browsers), when reported. */
    memoryGb?: number;
    cores?: number;
}

export interface Support {
    blocking: string[];
    warnings: string[];
}

export function assessSupport(env: Environment): Support {
    const blocking: string[] = [];
    const warnings: string[] = [];
    if (!env.isolated) {
        blocking.push("This page is not cross-origin isolated (COOP/COEP headers missing), so the emulator's threads cannot start.");
    }
    if (env.mobile) {
        blocking.push("Dropdroid needs a desktop browser (Chrome, Edge or Firefox): phones and tablets do not have enough memory.");
    }
    if (env.memoryGb !== undefined && env.memoryGb < 4) {
        warnings.push("Your browser reports less than 4 GB of memory; the emulator may run out of it.");
    }
    if (env.cores !== undefined && env.cores < 4) {
        warnings.push("Fewer than 4 CPU cores: Android will run slower.");
    }
    return { blocking, warnings };
}

export function currentEnvironment(): Environment {
    const nav = navigator as Navigator & { deviceMemory?: number };
    return {
        isolated: self.crossOriginIsolated,
        mobile: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
        memoryGb: nav.deviceMemory,
        cores: navigator.hardwareConcurrency,
    };
}
