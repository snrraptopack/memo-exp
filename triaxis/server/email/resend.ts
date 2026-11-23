export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.TRIAXIS_EMAIL_FROM?.trim());
}

export async function sendEmail(email: string, message: { subject: string; text: string; html: string }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.TRIAXIS_EMAIL_FROM?.trim();
  if (!apiKey || !from) return 'unconfigured';

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ from, to: [email], ...message }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => null);

  await response?.body?.cancel().catch(() => undefined);
  return response?.ok ? 'sent' : 'failed';
}
