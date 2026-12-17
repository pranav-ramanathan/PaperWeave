// Sign-in. Better Auth owns the user, session, account and verification tables.
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { parseSetCookieHeader, toCookieOptions } from 'better-auth/cookies';
import { verifyJWT } from 'better-auth/crypto';
import { emailOTP, haveIBeenPwned, magicLink } from 'better-auth/plugins';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type pg from 'pg';
import { sendEmail } from './email.ts';
import { recordWaitlist } from './waitlist.ts';

type DeferMail = (send: () => Promise<void>) => void;
type Env = Record<string, string | undefined>;
/** `url` is the page that asks the person to confirm; `token` is only ever read by that page's action. */
type Link = { email: string; url: string; token: string };
export type SendLink = (to: Link & { otp: string }) => Promise<void>;
type SendMail = typeof sendEmail;

/**
 * Only ever send people to a path on this site. Browsers drop tab, newline and return from an
 * address, so `/<TAB>/host` leaves the site as `//host`: no control character or space is
 * allowed, nor a backslash. What is left must still be on this site once parsed.
 */
export const safePath = (next: unknown, fallback = '/projects') => {
  if (typeof next !== 'string' || !/^\/(?!\/)/.test(next)) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u0020\u007f]/.test(next)) return fallback;
  try {
    const url = new URL(next, 'http://x.invalid');
    if (url.origin !== 'http://x.invalid') return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
};

/**
 * What the email carries: a page that changes nothing until its button is pressed. The library's
 * own link signs in on a plain GET, which mail scanners make before the person sees the email.
 * `libraryUrl` is read only for where the person was going.
 */
export const confirmUrl = (
  base: string,
  token: string,
  libraryUrl: string,
  page = '/sign-in/confirm',
) => {
  let next: string | null = null;
  try {
    next = new URL(libraryUrl).searchParams.get('callbackURL');
  } catch {
    // no address, no destination
  }
  const url = new URL(page, base);
  url.searchParams.set('token', token);
  url.searchParams.set('next', safePath(next));
  return url.href;
};

export const SESSION_CACHE_SECONDS = 60;

/**
 * The cookies a call to the sign-in library asked to set, as a browser-ready list. A page cannot
 * set cookies, so the cache that `getSession` renews once it has run out is only renewed where
 * the caller can pass these on.
 */
export const cookiesToSet = (headers: Headers) => {
  // One cookie may be expired and then set again in one answer: the last is what a browser keeps.
  const last = new Map<string, { name: string; value: string; options: object }>();
  for (const line of headers.getSetCookie())
    for (const [name, c] of parseSetCookieHeader(line))
      last.set(name, { name, value: c.value, options: toCookieOptions(c) });
  return [...last.values()];
};

/**
 * A display name with no control characters (line breaks, tabs, escapes, and the Unicode line
 * and paragraph separators) and no more than 100 characters. A name is shown to other people and
 * could one day be put in an email header, where a line break would be an injection.
 */
export const cleanName = (name: unknown): string =>
  typeof name === 'string'
    ? name
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100)
    : '';

