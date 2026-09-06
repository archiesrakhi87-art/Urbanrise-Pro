import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db, otpVerificationsTable, usersTable } from "@workspace/db";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import {
  SendOtpBody,
  VerifyOtpBody,
} from "@workspace/api-zod";
import { logEvent } from "../lib/events";
import { normalizeIndianPhone } from "../lib/phone";
import { generateOtpForDelivery, sendOtpSms } from "../lib/sms";

const router: IRouter = Router();
const OTP_EXPIRY_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_HOURLY_LIMIT = 5;
const OTP_IP_HOURLY_LIMIT = 20;
const OTP_MAX_ATTEMPTS = 5;

function hashOtp(phone: string, otp: string): string {
  const input = `${phone}:${otp}`;
  // SESSION_SECRET is already mandatory for this application. A separate,
  // rotatable OTP_HASH_SECRET is preferred where available.
  const secret = process.env["OTP_HASH_SECRET"] ?? process.env["SESSION_SECRET"];
  if (!secret) {
    throw new Error("OTP_HASH_SECRET or SESSION_SECRET must be configured");
  }
  return createHmac("sha256", secret).update(input).digest("hex");
}

function otpHashesMatch(expected: string, actual: string): boolean {
  const expectedBuffer = Buffer.from(expected, "hex");
  const actualBuffer = Buffer.from(actual, "hex");
  return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer);
}

