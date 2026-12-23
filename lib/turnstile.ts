// Server-only. Verifies a Cloudflare Turnstile token before trusting a
// form submission — this is what actually stops bots, the honeypot just
// catches the lazy ones.

export async function verifyTurnstileToken(
  token: string,
  remoteIp?: string
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    console.error("TURNSTILE_SECRET_KEY is not configured");
    return false;
  }

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return false;
    const result: unknown = await res.json();
    return (
      typeof result === "object" &&
      result !== null &&
      "success" in result &&
      result.success === true
    );
  } catch {
    // Fail closed when Turnstile is unavailable or its response is malformed.
    return false;
  }
}
