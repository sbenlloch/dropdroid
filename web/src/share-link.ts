/** `?apk=<url>` makes the page install that app right after power-on. */
export function apkFromQuery(search: string, pageUrl: string): URL | null {
    const value = new URLSearchParams(search).get("apk");
    if (!value) return null;
    try {
        const url = new URL(value, pageUrl);
        return url.protocol === "https:" || url.protocol === "http:" ? url : null;
    } catch {
        return null;
    }
}
