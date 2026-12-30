import "server-only";

// How a sign-in code reaches a phone. The live sender joins here once a provider, sender
// and template are approved (issue 15). It must make a new random code each time.
type SmsSender = {
  code(): string;
  // True once the provider accepts the message. Stops when the signal fires.
  send(phone: string, code: string, signal: AbortSignal): Promise<boolean>;
};

// Null while no delivery is available, which turns sign-in off.
export function smsSender(): SmsSender | null {
  const code = process.env.MATKA_MOCK_OTP ?? "";
  return process.env.MATKA_ENV === "development" && /^\d{6}$/.test(code) ? simulated(code) : null;
}

// Refusals, errors and silence all count as not sent. The reason is dropped because a
// provider's message can repeat the phone number or the code.
export async function delivered(sender: SmsSender, phone: string, code: string) {
  try {
    return await sender.send(phone, code, AbortSignal.timeout(5000));
  } catch {
    return false;
  }
}

// Sends nothing. The developer already knows the preset code. MATKA_MOCK_SMS picks a failure.
function simulated(preset: string): SmsSender {
  return {
    code: () => preset,
    async send(phone, code, signal) {
      const mode = process.env.MATKA_MOCK_SMS;
      if (mode === "error") throw new Error(`Simulated failure sending ${code} to ${phone}`);
      if (mode === "timeout")
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      return mode !== "reject";
    },
  };
}
