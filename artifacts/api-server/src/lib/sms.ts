import { logger } from "./logger";

const TEST_OTP = "123456";

export function isOtpTestMode(): boolean {
  return process.env.NODE_ENV !== "production" && process.env["OTP_TEST_MODE"] === "true";
}

export function generateOtpForDelivery(randomOtp: () => string): string {
  return isOtpTestMode() ? TEST_OTP : randomOtp();
}

function configuredMsg91(): { authKey: string; templateId: string; senderId?: string } | null {
  const authKey = process.env["MSG91_AUTH_KEY"];
  const templateId = process.env["MSG91_TEMPLATE_ID"];
  if (!authKey || !templateId) {
    return null;
  }
  return { authKey, templateId, senderId: process.env["MSG91_SENDER_ID"] };
}

/**
 * Sends an OTP using MSG91 Flow. Development only permits the fixed test
 * delivery path when OTP_TEST_MODE=true; production never logs OTPs or phones.
 */
export async function sendOtpSms(phone: string, otp: string): Promise<void> {
  if (isOtpTestMode()) {
    logger.info({ phoneSuffix: phone.slice(-4), otp: TEST_OTP }, "Test OTP generated");
    return;
  }

  const config = configuredMsg91();
  if (!config) {
    throw new Error(
      "SMS delivery is not configured. Set MSG91_AUTH_KEY and MSG91_TEMPLATE_ID.",
    );
  }

  const response = await fetch("https://control.msg91.com/api/v5/flow/", {
    method: "POST",
    headers: {
      authkey: config.authKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      template_id: config.templateId,
      ...(config.senderId ? { sender: config.senderId } : {}),
      short_url: "0",
      recipients: [{ mobiles: `91${phone}`, OTP: otp }],
    }),
  });

  if (!response.ok) {
    logger.error({ statusCode: response.status }, "MSG91 OTP delivery failed");
    throw new Error("SMS delivery failed");
  }
}