export const authOptions = (
  pool: pg.Pool,
  queueLink: (link: Link) => Promise<void>,
  env: Env = process.env,
  deferMail: DeferMail = (send) => void send(),
  send: SendMail = sendEmail,
) => {
  const base = env.BETTER_AUTH_URL ?? '';
  /** An address that may not join is put on the waitlist and, the first time, told so. */
  const joinWaitlist = async (email: string) => {
    const limit = Number(env.WAITLIST_NOTICES_PER_HOUR);
    const notify = await recordWaitlist(
      pool,
      email,
      Number.isInteger(limit) && limit >= 0 ? limit : 20,
    ).catch(() => {
      console.error('Could not record a waitlist request.');
      return false;
    });
    if (notify)
      deferMail(async () => {
        await send(
          email,
          'PaperWeave waitlist',
          "You're on the PaperWeave waitlist; we'll email you when your invitation is ready.",
        ).catch(() => console.error('Could not send a waitlist notice.'));
      });
  };
  /**
   * An email about a password account, within the limits sign-in links have: the burst and the
   * spacing for one address, and the hour's cap for all. Each kind is counted apart from the
   * others and from the links, so that asking for one cannot hold up another. Past a limit
   * nothing is sent and nothing is said: the answer to the request must not tell who has an
   * account, and whoever is refused was sent the same email in the last few minutes.
   */
  const sendAccountMail = async (kind: string, email: string, subject: string, text: string) => {
    const counted = `${kind} ${email}`;
    if ((await maySendSignInLink(pool, counted, perHour(env))) !== 'ok') {
      console.warn(`${kind} email not sent to ${hiddenAddress(email)}: over the limit`);
      return;
    }
    deferMail(async () => {
      try {
        await send(email, subject, text);
      } catch {
        console.error(`Could not send a ${kind} email.`);
        await forgetSignInLink(pool, counted).catch(() =>
          console.error('Could not release a sign-in mail reservation.'),
        );
      }
    });
  };
  return {
    database: pool,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    // UUIDs, so our own tables can reference users with a real foreign key type.
    advanced: {
      database: { generateId: 'uuid' },
      // A client's address is only ever read from the one header an operator names as set by
      // their own proxy (TRUSTED_IP_HEADER). Any client can send `x-forwarded-for`, so by default
      // no address is read at all.
      ipAddress: trustedHeader(env)
        ? { ipAddressHeaders: [trustedHeader(env)!] }
        : { disableIpTracking: true },
    },
    // Limits by client address need a trustworthy address, so they are on only with
    // TRUSTED_IP_HEADER. Without it the limits are the ones below on the address written to and
    // on all sign-in emails together. Kept in the database, so that every instance of the web
    // app counts the same clients (the table is made with the others, used or not).
    rateLimit: {
      enabled: Boolean(trustedHeader(env)),
      storage: 'database',
      customRules: {
        // A request without a usable single address in the header is not counted at all: the
        // library would put every such request in one bucket shared by everyone.
        '/**': (req: Request, rule: { window: number; max: number }) =>
          isIP(req.headers.get(trustedHeader(env) ?? '')?.trim() ?? '') ? rule : false,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email' || typeof ctx.body?.email !== 'string') return;
        if ((await passwordTries(pool, ctx.body.email)) >= PASSWORD_TRIES)
          throw new APIError('TOO_MANY_REQUESTS', { message: PASSWORD_REFUSED });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/magic-link') ctx.setHeader('X-PaperWeave-Email-OTP', '1');
        // Expiration or lockout would reveal which addresses received a code.
        const error = ctx.context.returned;
        // A wrong password, or an address with none, is counted against the address.
        if (
          ctx.path === '/sign-in/email' &&
          isAPIError(error) &&
          error.statusCode === 401 &&
          typeof ctx.body?.email === 'string'
        )
          await countWrongPassword(pool, ctx.body.email);
        // One answer for an account made, an address that has one already and an address that may
        // not join: the library's own answers differ in the name as stored and in the fields.
        if (ctx.path === '/sign-up/email' && !isAPIError(error))
          return Response.json({ status: true });
        if (
          ctx.request &&
          ctx.path === '/sign-in/email-otp' &&
          isAPIError(error) &&
          ['INVALID_OTP', 'OTP_EXPIRED', 'TOO_MANY_ATTEMPTS'].includes(error.body?.code ?? '')
        )
          return Response.json(
            { code: 'INVALID_OTP', message: 'Invalid or expired code.' },
            { status: 400 },
          );
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            // The one gate for every way in. An invitation can expire between sending the email
            // and using either credential; a password sign-up has asked nothing before this.
            const allow = signUpAllow(env);
            if (allow && !(await mayJoin(pool, user.email, allow))) {
              // The sign-up form answers a 403 from here as it answers an account made.
              if (ctx?.path === '/sign-up/email') {
                console.warn(`sign-up refused for ${hiddenAddress(user.email)}: not invited`);
                await joinWaitlist(user.email);
              }
              throw new APIError('FORBIDDEN', { message: 'Sign-in is unavailable.' });
            }
            return { data: { ...user, name: cleanName(user.name), image: null } };
          },
        },
        update: {
          before: async (user) => {
            if (user.image !== undefined)
              throw new APIError('BAD_REQUEST', { message: 'Profile images cannot be changed.' });
            return { data: 'name' in user ? { ...user, name: cleanName(user.name) } : user };
          },
        },
      },
    },
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      // Pages and actions are read with the session as the browser last kept it, for up to
      // this many seconds, without asking the database who is signed in. It costs this: a
      // session ended on another device goes on working in this browser for pages and actions
      // for up to this long. What it does not touch: who may do what on a paper (`authorize`
      // reads the database each time), the sync server (it checks the database itself), and
      // signing out in this browser (the cookies are cleared, and without the session cookie
      // the cache is not read). A fixed value, not a setting: docs/settings.md.
      cookieCache: { enabled: true, maxAge: SESSION_CACHE_SECONDS },
    },
    emailAndPassword: {
      enabled: true,
      // No session until the address is confirmed: whoever signs up must own it.
      requireEmailVerification: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const url = new URL('/reset-password', base);
        url.searchParams.set('token', token);
        await sendAccountMail(
          'password reset',
          user.email,
          'Choose a new PaperWeave password',
          `To choose a new password for PaperWeave, go to this page:\n\n${url.href}\n\nThe link works once and expires in an hour. If you did not ask for it, ignore this email: your password stays as it is.`,
        );
      },
      // The reset link went to the address, so whoever used it owns the address. This is also how
      // an account made with a sign-in link gets a password, and how a lost confirmation is
      // made up for.
      onPasswordReset: async ({ user }) => {
        await pool.query(
          'update "user" set "emailVerified" = true where id = $1 and not "emailVerified"',
          [user.id],
        );
      },
      // The form says "check your email" whoever asks; the owner of the address is told why
      // no confirmation came.
      onExistingUserSignUp: async ({ user }) => {
        await sendAccountMail(
          'sign-up',
          user.email,
          'You already have a PaperWeave account',
          `Someone, probably you, tried to create a PaperWeave account with this address, which already has one.\n\nTo sign in with a link or a code, go to:\n\n${new URL('/sign-in', base).href}\n\nTo sign in with a password, choose one at:\n\n${new URL('/reset-password', base).href}\n\nIf this was not you, ignore this email: nothing has changed.`,
        );
      },
    },
    emailVerification: {
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url, token }) => {
        await sendAccountMail(
          'sign-up',
          user.email,
          'Confirm your email address for PaperWeave',
          `To finish creating your PaperWeave account, go to this page and enter the password you chose:\n\n${confirmUrl(base, token, url, '/sign-up/confirm')}\n\nThe link expires in an hour. If you did not create an account, ignore this email: without the password, the link confirms nothing.`,
        );
      },
    },
    // The library's own links act on a plain GET: signing in, and confirming an address. Neither
    // is reachable through the handler; the confirm pages' actions call `magicLinkVerify` and
    // `confirmSignUp` directly. A confirmation is asked for again by resetting the password.
    // Only the combined email can issue a code. The other OTP flows are unused.
    disabledPaths: [
      '/magic-link/verify',
      '/verify-email',
      '/send-verification-email',
      '/email-otp/send-verification-otp',
      '/email-otp/check-verification-otp',
      '/email-otp/verify-email',
      '/email-otp/request-password-reset',
      '/forget-password/email-otp',
      '/email-otp/reset-password',
      '/email-otp/request-email-change',
      '/email-otp/change-email',
    ],
    plugins: [
      // Asks haveibeenpwned.com whether a new password is in a known leak, sending the first five
      // characters of its SHA-1 hash. Off unless asked for: it is a call to another service.
      ...(env.PASSWORD_LEAK_CHECK === 'on'
        ? [
            haveIBeenPwned({
              customPasswordCompromisedMessage:
                'That password has appeared in a data leak, so it is not safe to use. Choose a different one.',
            }),
          ]
        : []),
      emailOTP({
        otpLength: 6,
        expiresIn: 15 * 60,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        rateLimit: { window: 60, max: 5 },
        sendVerificationOTP: async () => {},
      }),
      magicLink({
        // The link is the credential: store only its hash.
        storeToken: 'hashed',
        expiresIn: 15 * 60,
        sendMagicLink: async ({ email, url, token }) => {
          const allow = signUpAllow(env);
          const waitlisted = !!allow && !(await mayJoin(pool, email, allow));
          const may = await maySendSignInLink(pool, email, perHour(env), waitlisted);
          if (may === 'address')
            throw new APIError('TOO_MANY_REQUESTS', { message: ADDRESS_REFUSED });
          if (may === 'busy') throw new APIError('TOO_MANY_REQUESTS', { message: BUSY_REFUSED });

          if (waitlisted) {
            console.warn(`sign-in link not sent to ${hiddenAddress(email)}: not invited`);
            await joinWaitlist(email);
            return;
          }
          await queueLink({ email, url: confirmUrl(base, token, url), token });
        },
      }),
    ],
  } satisfies BetterAuthOptions;
};

