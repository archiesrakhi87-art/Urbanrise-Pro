import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Short-lived login challenges. OTP values are never persisted; otpHash is a
 * SHA-256/HMAC digest created by the API server.
 */
export const otpVerificationsTable = pgTable(
  "otp_verifications",
  {
    id: serial("id").primaryKey(),
    phone: text("phone").notNull(),
    requestIp: text("request_ip").notNull(),
    otpHash: text("otp_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("otp_verifications_phone_created_at_idx").on(table.phone, table.createdAt),
    index("otp_verifications_ip_created_at_idx").on(table.requestIp, table.createdAt),
    index("otp_verifications_phone_expires_at_idx").on(table.phone, table.expiresAt),
  ],
);

export const insertOtpVerificationSchema = createInsertSchema(otpVerificationsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertOtpVerification = z.infer<typeof insertOtpVerificationSchema>;
export type OtpVerification = typeof otpVerificationsTable.$inferSelect;