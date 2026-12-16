/* The texts of every email and team alert (WhatsApp, Telegram). Plain functions (no network), so they can be tested on their own.
   Team texts are in Spanish (the CRM is Spanish only); the visitor gets Spanish or English like the page they used. */

export interface LeadSummary {
  first_name: string;
  /** Empty when someone typed a single word in the contact or meeting form. */
  last_name: string | null;
  email: string;
  /** Optional in the contact and meeting forms. */
  phone: string | null;
  message: string | null;
  /** Contact and meeting forms only. */
  company?: string | null;
  topicLabel?: string | null;
  departmentLabel: string;
  campaignName: string | null;
}

export interface Mail {
  subject: string;
  html: string;
  text: string;
}

export function fullName(lead: Pick<LeadSummary, 'first_name' | 'last_name'>): string {
  return [lead.first_name, lead.last_name].filter(Boolean).join(' ');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const wrap = (body: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#221c12;max-width:560px">${body}` +
  `<p style="color:#6a5e4b;font-size:12px;margin-top:28px">Peydró Capital Alliance</p></div>`;

const button = (href: string, label: string) =>
  `<p style="margin:22px 0"><a href="${escapeHtml(href)}" style="background:#9a7636;color:#fdfaf3;padding:10px 18px;` +
  `border-radius:999px;text-decoration:none;font-weight:bold">${escapeHtml(label)}</a></p>`;

function leadLines(lead: LeadSummary): { html: string; text: string } {
  const rows: [string, string][] = [
    ['Nombre', fullName(lead)],
    ['Departamento', lead.departmentLabel],
    ['Email', lead.email],
    ['Teléfono', lead.phone ?? 'No lo ha dejado'],
  ];
  if (lead.company) rows.push(['Empresa', lead.company]);
  if (lead.topicLabel) rows.push(['Motivo', lead.topicLabel]);
  if (lead.campaignName) rows.push(['Campaña', lead.campaignName]);
  const html =
    '<table style="border-collapse:collapse">' +
    rows
      .map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:#6a5e4b">${k}</td><td>${escapeHtml(v)}</td></tr>`)
      .join('') +
    '</table>' +
    (lead.message
      ? `<p style="background:#f4eee2;padding:10px 12px;border-radius:8px;white-space:pre-wrap">${escapeHtml(lead.message)}</p>`
      : '');
  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + (lead.message ? `\n\n${lead.message}` : '');
  return { html, text };
}

/** To the specialist a lead was assigned to (new from the website, or reassigned in the CRM). */
export function assignedMail(lead: LeadSummary, link: string, isNew: boolean): Mail {
  const subject = isNew
    ? `Nuevo lead: ${fullName(lead)} · ${lead.departmentLabel}`
    : `Te han asignado un lead: ${fullName(lead)}`;
  const intro = isNew ? 'Ha llegado un lead nuevo y está asignado a ti.' : 'Te han asignado este lead en el CRM.';
  const lines = leadLines(lead);
  return {
    subject,
    html: wrap(`<p>${intro}</p>${lines.html}${button(link, 'Abrir en el CRM')}`),
    text: `${intro}\n\n${lines.text}\n\nAbrir en el CRM: ${link}`,
  };
}

/** To the owners (and NOTIFY_EXTRA_EMAILS): every new lead, with who it went to. */
export function ownerMail(lead: LeadSummary, link: string, assigneeName: string | null): Mail {
  const lines = leadLines(lead);
  const intro = assigneeName
    ? `Ha llegado un lead nuevo. Está asignado a ${assigneeName}.`
    : 'Ha llegado un lead nuevo que no tiene responsable.';
  const tag = assigneeName ? `→ ${assigneeName}` : 'sin asignar';
  return {
    subject: `Nuevo lead: ${fullName(lead)} · ${lead.departmentLabel} (${tag})`,
    html: wrap(`<p>${escapeHtml(intro)}</p>${lines.html}${button(link, 'Abrir en el CRM')}`),
    text: `${intro}\n\n${lines.text}\n\nAbrir en el CRM: ${link}`,
  };
}

/** To the visitor, right after sending a form. */
export function visitorMail(firstName: string, departmentLabel: string, lang: 'es' | 'en'): Mail {
  if (lang === 'en') {
    const body =
      `Hello ${firstName},\n\nThank you for contacting Peydró Capital Alliance. We have received your request ` +
      `(${departmentLabel}) and a member of the team will get back to you shortly by phone or email.\n\n` +
      `If you need to add anything, simply reply to this email.`;
    return {
      subject: 'We have received your request · Peydró Capital Alliance',
      html: wrap(body.split('\n\n').map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')),
      text: body,
    };
  }
  const body =
    `Hola ${firstName}:\n\nGracias por contactar con Peydró Capital Alliance. Hemos recibido tu solicitud ` +
    `(${departmentLabel}) y una persona del equipo te contactará pronto por teléfono o por correo.\n\n` +
    `Si quieres añadir algo, responde a este correo.`;
  return {
    subject: 'Hemos recibido tu solicitud · Peydró Capital Alliance',
    html: wrap(body.split('\n\n').map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')),
    text: body,
  };
}

/** To the visitor, after the contact or meeting form (texts of PCA's specification, December 2026).
    For a meeting it is the "acuse de recepción": it must not sound like a booked date. */
export function inquiryMail(firstName: string, form: 'contact' | 'meeting', lang: 'es' | 'en'): Mail {
  const meeting = form === 'meeting';
  const [subject, hello, received, next, reply] =
    lang === 'en'
      ? [
          meeting ? 'We have received your meeting request' : 'We have received your enquiry',
          `Hello ${firstName},`,
          meeting
            ? 'We have received your request for an institutional meeting with Peydró Capital Alliance.'
            : 'We have received your enquiry.',
          meeting
            ? 'PCA will contact you to arrange the meeting. This message does not confirm a date.'
            : 'We will contact you using the details you provided.',
          'If you need to add anything, simply reply to this email.',
        ]
      : [
          meeting ? 'Hemos recibido tu solicitud de reunión' : 'Hemos recibido tu consulta',
          `Hola ${firstName}:`,
          meeting
            ? 'Hemos recibido tu solicitud de reunión institucional con Peydró Capital Alliance.'
            : 'Hemos recibido tu consulta.',
          meeting
            ? 'PCA se pondrá en contacto contigo para coordinar la reunión. Este mensaje no confirma una fecha.'
            : 'Nos pondremos en contacto contigo a través de los datos facilitados.',
          'Si quieres añadir algo, responde a este correo.',
        ];
  const paragraphs = [hello, received, next, reply];
  return {
    subject: `${subject} · Peydró Capital Alliance`,
    html: wrap(paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')),
    text: paragraphs.join('\n\n'),
  };
}

/** WhatsApp template values, in order: {{1}} department, {{2}} name, {{3}} phone, {{4}} CRM link. */
export function whatsappValues(lead: LeadSummary, link: string): string[] {
  return [lead.departmentLabel, fullName(lead), lead.phone ?? 'sin teléfono', link];
}

export interface TelegramMessage {
  /** Telegram "HTML" text: only <b> is used, everything the visitor typed is escaped. */
  html: string;
  /** Where the "Abrir en el CRM" button goes. */
  link: string;
}

/** Team group alert for a new lead. Kept short on purpose: name, department, phone, campaign, who has it.
    Email and message stay in the CRM, behind the button. */
export function telegramMessage(
  lead: LeadSummary,
  formLabel: string,
  assigneeName: string | null,
  link: string,
): TelegramMessage {
  const lines = [
    `🆕 <b>Nuevo lead · ${escapeHtml(formLabel)}</b>`,
    escapeHtml(lead.departmentLabel),
    '',
    `👤 <b>${escapeHtml(fullName(lead))}</b>`,
    lead.phone ? `📞 ${escapeHtml(lead.phone)}` : '📞 No ha dejado teléfono: responder por correo',
  ];
  if (lead.company) lines.push(`🏢 ${escapeHtml(lead.company)}`);
  if (lead.topicLabel) lines.push(`💬 ${escapeHtml(lead.topicLabel)}`);
  if (lead.campaignName) lines.push(`📍 ${escapeHtml(lead.campaignName)}`);
  lines.push(assigneeName ? `➡️ Responsable: ${escapeHtml(assigneeName)}` : '⚠️ Sin responsable');
  return { html: lines.join('\n'), link };
}
