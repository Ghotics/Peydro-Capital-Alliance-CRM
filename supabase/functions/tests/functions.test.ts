/* Unit tests for the parts of the server functions that don't need the network or the database.
   Run: node --experimental-strip-types --test supabase/functions/tests/ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { checkLead, checkScan, tooMany } from '../website-intake/validate.ts';
import { readBooking, verifyCalSignature } from '../_shared/cal.ts';
import {
  assignedMail, escapeHtml, fullName, inquiryMail, ownerMail, telegramMessage, visitorMail, whatsappValues, type LeadSummary,
} from '../_shared/templates.ts';
import { departmentName, formName, languageOfPage } from '../_shared/labels.ts';
import { allowedOrigins, crmUrl, originsOf } from '../_shared/env.ts';
import { sendTelegram, telegramWants } from '../_shared/telegram.ts';
import { checkHuman } from '../_shared/turnstile.ts';
import { whatsappRecipients } from '../_shared/whatsapp.ts';

const form = {
  form: 'business_office', area: 'tecnologia', interests: [], first_name: 'José', last_name: 'Martínez',
  email: ' Jose@Empresa.ES ', phone: '+34 600 00 00 00', building: '14', unit: '3B', message: null,
  privacy_accepted: true, campaign: 'renta92-14', utm: { utm_source: 'qr', evil: 'x' }, page: '/asesoramiento/tecnologia',
};

test('a valid Business Office form is accepted and cleaned', () => {
  const r = checkLead(form);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.lead.email, 'jose@empresa.es');
  assert.equal(r.lead.phone, '+34600000000');
  assert.deepEqual(r.lead.utm, { utm_source: 'qr' });
  assert.equal(r.lead.campaign, 'renta92-14');
});

test('bad forms are refused with the field names', () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ ...form, form: 'hack' }, 'form'],
    [{ ...form, area: null }, 'area'],
    [{ ...form, area: 'giza' }, 'area'],
    [{ ...form, privacy_accepted: 'yes' }, 'privacy_accepted'],
    [{ ...form, email: 'nope' }, 'email'],
    [{ ...form, phone: '12345' }, 'phone'],
    [{ ...form, first_name: '  ' }, 'first_name'],
    [{ ...form, message: 'x'.repeat(2001) }, 'message'],
  ];
  for (const [body, field] of cases) {
    const r = checkLead(body);
    assert.ok(!r.ok, field);
    if (!r.ok) assert.ok(r.fields.includes(field), `${field} in ${r.fields}`);
  }
  assert.ok(!checkLead(null).ok);
  assert.ok(!checkLead([1]).ok);
});

test('Giza and quick forms never keep a department area', () => {
  const r = checkLead({ ...form, form: 'giza' });
  assert.ok(r.ok && r.lead.area === null);
});

test('campaign codes must look like codes', () => {
  const r = checkLead({ ...form, campaign: 'DROP TABLE;' });
  assert.ok(r.ok && r.lead.campaign === null);
  assert.equal(checkScan({ campaign: 'Renta92-14' }), 'renta92-14');
  assert.equal(checkScan({ campaign: '../x' }), null);
});

test('speed limit per visitor', () => {
  let blocked = 0;
  for (let i = 0; i < 12; i++) if (tooMany('test:1.2.3.4', 10, 10)) blocked++;
  assert.equal(blocked, 2);
  assert.equal(tooMany('test:5.6.7.8', 10, 10), false);
});

test('Cal.com signature: right secret yes, wrong secret or edited body no', async () => {
  const body = JSON.stringify({ triggerEvent: 'BOOKING_CREATED', payload: {} });
  const signature = createHmac('sha256', 's3cret').update(body).digest('hex');
  assert.equal(await verifyCalSignature(body, signature, 's3cret'), true);
  assert.equal(await verifyCalSignature(body, signature, 'other'), false);
  assert.equal(await verifyCalSignature(body + ' ', signature, 's3cret'), false);
  assert.equal(await verifyCalSignature(body, null, 's3cret'), false);
});

test('Cal.com booking is read: lead id, email, time', () => {
  const b = readBooking({
    triggerEvent: 'BOOKING_RESCHEDULED',
    payload: {
      startTime: '2026-12-01T10:00:00Z',
      title: 'Asesoramiento',
      metadata: { leadId: '10000000-0000-0000-0000-000000000001' },
      attendees: [{ email: ' Ana@Example.com ' }],
    },
  });
  assert.deepEqual(b, {
    event: 'rescheduled', leadId: '10000000-0000-0000-0000-000000000001', email: 'ana@example.com',
    startTime: '2026-12-01T10:00:00Z', title: 'Asesoramiento',
  });
  assert.equal(readBooking({ triggerEvent: 'MEETING_ENDED' }).event, 'other');
  assert.equal(readBooking({ triggerEvent: 'BOOKING_CREATED', payload: { metadata: { leadId: 'x' } } }).leadId, null);
});

const lead: LeadSummary = {
  first_name: 'Ana', last_name: '<b>López</b>', email: 'ana@example.com', phone: '+34600000000',
  message: 'Hola <script>', departmentLabel: 'Tecnología y Automatización', campaignName: 'Renta 92 · 14',
};

test('emails escape what visitors type', () => {
  const mail = assignedMail(lead, 'https://crm/#/lead/1', true);
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(mail.html.includes('&lt;script&gt;'));
  assert.ok(mail.subject.startsWith('Nuevo lead'));
  assert.equal(escapeHtml(`"'&`), '&quot;&#39;&amp;');
});

test('visitor email follows the language of the page', () => {
  assert.equal(languageOfPage('/Peydro-Capital-Alliance/en/giza/'), 'en');
  assert.equal(languageOfPage('/giza/'), 'es');
  assert.ok(visitorMail('Ana', departmentName('giza', 'en'), 'en').subject.startsWith('We have received'));
  assert.ok(visitorMail('Ana', departmentName('giza'), 'es').subject.startsWith('Hemos recibido'));
});

test('WhatsApp template gets 4 values in order', () => {
  assert.deepEqual(whatsappValues(lead, 'L'), ['Tecnología y Automatización', 'Ana <b>López</b>', '+34600000000', 'L']);
});

test('the human check is off without a secret, and passes or fails with one', async () => {
  const calls: URLSearchParams[] = [];
  const cloudflare = (success: boolean) => async (_url: string, init: RequestInit) => {
    calls.push(init.body as URLSearchParams);
    return new Response(JSON.stringify({ success }), { status: 200 });
  };
  assert.equal(await checkHuman(undefined, '1.2.3.4', undefined, cloudflare(false)), 'off');
  assert.equal(await checkHuman('good', '1.2.3.4', 'secret', cloudflare(true)), 'passed');
  assert.equal(calls[0].get('secret'), 'secret');
  assert.equal(calls[0].get('response'), 'good');
  assert.equal(calls[0].get('remoteip'), '1.2.3.4');
  assert.equal(await checkHuman('bad', 'unknown', 'secret', cloudflare(false)), 'failed');
  assert.equal(calls[1].get('remoteip'), null);
  assert.equal(await checkHuman('', '1.2.3.4', 'secret', cloudflare(true)), 'failed');
  assert.equal(await checkHuman(42, '1.2.3.4', 'secret', cloudflare(true)), 'failed');
  const down = async () => { throw new Error('offline'); };
  assert.equal(await checkHuman('good', '1.2.3.4', 'secret', down), 'failed');
  assert.equal(calls.length, 2);
});

test('owners get every lead, saying who it went to', () => {
  const assigned = ownerMail(lead, 'https://crm/#/lead/1', 'Irene');
  assert.ok(assigned.subject.endsWith('(→ Irene)'));
  assert.ok(assigned.text.includes('asignado a Irene'));
  const unassigned = ownerMail(lead, 'https://crm/#/lead/1', null);
  assert.ok(unassigned.subject.endsWith('(sin asignar)'));
  assert.ok(!unassigned.html.includes('<script>'));
});

test('WhatsApp alert numbers are cleaned and can be several', () => {
  assert.deepEqual(whatsappRecipients(['+34 600 00 00 00', '34611111111', '34600000000', '123']), ['34600000000', '34611111111']);
  assert.deepEqual(whatsappRecipients([]), []);
});

test('Telegram alert: short, escaped, says who has the lead', () => {
  const assigned = telegramMessage(lead, formName('business_office'), 'Irene', 'https://crm/#/lead/1');
  assert.ok(assigned.html.startsWith('🆕 <b>Nuevo lead · Business Office</b>'));
  assert.ok(assigned.html.includes('Tecnología y Automatización'));
  assert.ok(assigned.html.includes('Ana &lt;b&gt;López&lt;/b&gt;'));
  assert.ok(assigned.html.includes('+34600000000'));
  assert.ok(assigned.html.includes('Renta 92 · 14'));
  assert.ok(assigned.html.includes('Responsable: Irene'));
  assert.ok(!assigned.html.includes('ana@example.com'), 'email stays in the CRM');
  assert.ok(!assigned.html.includes('script'), 'message stays in the CRM');
  assert.equal(assigned.link, 'https://crm/#/lead/1');
  const unassigned = telegramMessage({ ...lead, campaignName: null }, formName('quick'), null, 'L');
  assert.ok(unassigned.html.includes('Formulario rápido'));
  assert.ok(unassigned.html.includes('Sin responsable'));
  assert.ok(!unassigned.html.includes('📍'));
  assert.equal(formName('nuevo'), 'nuevo');
});

test('Telegram: every form by default, only some when listed', () => {
  assert.equal(telegramWants('contact'), true);
  assert.equal(telegramWants('meeting', ['all']), true);
  assert.equal(telegramWants('giza', ['business_office', 'Giza']), true);
  assert.equal(telegramWants('contact', ['business_office', 'giza', 'quick']), false);
});

test('Telegram: off without keys, sends to the group with a CRM button, never fails loudly', async () => {
  const message = telegramMessage(lead, 'Business Office', null, 'https://crm/#/lead/1');
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const telegram = (status: number) => async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: status === 200 }), { status });
  };

  assert.equal(await sendTelegram(message, {}, telegram(200)), 'skipped');
  assert.equal(await sendTelegram(message, { token: '123:abc' }, telegram(200)), 'skipped');
  assert.equal(calls.length, 0);

  assert.equal(await sendTelegram(message, { token: '123:abc', chatId: '-100987' }, telegram(200)), 'sent');
  assert.equal(calls[0].url, 'https://api.telegram.org/bot123:abc/sendMessage');
  assert.equal(calls[0].body.chat_id, '-100987');
  assert.equal(calls[0].body.parse_mode, 'HTML');
  assert.equal(calls[0].body.text, message.html);
  assert.deepEqual(calls[0].body.reply_markup, {
    inline_keyboard: [[{ text: 'Abrir en el CRM', url: 'https://crm/#/lead/1' }]],
  });

  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(...args); };
  try {
    assert.equal(await sendTelegram(message, { token: '123:abc', chatId: '-100987' }, telegram(400)), 'failed');
    const down = async (url: string) => { throw new TypeError(`error sending request for url (${url})`); };
    assert.equal(await sendTelegram(message, { token: '123:abc', chatId: '-100987' }, down), 'failed');
  } finally {
    console.error = original;
  }
  assert.ok(!logged.join(' ').includes('123:abc'), 'the token never reaches the logs');
});

/* ---------- contact and meeting forms ---------- */
const inquiry = {
  form: 'contact', area: null, interests: [], first_name: 'Marta', last_name: null, email: 'marta@ejemplo.com',
  phone: null, company: ' Estudio López ', topic: 'giza', message: 'Hola', privacy_accepted: true, campaign: null,
  utm: {}, page: '/contacto/',
};

