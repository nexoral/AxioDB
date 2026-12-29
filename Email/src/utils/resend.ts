const RESEND_API_URL = 'https://api.resend.com/emails';

export interface ResendEmailPayload {
  from: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  replyTo?: string | string[];
}

export interface ResendResponse {
  id?: string;
}

interface ResendErrorBody {
  id?: string;
  message?: string;
  name?: string;
}

/**
 * Sends a transactional email via the Resend REST API.
 */
export async function sendResendEmail(
  apiKey: string,
  { from, to, subject, text, html, replyTo }: ResendEmailPayload
): Promise<ResendResponse> {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error('Resend send failed: missing RESEND_API_KEY');
  }
  if (!from || !to || !subject || (!text && !html)) {
    throw new Error('Resend send failed: missing required email fields');
  }

  const body = {
    from,
    to,
    subject,
    ...(text ? { text } : {}),
    ...(html ? { html } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
  };

  const response = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const raw = await response.text();
  let parsed: ResendErrorBody | null = null;
  try {
    parsed = raw ? (JSON.parse(raw) as ResendErrorBody) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const detail = parsed?.message || parsed?.name || raw || `HTTP ${response.status}`;
    throw new Error(`Resend send failed (${response.status}): ${detail}`);
  }

  return parsed || {};
}