function sessionRegenerate(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function sessionSave(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

router.post("/auth/send-otp", async (req, res): Promise<void> => {
  const parsed = SendOtpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const phone = normalizeIndianPhone(parsed.data.phone);
  if (!phone) {
    res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number" });
    return;
  }

  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const cooldownCutoff = new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS);
  const requestIp = req.ip || req.socket.remoteAddress || "unknown";
  const [recentOtps, recentIpOtps] = await Promise.all([
    db
      .select({ id: otpVerificationsTable.id, createdAt: otpVerificationsTable.createdAt })
      .from(otpVerificationsTable)
      .where(and(eq(otpVerificationsTable.phone, phone), gt(otpVerificationsTable.createdAt, hourAgo)))
      .orderBy(desc(otpVerificationsTable.createdAt)),
    db
      .select({ id: otpVerificationsTable.id })
      .from(otpVerificationsTable)
      .where(
        and(
          eq(otpVerificationsTable.requestIp, requestIp),
          gt(otpVerificationsTable.createdAt, hourAgo),
        ),
      ),
  ]);

  if (recentOtps.length >= OTP_HOURLY_LIMIT) {
    res.status(429).json({ error: "Too many OTP requests. Try again in an hour." });
    return;
  }
  if (recentIpOtps.length >= OTP_IP_HOURLY_LIMIT) {
    res.status(429).json({ error: "Too many OTP requests from this network. Try again later." });
    return;
  }
  if (recentOtps[0] && recentOtps[0].createdAt > cooldownCutoff) {
    res.status(429).json({ error: "Please wait 60 seconds before requesting another OTP." });
    return;
  }

  const otp = generateOtpForDelivery(() => randomInt(100000, 1_000_000).toString());
  const [record] = await db
    .insert(otpVerificationsTable)
    .values({
      phone,
      requestIp,
      otpHash: hashOtp(phone, otp),
      expiresAt: new Date(now.getTime() + OTP_EXPIRY_MS),
    })
    .returning({ id: otpVerificationsTable.id });

  try {
    await sendOtpSms(phone, otp);
  } catch (error) {
    await db.delete(otpVerificationsTable).where(eq(otpVerificationsTable.id, record.id));
    req.log.error({ error }, "OTP delivery could not be completed");
    res.status(503).json({ error: "Unable to send OTP. Please try again later." });
    return;
  }

  res.json({ message: "OTP sent" });
});

router.post("/auth/verify-otp", async (req, res): Promise<void> => {
  const parsed = VerifyOtpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { otp, role, referralCode } = parsed.data;
  const phone = normalizeIndianPhone(parsed.data.phone);
  if (!phone) {
    res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number" });
    return;
  }

  if (!/^\d{6}$/.test(otp)) {
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  const now = new Date();
  const [otpRecord] = await db
    .select()
    .from(otpVerificationsTable)
    .where(eq(otpVerificationsTable.phone, phone))
    .orderBy(desc(otpVerificationsTable.createdAt))
    .limit(1);

  if (
    !otpRecord ||
    otpRecord.consumedAt ||
    otpRecord.expiresAt <= now ||
    otpRecord.attempts >= OTP_MAX_ATTEMPTS
  ) {
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  if (!otpHashesMatch(otpRecord.otpHash, hashOtp(phone, otp))) {
    await db
      .update(otpVerificationsTable)
      .set({ attempts: sql`${otpVerificationsTable.attempts} + 1` })
      .where(
        and(
          eq(otpVerificationsTable.id, otpRecord.id),
          isNull(otpVerificationsTable.consumedAt),
          lt(otpVerificationsTable.attempts, OTP_MAX_ATTEMPTS),
        ),
      );
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  const [consumedOtp] = await db
    .update(otpVerificationsTable)
    .set({ consumedAt: now })
    .where(
      and(
        eq(otpVerificationsTable.id, otpRecord.id),
        isNull(otpVerificationsTable.consumedAt),
        lt(otpVerificationsTable.attempts, OTP_MAX_ATTEMPTS),
        gt(otpVerificationsTable.expiresAt, now),
      ),
    )
    .returning({ id: otpVerificationsTable.id });
  if (!consumedOtp) {
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  let [user] = await db.select().from(usersTable).where(eq(usersTable.phone, phone));

  if (!user) {
    // Only allow public-facing roles on signup — admin accounts are seeded server-side only
    const allowedRoles = ["resident", "provider"] as const;
    type AllowedRole = (typeof allowedRoles)[number];
    const newRole: AllowedRole = allowedRoles.includes(role as AllowedRole) ? (role as AllowedRole) : "resident";
    const newReferralCode = `LP${phone.slice(-4)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    [user] = await db
      .insert(usersTable)
      .values({ phone, role: newRole, languagePref: "en", referralCode: newReferralCode, referredByCode: referralCode ?? null })
      .returning();

    // Award referral points to the referrer (10 points per successful signup)
    if (referralCode) {
      const [referrer] = await db.select().from(usersTable).where(eq(usersTable.referralCode, referralCode));
      if (referrer) {
        const REFERRAL_POINTS = 10;
        await db
          .update(usersTable)
          .set({ referralPoints: referrer.referralPoints + REFERRAL_POINTS })
          .where(eq(usersTable.id, referrer.id));
        logEvent("referral.signup", {
          referrerId: referrer.id,
          newUserId: user.id,
          pointsAwarded: REFERRAL_POINTS,
        });
      }
    }
  }

  await sessionRegenerate(req);
  req.session.userId = user.id;
  req.session.role = user.role;
  await sessionSave(req);

  res.json({
    id: user.id,
    phone: user.phone,
    role: user.role,
    name: user.name,
    languagePref: user.languagePref,
    city: user.city,
    referralCode: user.referralCode,
    referralPoints: user.referralPoints,
  });
});

// Kept temporarily so older clients compile; individual admins now use OTP login.
router.post("/auth/admin-login", (_req, res): void => {
  res.status(410).json({ error: "Admin login has moved to OTP verification" });
});

router.get("/auth/me", async (req, res): Promise<void> => {
  const userId = req.session.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  if (!user) {
    res.status(401).json({ error: "User not found" });
    return;
  }
  res.json({
    id: user.id,
    phone: user.phone,
    role: user.role,
    name: user.name,
    languagePref: user.languagePref,
    city: user.city,
    referralCode: user.referralCode,
    referralPoints: user.referralPoints,
  });
});

router.post("/auth/logout", (req, res): void => {
  req.session.destroy((error) => {
    if (error) {
      req.log.error({ error }, "Session logout failed");
      res.status(500).json({ error: "Unable to log out" });
      return;
    }
    res.clearCookie("connect.sid");
    res.json({ message: "Logged out" });
  });
});

export default router;