test('contact and meeting forms: phone, surname and company are optional, the reason is not', () => {
  const r = checkLead(inquiry);
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(
      [r.lead.last_name, r.lead.phone, r.lead.company, r.lead.topic, r.lead.area],
      [null, null, 'Estudio López', 'giza', null],
    );
  }
  assert.ok(checkLead({ ...inquiry, form: 'meeting', topic: 'other', message: null }).ok);
  const cases: [Record<string, unknown>, string][] = [
    [{ ...inquiry, topic: null }, 'topic'],
    [{ ...inquiry, topic: 'other' }, 'topic'], // only in the meeting form
    [{ ...inquiry, form: 'meeting', topic: 'general' }, 'topic'], // only in the contact form
    [{ ...inquiry, message: ' ' }, 'message'],
    [{ ...inquiry, phone: '12' }, 'phone'],
    [{ ...inquiry, privacy_accepted: false }, 'privacy_accepted'],
  ];
  for (const [body, field] of cases) {
    const bad = checkLead(body);
    assert.ok(!bad.ok && bad.fields.includes(field), field);
  }
});

test('the other forms still need phone and surname, and never save a company or reason', () => {
  const r = checkLead({ ...form, company: 'X', topic: 'giza' });
  assert.ok(r.ok && r.lead.company === null && r.lead.topic === null);
  const bad = checkLead({ ...form, phone: '', last_name: '' });
  assert.ok(!bad.ok && bad.fields.includes('phone') && bad.fields.includes('last_name'));
});

