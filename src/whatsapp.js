import { createHmac, timingSafeEqual } from 'node:crypto';

const GRAPH = 'https://graph.facebook.com/v21.0';

export const isConfigured = () => Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** Envia texto pela WhatsApp Cloud API. Sem credenciais, apenas registra no console. */
export async function sendText(to, body) {
  if (!isConfigured()) {
    console.log(`[whatsapp:simulado] -> ${to}\n${body}\n`);
    return;
  }
  const res = await fetch(`${GRAPH}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body, preview_url: false } }),
  });
  if (!res.ok) console.error('[whatsapp] falha ao enviar', res.status, await res.text());
}

/** Valida o cabeçalho X-Hub-Signature-256 enviado pela Meta. */
export function validSignature(rawBody, header) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return true; // validação desligada (apenas para testes)
  if (!header || !rawBody) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Extrai mensagens de texto do payload do webhook. */
export function extractTextMessages(payload) {
  const out = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const msg of change.value?.messages ?? []) {
        if (msg.type === 'text' && msg.text?.body) out.push({ id: msg.id, from: msg.from, text: msg.text.body });
      }
    }
  }
  return out;
}
