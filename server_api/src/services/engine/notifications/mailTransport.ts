import nodemailer, { type SendMailOptions } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import type { MailEnvironment } from "./mailSender.js";

export interface MailTransport {
  sendMail(message: SendMailOptions): Promise<unknown>;
}
export function transportOptions(
  env: MailEnvironment,
): SMTPTransport.Options | undefined {
  if (env.SENDGRID_API_KEY)
    return {
      host: "smtp.sendgrid.net",
      port: 587,
      secure: false,
      auth: { user: "apikey", pass: env.SENDGRID_API_KEY },
    };
  if (env.GMAIL_ADDRESS && env.GMAIL_CLIENT_ID && env.GMAIL_PRIVATE_KEY)
    return {
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        type: "OAuth2",
        user: env.GMAIL_ADDRESS,
        serviceClient: env.GMAIL_CLIENT_ID,
        privateKey: env.GMAIL_PRIVATE_KEY.replace(/\\n/g, "\n"),
      },
    };
  if (env.SMTP_SERVER)
    return {
      host: env.SMTP_SERVER,
      port: env.SMTP_PORT ? Number(env.SMTP_PORT) : undefined,
      secure: false,
      auth: env.SMTP_USERNAME
        ? { user: env.SMTP_USERNAME, pass: env.SMTP_PASSWORD }
        : undefined,
      tls: { rejectUnauthorized: !env.SMTP_ACCEPT_INVALID_CERT },
    };
}

let transporter: MailTransport | undefined;
export function configuredTransport() {
  if (!transporter) {
    const options = transportOptions(process.env);
    if (options) transporter = nodemailer.createTransport(options);
  }
  return transporter;
}
