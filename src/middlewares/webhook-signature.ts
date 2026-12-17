import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type {
  SignatureVerifyInput,
  SignatureVerifyResult,
} from "../types/harness.types.js";

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function decodeStandardWebhookSecret(secret: string): Buffer {
  if (secret.startsWith("whsec_")) {
    return Buffer.from(secret.slice("whsec_".length), "base64");
  }
  return Buffer.from(secret, "utf8");
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)
 * per Factory contract v1. Rejects timestamps > 5 minutes off.
 */
export function verifyStandardWebhookSignature(
  input: SignatureVerifyInput
): SignatureVerifyResult {
  const { rawBody, headers, secret } = input;
  if (!secret) {
    return { ok: false, reason: "Missing signing secret" };
  }

  const webhookId = getHeader(headers, "webhook-id");
  const webhookTimestamp = getHeader(headers, "webhook-timestamp");
  const webhookSignature = getHeader(headers, "webhook-signature");

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return { ok: false, reason: "Missing Standard Webhooks headers" };
  }

  const ts = Number(webhookTimestamp);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "Invalid webhook-timestamp" };
  }

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const maxTolerance = input.maxToleranceSec ?? 300;
  if (Math.abs(nowSec - ts) > maxTolerance) {
    return { ok: false, reason: "Webhook timestamp outside 5-minute tolerance" };
  }

  const bodyText = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  const key = decodeStandardWebhookSecret(secret);
  const signedPayload = `${webhookId}.${webhookTimestamp}.${bodyText}`;
  const expectedB64 = crypto
    .createHmac("sha256", key)
    .update(signedPayload, "utf8")
    .digest("base64");

  const signatures = webhookSignature.trim().split(/\s+/);
  for (const sig of signatures) {
    const [version, value] = sig.split(",", 2);
    if (version === "v1" && value && safeEqualString(value, expectedB64)) {
      return { ok: true, webhookId };
    }
  }

  return { ok: false, webhookId, reason: "Invalid webhook-signature" };
}

export function createWebhookAuthMiddleware(signingSecret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!signingSecret) {
      next();
      return;
    }
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));

    const check = verifyStandardWebhookSignature({
      rawBody,
      headers: req.headers,
      secret: signingSecret,
    });
    if (!check.ok) {
      res.status(401).json({ error: "unauthorized", reason: check.reason });
      return;
    }
    next();
  };
}
