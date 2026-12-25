const BLOCKED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'mailinator.com',
  'tempmail.com',
  'guerrillamail.com',
  '10minutemail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'throwawaymail.com',
  'fakeinbox.com',
]);

/** Domain email palsu/disposable yang dipakai buat bikin akun/order tanpa jejak nyata (bukan filter kata "test"). */
export function isBlockedEmailDomain(email: string): boolean {
  const domain = String(email || '').trim().toLowerCase().split('@')[1];
  return Boolean(domain && BLOCKED_DOMAINS.has(domain));
}