export const createAuth = (
  pool: pg.Pool,
  sendLink: SendLink,
  env: Env = process.env,
  deferMail: DeferMail = (send) => void send(),
  send: SendMail = sendEmail,
) => {
  const queueLink = async (link: Link): Promise<void> => {
    const otp = await auth.api.createVerificationOTP({
      body: { email: link.email, type: 'sign-in' },
    });
    deferMail(async () => {
      try {
        await sendLink({ ...link, otp });
      } catch {
        console.error('Could not send a sign-in link.');
        await forgetSignInLink(pool, link.email).catch(() =>
          console.error('Could not release a sign-in mail reservation.'),
        );
      }
    });
  };
  const auth = betterAuth(authOptions(pool, queueLink, env, deferMail, send));
  return auth;
};
export type Auth = ReturnType<typeof createAuth>;

/** Links to one address: a burst of this many, then one more each `SIGN_IN_SPACING_MINUTES`. */
export const SIGN_IN_BURST = 3;
export const SIGN_IN_SPACING_MINUTES = 6;
/** Sign-in emails sent to anyone in an hour, when SIGN_IN_EMAILS_PER_HOUR does not say. */
export const SIGN_IN_EMAILS_PER_HOUR = 500;

export const ADDRESS_REFUSED =
  'A sign-in link was sent to this address a few minutes ago. Use the newest email, or try again in a few minutes.';
