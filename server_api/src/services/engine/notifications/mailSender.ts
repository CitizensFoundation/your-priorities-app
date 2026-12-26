export type MailEnvironment = Readonly<Record<string, string | undefined>>;

interface Sender {
  from: string;
  sender?: string;
  replyTo?: string;
  hostname?: string;
}

const senders: Record<string, Sender> = {
  "betrireykjavik.is": {
    from: "Betri Reykjavík <betrireykjavik@ibuar.is>",
  },
  "betraisland.is": {
    from: "Betra Ísland <betraisland@ibuar.is>",
  },
  "forbrukerradet.no": {
    from: "Mine idéer Forbrukerrådet <mineideer@forbrukerradet.no>",
  },
  "multicitychallenge.org": {
    from: "Admins GovLab <admins@thegovlab.org>",
  },
  "mycitychallenge.org": {
    from: "Admins GovLab <admins@thegovlab.org>",
  },
  "engagebritain.org": {
    from: "Engage Britain <healthandcare@engagebritain.org>",
  },
  "tarsalgo.net": {
    from: "Társalgó <tarsalgo@kofe.hu>",
  },
  "junges.wien": {
    from: "Junges Wien <junges.wien@wienxtra.at>",
  },
  "openmontana.org": {
    from: "Open Montana <openmontana@democracylab.org>",
  },
  "e-dem.nl": {
    from: "admin@yrpr.e-dem.nl",
  },
  "engage-southampton.ac.uk": {
    from: "SCCA Online Platform <scca@engage-southampton.ac.uk>",
    hostname: "scca-online",
  },
  "boliden.com": {
    from: "Boliden Sidtjarn <sidtjarn@boliden.com>",
    hostname: "sidtjarn",
  },
  "parliament.scot": {
    from: "Engage Scottish Parliament <engage@engage.parliament.scot>",
    replyTo: "engage@parliament.scot",
    sender: "engage@engage.parliament.scot",
    hostname: "engage",
  },
  "puttingcommunitiesfirst.org.uk": {
    from: "The National Lottery Community Fund <share@tnlcommunityfund.org.uk>",
    replyTo: "share@tnlcommunityfund.org.uk",
    sender: "share@tnlcommunityfund.org.uk",
    hostname: "discuss",
  },
  "idea-synergy.com": {
    from: "ideasynergy@idea-synergy.com",
  },
  "smarter.nj.gov": {
    from: "SmarterNJ <support@notifications.smarter.nj.gov>",
    replyTo: "support@smarter.nj.gov",
    sender: "support@notifications.smarter.nj.gov",
  },
};

export function mailSender(domainName: string, env: MailEnvironment) {
  const envValues =
    env.EMAIL_CONFIG_FROM_ADDRESS &&
    env.EMAIL_CONFIG_FROM_NAME &&
    env.EMAIL_CONFIG_URL
      ? {
          emailName: env.EMAIL_CONFIG_FROM_NAME,
          email: env.EMAIL_CONFIG_FROM_ADDRESS,
          url: env.EMAIL_CONFIG_URL,
          banner_image: env.EMAIL_CONFIG_340_X_74_BANNER_IMAGE_URL,
        }
      : null;
  const host = domainName.toLowerCase().replace(/\.$/, "");
  const override = Object.entries(senders).find(
    ([name]) => host === name || host.endsWith("." + name),
  )?.[1];
  const { from, sender, replyTo, hostname }: Sender = override ?? {
    from:
      env.EMAIL_FROM || envValues?.email || "Your Priorities <admin@yrpri.org>",
  };
  return { headers: { from, sender, replyTo }, hostname, envValues };
}
