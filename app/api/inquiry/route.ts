import { NextResponse } from "next/server";
import { inquirySchema } from "@/lib/schemas";
import { appendSheetRow } from "@/lib/googleSheets";
import { verifyTurnstileToken } from "@/lib/turnstile";

export async function POST(request: Request) {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return NextResponse.json(
      { error: body.tooLarge ? "Submission is too large" : "Invalid request" },
      { status: body.tooLarge ? 413 : 400 }
    );
  }
  const { source, turnstileToken, ...formFields } = body.value;

  const remoteIp = request.headers.get("cf-connecting-ip") ?? undefined;
  const humanVerified =
    typeof turnstileToken === "string" &&
    (await verifyTurnstileToken(turnstileToken, remoteIp));
  if (!humanVerified) {
    return NextResponse.json(
      { error: "Verification failed. Please try again." },
      { status: 400 }
    );
  }

  const parsed = inquirySchema.safeParse(formFields);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid submission", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const data = parsed.data;

  // Honeypot: bots fill in every field, including this hidden one. Real users
  // never see it. Pretend success so bots don't learn they were caught.
  if (data.website) {
    return NextResponse.json({ ok: true });
  }

  try {
    await appendSheetRow([
      new Date().toISOString(),
      data.first_name,
      data.last_name,
      data.email,
      data.mobile,
      data.user_type,
      data.inquiry_type,
      data.property_type,
      data.location,
      data.min_size ?? "",
      data.max_price ?? "",
      data.beds ?? "",
      data.baths ?? "",
      data.gdpr_consent ? "Yes" : "No",
      typeof source === "string" ? source : "",
      "",
      "",
    ]);
  } catch (error) {
    console.error("Failed to write inquiry to Google Sheet:", error);
    return NextResponse.json(
      { error: "Failed to submit inquiry" },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true });
}


async function readJsonBody(
  request: Request
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; tooLarge: boolean }
> {
  const maxBytes = 16 * 1024;
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, tooLarge: true };
  }

  if (!request.body) return { ok: false, tooLarge: false };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, tooLarge: false };
    }
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false, tooLarge: false };
  } finally {
    reader.releaseLock();
  }
}
