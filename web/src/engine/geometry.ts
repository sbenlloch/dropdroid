export interface Geometry {
    w: number;
    h: number;
    dpi: number;
}

const SHAPE_TOLERANCE = 0.01;

/**
 * A saved VM has a fixed resolution, possibly lower than the device profile's
 * (fewer pixels to render in software). Use it when the screen shape matches.
 */
export function pickGeometry(profile: Geometry, state?: Geometry): Geometry {
    if (!state) return profile;
    const drift = Math.abs(state.w / state.h - profile.w / profile.h);
    return drift <= SHAPE_TOLERANCE ? state : profile;
}
