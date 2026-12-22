import { scope } from "../context";

interface CookieOptions {
  maxAge?: number;
  path?: string;
  domain?: string;
  expires?: Date;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: boolean | "lax" | "strict" | "none";
}

function serialize(name: string, value: string, o: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${o.path ?? "/"}`];
  if (o.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(o.maxAge)}`);
  if (o.expires) parts.push(`Expires=${o.expires.toUTCString()}`);
  if (o.domain) parts.push(`Domain=${o.domain}`);
  if (o.httpOnly) parts.push("HttpOnly");
  if (o.secure) parts.push("Secure");
  if (o.sameSite) parts.push(`SameSite=${o.sameSite === true ? "strict" : o.sameSite}`);
  return parts.join("; ");
}

export async function cookies() {
  const s = scope();
  return {
    get: (name: string) => {
      const value = s.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () => [...s.cookies].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options?: CookieOptions) => {
      s.cookies.set(name, value);
      s.setCookies.push(serialize(name, value, options));
    },
  };
}
