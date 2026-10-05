import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { auth } from "@/auth";
import { logEvent } from "@/lib/analytics";
import { isProLanguage } from "@/lib/languages";
import { checkRateLimit } from "@/lib/rateLimit";
import {
  executeCode,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
} from "@/lib/sandbox";

const MAX_CODE_LENGTH = 20_000;
const RATE_LIMIT = {
  limit: Number(process.env.RATE_LIMIT_MAX) || 10,
  windowMs: 60_000,
};

function getClientKey(req: NextRequest): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  return "unknown";
}

export async function POST(req: NextRequest) {
  const clientKey = getClientKey(req);
  const rateLimit = checkRateLimit(clientKey, RATE_LIMIT);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please wait before running code again." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil(rateLimit.retryAfterMs / 1000)),
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { code, language, roomId } = (body ?? {}) as {
    code?: unknown;
    language?: unknown;
    roomId?: unknown;
  };

  if (typeof code !== "string" || code.length === 0) {
    return NextResponse.json(
      { error: "`code` must be a non-empty string." },
      { status: 400 },
    );
  }
  if (code.length > MAX_CODE_LENGTH) {
    return NextResponse.json(
      {
        error: `\`code\` exceeds maximum length of ${MAX_CODE_LENGTH} characters.`,
      },
      { status: 400 },
    );
  }
  if (
    typeof language !== "string" ||
    !SUPPORTED_LANGUAGES.includes(language as SupportedLanguage)
  ) {
    return NextResponse.json(
      {
        error: `\`language\` must be one of: ${SUPPORTED_LANGUAGES.join(", ")}.`,
      },
      { status: 400 },
    );
  }

  // Free languages stay open to anonymous visitors; only Pro ones need a
  // session, so the common path doesn't pay for an auth lookup. That means
  // code_run events below only carry a userId for Pro-language runs - this
  // session isn't re-fetched just for analytics, since auth() here means a
  // Mongo round-trip (see auth.ts), the exact cost this avoids.
  let session: Session | null = null;
  if (isProLanguage(language)) {
    session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json(
        {
          error: `Running ${language} is a Pro feature. Sign in with a Pro account.`,
        },
        { status: 401 },
      );
    }
    if (session.user.plan !== "pro") {
      return NextResponse.json(
        { error: `Running ${language} is a Pro feature. Upgrade to run it.` },
        { status: 403 },
      );
    }
  }

  try {
    const result = await executeCode(language as SupportedLanguage, code);
    logEvent("code_run", {
      roomId: typeof roomId === "string" ? roomId : null,
      userId: session?.user?.id ?? null,
      userName: session?.user?.name ?? null,
      metadata: {
        language,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
      },
    }).catch(() => {});
    return NextResponse.json(result);
  } catch (err) {
    console.error("Code execution failed:", err);
    return NextResponse.json(
      { error: "Code execution failed. Please try again." },
      { status: 502 },
    );
  }
}
