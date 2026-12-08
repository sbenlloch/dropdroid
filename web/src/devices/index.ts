import type { DeviceProfile } from "./types";
import pixel9 from "./pixel-9.json";
import compact from "./compact.json";
import midRange from "./mid-range.json";
import tablet from "./tablet.json";

/** All available device profiles (enumerated for the dropdown). */
export const DEVICE_PROFILES: DeviceProfile[] = [
  pixel9 as DeviceProfile,
  midRange as DeviceProfile,
  compact as DeviceProfile,
  tablet as DeviceProfile,
];

export function getProfile(id: string): DeviceProfile {
  const p = DEVICE_PROFILES.find((d) => d.id === id);
  if (!p) throw new Error(`Unknown device profile: ${id}`);
  return p;
}
