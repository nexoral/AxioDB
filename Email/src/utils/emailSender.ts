import { sendResendEmail } from './resend.ts';
import { RESEND_KEY } from '../config/constants.ts';
import { bumpCount } from './counter.ts';

interface ForwardOptions {
  reason?: string;
}

interface ReplyEmailParams {
  sender: string;
  recipient: string;
  subject: string;
  replyBody: string;
  resendSends: number;
  resendLimit: number;
}

export async function forwardToDestination(
  message: ForwardableEmailMessage,
  destination: string,
  { reason }: ForwardOptions = {}
): Promise<void> {
  if (message.canBeForwarded === false) {
    console.error(`Cannot forward ${message.to} - message.canBeForwarded is false`);
    return;
  }

  try {
    console.log(`Forwarding to ${destination} (${reason || 'unknown'})`);
    await message.forward(destination);
  } catch (error) {
    console.error(`Forward to ${destination} failed (${reason || 'unknown'})`, error);
  }
}

export async function sendReplyEmail(
  env: Env,
  { sender, recipient, subject, replyBody, resendSends, resendLimit }: ReplyEmailParams
): Promise<void> {
  console.log(`[Step 4: Dispatching Resend] Sending reply to ${sender} (Count: ${resendSends + 1}/${resendLimit})...`);

  await sendResendEmail(env.RESEND_API_KEY, {
    from: `AxioDB Dev Team <${recipient}>`,
    to: sender,
    subject: subject,
    text: replyBody,
    replyTo: env.REPLY_TO_EMAIL || 'connect@ankan.in',
  });

  await bumpCount(env, RESEND_KEY, resendSends);
  console.log(`[Step 4: Complete] Plain text reply successfully sent to ${sender}`);
}