test('emails and alerts of a lead without phone or surname', () => {
  const short: LeadSummary = {
    ...lead, last_name: null, phone: null, company: 'Estudio <López>', topicLabel: 'Home Office', campaignName: null,
  };
  assert.equal(fullName(short), 'Ana');
  const mail = ownerMail(short, 'https://crm/#/lead/1', null);
  assert.ok(!/null|undefined/.test(mail.subject + mail.html + mail.text));
  assert.ok(mail.html.includes('Estudio &lt;López&gt;') && mail.text.includes('Motivo: Home Office'));
  const alert = telegramMessage(short, 'Contacto', null, 'https://crm/#/lead/1').html;
  assert.ok(!/null|undefined/.test(alert) && alert.includes('No ha dejado teléfono'));
  assert.ok(whatsappValues(short, 'L').every((v) => typeof v === 'string' && v.length > 0));
});

test('the visitor gets the confirmation of the form they used, and a meeting request never sounds booked', () => {
  assert.ok(inquiryMail('Ana', 'contact', 'es').text.includes('a través de los datos facilitados'));
  assert.ok(inquiryMail('Ana', 'meeting', 'es').text.includes('no confirma una fecha'));
  assert.ok(inquiryMail('Ana', 'meeting', 'en').text.includes('does not confirm a date'));
});

