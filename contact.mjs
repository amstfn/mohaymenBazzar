export function contactDomain(value) {
  if (typeof value !== 'string' || value.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value)) {
    throw new Error('MARKETPLACE_CONTACT_DOMAIN must be a valid organizational email domain');
  }
  return value.toLowerCase();
}

export function publicContact(value, domain) {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  if (email.length > 120 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const match = /^([a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*)@([a-z0-9.-]+)$/i.exec(email);
  if (!match || match[1].length > 64 || match[2].toLowerCase() !== domain) return null;
  return match[1] + '@' + domain;
}
