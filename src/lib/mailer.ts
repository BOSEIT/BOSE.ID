import nodemailer from 'nodemailer';

// Satu tempat buat transport email semua API route.
// Kalau RESEND_API_KEY di-set, kirim lewat Resend dari domain bose.id (SPF/DKIM-nya
// ada di Route 53 bose.id) — Gmail Workspace bettersound.co.id SPF-nya nggak ngizinin
// smtp.gmail.com, jadi email dari situ masuk spam & gambar/logo diblok. Tanpa key,
// tetap jalan lewat Gmail SMTP kayak sebelumnya. Balasan pelanggan tetap ke inbox CS
// (SMTP_EMAIL) lewat Reply-To.

const useResend = () => !!process.env.RESEND_API_KEY;

export const mailConfigured = () =>
  useResend() || !!(process.env.SMTP_EMAIL && process.env.SMTP_PASSWORD);

export const createMailTransport = () =>
  useResend()
    ? nodemailer.createTransport({
        host: 'smtp.resend.com',
        port: 465,
        secure: true,
        auth: { user: 'resend', pass: process.env.RESEND_API_KEY },
      })
    : nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: process.env.SMTP_EMAIL, pass: process.env.SMTP_PASSWORD },
      });

export const mailFrom = (name: string) => {
  const address = useResend()
    ? process.env.MAIL_FROM_ADDRESS || 'noreply@bose.id'
    : process.env.SMTP_EMAIL;
  return `"${name}" <${address}>`;
};

export const mailReplyTo = () => process.env.SMTP_EMAIL || undefined;
