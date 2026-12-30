import path from "node:path";
import ejs from "ejs";
import escape from "lodash/escape.js";
import type { SendMailOptions } from "nodemailer";
import type { EmailJob } from "../../workers/jobTypes.js";
import i18n from "../../utils/i18n.js";
import { mailSender, type MailEnvironment } from "./mailSender.js";

const root = path.resolve(
  import.meta.dirname,
  "../../email_templates/notifications",
);

const loadingLocales = new Map<string, Promise<void>>();

export async function emailTranslator({
  user,
  community,
  domain,
}: Pick<EmailJob, "user" | "community" | "domain">) {
  const locale =
    user.default_locale ||
    community?.default_locale ||
    domain?.default_locale ||
    "en";
  // i18next marks a language as preloaded before its file has finished
  // loading. Concurrent jobs for that locale must await the same read.
  let ready = loadingLocales.get(locale);
  if (!ready) {
    ready = i18n
      .loadLanguages(locale)
      .finally(() => loadingLocales.delete(locale));
    loadingLocales.set(locale, ready);
  }
  await ready;
  return i18n.getFixedT(locale);
}

function translateSubject(
  subject: EmailJob["subject"],
  translate: (key: string) => string,
) {
  if (typeof subject === "string") return translate(subject);
  const value = translate(subject.translateToken);
  return subject.contentName ? value + ": " + subject.contentName : value;
}

export function validRecipient(
  email: string | null | undefined,
): email is string {
  return (
    !!email &&
    /^[^@,;<>\s]+@[^@,;<>\s]+$/.test(email) &&
    !email.toLowerCase().includes("_anonymous@citizens.is")
  );
}

/** Each job owns its template data and translator, even when workers render concurrently. */
export async function renderEmail(
  job: EmailJob,
  env: MailEnvironment = process.env,
): Promise<SendMailOptions> {
  const { domain, user, point, community, post, template } = job;
  if (!domain?.domain_name) throw new Error("Missing email domain");
  const { headers, hostname, envValues } = mailSender(domain.domain_name, env);
  const t = await emailTranslator(job);
  const locals = {
    ...job,
    t,
    envValues,
    headerImageUrl: "",
    isReportingContent: !!job.isReportingContent,
    isAutomated: !!job.isAutomated,
    isAutomatedVision: !!job.isAutomatedVision,
    skipHeaderAndFooter: !!job.skipHeaderAndFooter,
    group: job.group ?? null,
    post: post ?? null,
    community: {
      ...community,
      hostname:
        hostname || community?.hostname || env.DEFAULT_HOSTNAME || "app",
    },
    point: point && {
      ...point,
      Post: point.Post ?? post,
      Group: point.Group ?? job.group,
      Domain: point.Domain ?? domain,
    },
    invite_link: job.invite_link ?? null,
    header: job.header ?? "",
    emailHeader: job.emailHeader ?? "",
    emailFooter: job.emailFooter ?? "",
    link: job.link ?? "",
    content: job.content ?? "",
    simpleFormat: (text?: string) =>
      escape(text ?? "").replace(/\r?\n/g, "<br>"),
  };
  async function part(kind: "html" | "text", rendered?: string) {
    if (typeof rendered === "string") return rendered;
    if (
      !template &&
      (typeof job.renderedHtml === "string" ||
        typeof job.renderedText === "string")
    )
      return;
    if (!template || !/^[a-z_]+$/.test(template))
      throw new Error("Invalid email template");
    const linkTo = (url: string, label = url) =>
      kind === "html" ? `<a href="${escape(url)}">${escape(label)}</a>` : url;
    return ejs.renderFile(
      path.join(root, template, kind + ".ejs"),
      { ...locals, linkTo },
      {},
    );
  }
  const [html, text] = await Promise.all([
    part("html", job.renderedHtml),
    part("text", job.renderedText),
  ]);
  const bcc = env.ADMIN_EMAIL_BCC;
  return {
    ...headers,
    to: user.email ?? undefined,
    bcc:
      bcc && bcc.toLowerCase() !== user.email?.toLowerCase() ? bcc : undefined,
    subject: translateSubject(job.subject, (key) => t(key)),
    html,
    text,
  };
}
