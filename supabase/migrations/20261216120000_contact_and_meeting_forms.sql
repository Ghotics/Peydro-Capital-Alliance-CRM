-- NOT APPLIED YET — waiting for review.
-- Apply it BEFORE deploying the server functions and the CRM of the same pull request. It only adds and relaxes:
-- the current website, functions and CRM keep working with it.
--
-- The website's two institutional forms (specification of December 2026):
--   'contact'  /contacto            "Envíanos un mensaje"
--   'meeting'  /solicitar-reunion   "Solicita una reunión"
-- They ask for the full name in one box, company (optional), a reason, and the phone is optional.

-------------------------------------------------------------------------------
-- 1. Leads: the two forms, company and reason; phone and surname can be empty in these two forms only
-------------------------------------------------------------------------------
alter table public.leads drop constraint if exists leads_form_check;
alter table public.leads add constraint leads_form_check
  check (form in ('giza', 'business_office', 'quick', 'contact', 'meeting'));

alter table public.leads
  add column company text,
  add column topic   text;
alter table public.leads
  add constraint leads_company_check check (char_length(company) between 1 and 160),
  add constraint leads_topic_check   check (topic in ('business_office', 'home_office', 'giza', 'general', 'other'));

alter table public.leads alter column phone drop not null;
alter table public.leads alter column last_name drop not null;
alter table public.leads add constraint leads_required_by_form check (
  case
    when form in ('contact', 'meeting') then topic is not null
    else phone is not null and last_name is not null
  end
);

comment on column public.leads.company is 'Company or organisation (contact and meeting forms).';
comment on column public.leads.topic   is 'Reason chosen in the contact and meeting forms.';
comment on column public.leads.department is
  'Filled in automatically: area for Business Office leads, otherwise the form (giza / quick / contact / meeting). Used by the access rules.';

-------------------------------------------------------------------------------
-- 2. Team: 'contact' and 'meeting' can be given to a person like any other department (Equipo page).
--    Until someone has them, these leads stay "Sin asignar" and only the owners see them.
-------------------------------------------------------------------------------
alter table public.team_members drop constraint if exists team_members_areas_check;
alter table public.team_members add constraint team_members_areas_check check (
  areas <@ array['giza', 'planificacion-financiera', 'tecnologia', 'telecomunicaciones', 'marketing', 'consulta',
                 'quick', 'contact', 'meeting']::text[]
);