/* ---------- addresses: change WEBSITE_URL / CRM_URL and everything follows ---------- */
function withSecrets<T>(secrets: Record<string, string>, run: () => T): T {
  const g = globalThis as { Deno?: unknown };
  g.Deno = { env: { get: (k: string) => secrets[k] } };
  try {
    return run();
  } finally {
    delete g.Deno;
  }
}

test('an address is accepted with and without www, whatever was typed after it', () => {
  assert.deepEqual(originsOf('https://www.pca.com/algo/'), ['https://www.pca.com', 'https://pca.com']);
  assert.deepEqual(originsOf('https://pca.com'), ['https://www.pca.com', 'https://pca.com']);
  assert.deepEqual(originsOf('https://www.pca.com.es'), ['https://www.pca.com.es', 'https://pca.com.es']);
  assert.deepEqual(originsOf('https://crm.pca.com/'), ['https://crm.pca.com']);
  assert.deepEqual(originsOf('https://pca.github.io/web/'), ['https://pca.github.io']);
});

test('without secrets: today\'s addresses', () => {
  assert.deepEqual(withSecrets({}, allowedOrigins), [
    'https://www.peydrocapitalalliance.com', 'https://peydrocapitalalliance.com', 'https://crm.peydrocapitalalliance.com',
  ]);
});

test('moving: the new addresses work everywhere, and the old one only while it is listed', () => {
  const secrets = { WEBSITE_URL: 'https://www.pca-nueva.com', CRM_URL: 'https://crm.pca-nueva.com' };
  withSecrets(secrets, () => {
    assert.deepEqual(allowedOrigins(), ['https://www.pca-nueva.com', 'https://pca-nueva.com', 'https://crm.pca-nueva.com']);
    assert.equal(crmUrl(), 'https://crm.pca-nueva.com/');
  });
  withSecrets({ ...secrets, ALLOWED_ORIGINS: 'https://www.peydrocapitalalliance.com/' }, () => {
    assert.ok(allowedOrigins().includes('https://www.peydrocapitalalliance.com'));
    assert.ok(allowedOrigins().includes('https://www.pca-nueva.com'));
  });
});

test('a mistyped address is ignored, it does not stop the forms', () => {
  const error = console.error;
  console.error = () => {};
  try {
    const origins = withSecrets({ ALLOWED_ORIGINS: 'pca nueva' }, allowedOrigins);
    assert.ok(origins.includes('https://www.peydrocapitalalliance.com'));
  } finally {
    console.error = error;
  }
});
