import nodemailer from 'nodemailer';

export async function sendEmail(to: string, subject: string, text: string) {
  const url = process.env.SMTP_URL;
  if (!url) throw new Error('SMTP_URL is not set');
  const from = process.env.EMAIL_FROM ?? 'PaperWeave <no-reply@localhost>';
  // A mail server that does not answer must not hold up the person who asked for the email for
  // longer than this. (Given with the URL in one object: the options a URL does not set apply.)
  const transport = nodemailer.createTransport({
    url,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transport.sendMail({ from, to, subject, text });
}
