// Run once when the server starts (not when the app is built).
export function register() {
  // Sign-in is by email: mail from the development default would be refused or filed as spam,
  // and then nobody could sign in. Next.js only logs an error thrown here and serves anyway, so
  // the server stops itself.
  if (process.env.NODE_ENV === 'production' && !process.env.EMAIL_FROM) {
    console.error(
      'EMAIL_FROM is not set. Set it to an address the mail service may send from, for example "PaperWeave <no-reply@your.domain>" (docs/settings.md).',
    );
    process.exit(1);
  }
}
