/* Telegram message to the team's group for every new lead from the website.
   Needs: TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID (the group's id, a negative number such as
   -1001234567890). Optional: TELEGRAM_FORMS, which forms send an alert: "all" (the default) or a list such as
   "business_office,giza". Without the two keys nothing is sent.
   Step-by-step setup: docs/telegram-setup.md in the CRM repo. */
import { env, envList } from './env.ts';
import type { SendResult } from './email.ts';
import type { TelegramMessage } from './templates.ts';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface TelegramSettings {
  token?: string;
  chatId?: string;
}

function settings(): TelegramSettings {
  return { token: env('TELEGRAM_BOT_TOKEN'), chatId: env('TELEGRAM_CHAT_ID') };
}

/** True when new leads from this form go to the group. */
export function telegramWants(form: string, raw = envList('TELEGRAM_FORMS', 'all')): boolean {
  const forms = raw.map((f) => f.toLowerCase());
  return forms.includes('all') || forms.includes(form);
}

export async function sendTelegram(
  message: TelegramMessage,
  { token, chatId } = settings(),
  fetcher: Fetch = fetch,
): Promise<SendResult> {
  if (!token || !chatId) return 'skipped';
  try {
    /* The URL holds the token, so it is never written to the logs. */
    const response = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.html,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: 'Abrir en el CRM', url: message.link }]] },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error('Telegram not sent', response.status, await response.text().catch(() => ''));
      return 'failed';
    }
    return 'sent';
  } catch (error) {
    /* Deno's network errors quote the URL, so the token is blanked out before logging. */
    console.error('Telegram not sent', String(error).replaceAll(token, '***'));
    return 'failed';
  }
}
