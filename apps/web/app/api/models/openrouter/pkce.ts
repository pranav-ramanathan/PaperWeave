import { baseUrl } from '../../../../lib/server';

export function verifierCookie() {
  const secure = new URL(baseUrl()).protocol === 'https:';
  return {
    name: secure ? '__Host-paperweave-openrouter' : 'paperweave-openrouter',
    secure,
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
  };
}
