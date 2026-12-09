/** `?gpu=1` runs the engine build that renders on the host GPU (virgl over WebGL2). */
export function gpuRequested(search: string): boolean {
    const v = new URLSearchParams(search).get("gpu");
    return v !== null && v !== "0" && v !== "false";
}

/** `?enginegpu=1` loads the GPU engine build but keeps the CPU-rendered machine (A/B tests). */
export function engineBase(search: string): string {
    const only = new URLSearchParams(search).has("enginegpu");
    return gpuRequested(search) || only ? "/engine-gpu/" : "/engine/";
}
