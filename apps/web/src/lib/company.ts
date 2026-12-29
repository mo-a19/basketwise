import 'server-only';

/**
 * Who runs the site. Set these before launch: the policy pages say "draft"
 * until a name, an address and an email are all present.
 */
const text = (name: string) => process.env[name]?.trim() || null;

export function getCompany() {
  const company = { name: text('COMPANY_NAME'), address: text('COMPANY_ADDRESS'), number: text('COMPANY_NUMBER'), email: text('CONTACT_EMAIL') };
  return { ...company, complete: Boolean(company.name && company.address && company.email) };
}