export const BUSY_REFUSED =
  'Sign-in emails are being sent at the most this service allows for the hour. Try again in a little while.';
/** Wrong passwords for one address in `PASSWORD_TRIES_MINUTES` before the next is not looked at. */
export const PASSWORD_TRIES = 10;
export const PASSWORD_TRIES_MINUTES = 15;
export const PASSWORD_REFUSED =
  'Too many wrong passwords for this address. Try again in a few minutes, or use a sign-in link instead.';

/**
 * Who may be sent a sign-in link (SIGNUP_ALLOW: addresses and `@domain` entries, comma-separated),
 * or null for anyone. Unset, anyone may in development and nobody new may in production.
 */
export const signUpAllow = (env: Env): string[] | null => {
  if (env.SIGNUP_ALLOW === undefined && env.NODE_ENV !== 'production') return null;
  return (env.SIGNUP_ALLOW ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
};
const listed = (allow: string[], email: string) => {
  const address = email.trim().toLowerCase();
  return allow.some((a) => (a.startsWith('@') ? address.endsWith(a) : address === a));
};

/**
 * Whether an address may be sent a sign-in link while sign-up is closed: it has an account, it is
 * listed, approved on the waitlist, or holds an unused invitation from someone on the list.
 * Only a listed person's invitations count, so invitees cannot let in others in turn.
 */
export async function mayJoin(pool: pg.Pool, email: string, allow: string[]): Promise<boolean> {
  if (listed(allow, email)) return true;
  const { rows } = await pool.query<{ known: boolean; inviters: string[] }>(
    `select exists (select 1 from "user" where lower(email) = $1)
       as known,
       array(select u.email from invitations i join "user" u on u.id = i.invited_by
             where i.email = $1 and i.accepted_at is null and i.expires_at > now()) as inviters`,
    [email.trim().toLowerCase()],
  );
  if (rows[0].known || rows[0].inviters.some((by) => listed(allow, by))) return true;
  const approved = await pool
    .query('select 1 from waitlist where email = $1 and approved_at is not null', [
      email.trim().toLowerCase(),
    ])
    .catch(() => {
      console.error('Could not check waitlist approval.');
      return null;
    });
  return Boolean(approved?.rowCount);
}

/** The header an operator has said their own proxy sets to the client's address, if any. */
const trustedHeader = (env: Env) => env.TRUSTED_IP_HEADER?.trim().toLowerCase() || undefined;
const perHour = (env: Env) => {
  const n = Number(env.SIGN_IN_EMAILS_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : SIGN_IN_EMAILS_PER_HOUR;
};

const addressHash = (email: string) =>
  createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

/**
 * Wrong passwords tried for an address in the last `PASSWORD_TRIES_MINUTES`, whoever tried them
 * and whether or not it has an account. Kept with the sign-in links (a hash, for a day), marked
 * as no email, so that they take nothing from the hour's cap. Only the password is held up: a
 * sign-in link is counted apart, so nobody can be shut out of their account this way.
 */
const passwordTries = async (pool: pg.Pool, email: string) =>
  Number(
    (
      await pool.query(
        `select count(*) as n from sign_in_links
         where email_hash = $1 and sent_at > now() - make_interval(mins => $2)`,
        [addressHash(`password ${email}`), PASSWORD_TRIES_MINUTES],
      )
    ).rows[0].n,
  );

const countWrongPassword = (pool: pg.Pool, email: string) =>
  pool.query('insert into sign_in_links (email_hash, waitlisted) values ($1, true)', [
    addressHash(`password ${email}`),
  ]);

/**
 * Confirm the address of a password account and start a session: what the button on the page in
 * the sign-up email does. It takes the emailed link and the password chosen at sign-up, both.
 * Anyone can sign up with an address that is not theirs; if the link alone confirmed it, its
 * owner pressing the button would make a stranger's password work. With the password asked for,
 * only whoever chose it and can read the address's mail can confirm.
 *
 * 'invalid': the link is not the service's own, has expired, or is for an account with no
 * password (its owner signed in by link since, which removed it). 'wrong': not the password;
 * nothing is confirmed, and it counts as a wrong password at sign-in does. 'held': too many of
 * those, so the password was not looked at.
 */
export async function confirmSignUp(
  auth: Auth,
  pool: pg.Pool,
  token: string,
  password: string,
  headers: Headers,
): Promise<Headers | 'invalid' | 'wrong' | 'held'> {
  const context = await auth.$context;
  // The signature first: without the emailed link, no password is looked at.
  const email = (await verifyJWT<{ email?: unknown }>(token, context.secret))?.email;
  if (typeof email !== 'string') return 'invalid';
  if ((await passwordTries(pool, email)) >= PASSWORD_TRIES) return 'held';
  const found = await context.internalAdapter.findUserByEmail(email, { includeAccounts: true });
  const hash = found?.accounts.find((a) => a.providerId === 'credential')?.password;
  if (!hash) return 'invalid';
  if (!(await context.password.verify({ hash, password }))) {
    await countWrongPassword(pool, email);
    return 'wrong';
  }
  try {
    return (await auth.api.verifyEmail({ query: { token }, headers, returnHeaders: true })).headers;
  } catch {
    return 'invalid';
  }
}

/** Take the newest sign-in link off the record for an address: it was not sent after all. */
export async function forgetSignInLink(pool: pg.Pool, email: string): Promise<void> {
  await pool.query(
    `delete from sign_in_links where ctid = (
       select ctid from sign_in_links where email_hash = $1 and not waitlisted order by sent_at desc limit 1
     )`,
    [addressHash(email)],
  );
}

/**
 * Whether one more sign-in link may be sent to an address now, and if so, on record that it
 * was. Two limits, neither of which depends on who asks (so that nobody can use the service to
 * fill an inbox, and nobody can shut someone else out):
 * - one address: a burst of `SIGN_IN_BURST`, then one more every `SIGN_IN_SPACING_MINUTES`. A
 *   link lives 15 minutes, so whoever is refused has been sent one in the last few minutes,
 *   which is still good. (Counting links per hour instead let ten requests lock an address
 *   out for most of the hour.)
 * - all addresses: `perHour` emails in an hour, for the cost of the mail service.
 * Only a hash of the address is kept, and only for a day. 'address' and 'busy' say which limit
 * refused.
 */
export async function maySendSignInLink(
  pool: pg.Pool,
  email: string,
  perHour = SIGN_IN_EMAILS_PER_HOUR,
  waitlisted = false,
): Promise<'ok' | 'address' | 'busy'> {
  const hash = addressHash(email);
  const client = await pool.connect();
  try {
    await client.query('begin');
    // One decision at a time: two requests must not both see room for one more.
    await client.query('select pg_advisory_xact_lock(7265002)');
    await client.query("delete from sign_in_links where sent_at < now() - interval '1 day'");
    const { rows } = await client.query<{ at: number; now: number }>(
      `select extract(epoch from sent_at)::float8 as at, extract(epoch from now())::float8 as now
       from sign_in_links where email_hash = $1 order by sent_at`,
      [hash],
    );
    // A bucket that holds the burst and fills by one each spacing, emptied by one for each send.
    const spacing = SIGN_IN_SPACING_MINUTES * 60;
    let tokens = SIGN_IN_BURST;
    let last = rows[0]?.at ?? 0;
    for (const { at } of rows) {
      tokens = Math.min(SIGN_IN_BURST, tokens + (at - last) / spacing) - 1;
      last = at;
    }
    const now = rows[0]?.now ?? 0;
    tokens = Math.min(SIGN_IN_BURST, tokens + (now - last) / spacing);
    let answer: 'ok' | 'address' | 'busy' = 'ok';
    if (rows.length && tokens < 1) answer = 'address';
    else {
      const { rows: n } = await client.query<{ n: string }>(
        "select count(*) as n from sign_in_links where not waitlisted and sent_at > now() - interval '1 hour'",
      );
      if (Number(n[0].n) >= perHour) answer = 'busy';
    }
    if (answer === 'ok')
      await client.query('insert into sign_in_links (email_hash, waitlisted) values ($1, $2)', [
        hash,
        waitlisted,
      ]);
    await client.query('commit');
    return answer;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The address a sign-in token was issued for, partly hidden, or null if there is no such token
 * or it has expired. Only reads: showing the confirm page must not use the token up. Anyone
 * with the token has the email it came in, so they know the address; the page is reachable
 * without signing in, so it shows the first letter and the domain, not the whole address.
 */
export async function signInLinkAddress(auth: Auth, token: string): Promise<string | null> {
  const stored = createHash('sha256').update(token).digest('base64url');
  const context = await auth.$context;
  const row = await context.internalAdapter.findVerificationValue(`magic-link:${stored}`);
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  try {
    return hiddenAddress(JSON.parse(row.value).email);
  } catch {
    return null;
  }
}

/**
 * Whether a password reset link can still be used. Only reads, as `signInLinkAddress` does: the
 * page that asks for the new password says so first if the link is spent.
 */
export async function resetLinkGood(auth: Auth, token: string): Promise<boolean> {
  const context = await auth.$context;
  const row = await context.internalAdapter.findVerificationValue(`reset-password:${token}`);
  return Boolean(row && row.expiresAt.getTime() > Date.now());
}

/**
 * The address an emailed confirmation is for, partly hidden, or null if it cannot be read. Read
 * without checking the signature: this is only what the confirm page shows, and the page's action
 * is what checks it.
 */
export const confirmationAddress = (token: string): string | null => {
  try {
    return hiddenAddress(
      JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).email,
    );
  } catch {
    return null;
  }
};

/**
 * An address as a page that anyone can open shows it: the first letter and the domain. Enough
 * for its owner to know it; not the whole address for whoever was forwarded a link.
 */
export const hiddenAddress = (email: unknown): string | null => {
  const address = String(email ?? '');
  const at = address.lastIndexOf('@');
  return at > 0 ? `${address[0]}…${address.slice(at)}` : null;
};

/**
 * The token in a path that is an invitation's own address and nothing more, or null. A token is
 * 32 random bytes in base64url (`invite`); anything else is not looked up.
 */
export const invitationToken = (path: unknown): string | null =>
  (typeof path === 'string' && /^\/invitations\/([A-Za-z0-9_-]{43})$/.exec(path)?.[1]) || null;
