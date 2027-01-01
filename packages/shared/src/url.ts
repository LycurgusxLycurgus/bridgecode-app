// `URL.parse` and `URL.canParse` are missing before Safari 17/18, and client code ships unpolyfilled.
export function parseUrl(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

/** The scheme the desktop app registers and every app link or desktop origin it emits uses. */
export function desktopAppScheme(development: boolean): "bridgecode" | "bridgecode-dev" {
  return development ? "bridgecode-dev" : "bridgecode";
}

/** The desktop app's link schemes on every channel: Bridgecode's own, and T3 Code's link format. */
const APP_LINK_PROTOCOL = /^(?:bridgecode|t3code)(?:-[a-z]+)?:$/;

export function isAppLinkProtocol(protocol: string): boolean {
  return APP_LINK_PROTOCOL.test(protocol);
}

export function isWebUrl(value: string): boolean {
  const protocol = parseUrl(value)?.protocol;
  return protocol === "http:" || protocol === "https:";
}
