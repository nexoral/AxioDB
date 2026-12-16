const RESEND_API_URL = 'https://api.resend.com/emails';

/**
 * Sends a transactional email via the Resend REST API.
 * @param {string} apiKey
 * @param {{ from: string, to: string | string[], subject: string, text?: string, html?: string, replyTo?: string | string[] }} payload
 * @returns {Promise<{ id?: string }>}
 */
export async function sendResendEmail(apiKey, { from, to, subject, text, html, replyTo }) {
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
  let parsed = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const detail = parsed?.message || parsed?.name || raw || `HTTP ${response.status}`;
    throw new Error(`Resend send failed (${response.status}): ${detail}`);
  }

  return parsed || {};
}
