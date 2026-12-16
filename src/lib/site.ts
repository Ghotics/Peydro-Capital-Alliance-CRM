/* Where the public website lives, and the address each campaign's QR code / link opens.
   The website's address is VITE_WEBSITE_URL in .env.production (the only place to change it here).
   Printed QR codes keep the address they were made with: after a change of domain, the old one must forward to
   the new one (see docs/migration.md in the website repo). */
import type { Campaign, CampaignForm } from './types';

export const WEBSITE_URL = ((import.meta.env.VITE_WEBSITE_URL as string | undefined) ?? '').replace(/\/+$/, '');

/** The page each campaign opens. These addresses are on printed QR codes, so the website keeps them working for good
    (its build fails if one is missing: campaignEntry in src/i18n/routes.ts there). Don't change them;
    the website can send them on to wherever the form lives now, as it does with /giza/. */
const FORM_PATH: Record<CampaignForm, string> = {
  giza: '/giza/',
  business_office: '/asesoramiento/',
  quick: '/contacto-rapido/',
};

export function campaignUrl(c: Pick<Campaign, 'code' | 'form'>): string {
  return `${WEBSITE_URL}${FORM_PATH[c.form]}?c=${encodeURIComponent(c.code)}`;
}

/** Codes allowed by the database: lower-case letters, numbers, - and _ (max 40). */
export const CODE_PATTERN = /^[a-z0-9_-]{1,40}$/;

/** "Renta 92 · Edificio 14" -> "renta-92-edificio-14" */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}
