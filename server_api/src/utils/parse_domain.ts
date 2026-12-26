export default function parseDomain(urlPath: string) {
  const parts = urlPath.split(".");
  const domain = parts[parts.length - 2];
  const tld = parts[parts.length - 1];
  const subDomainSplit = urlPath.split("." + domain + "." + tld);
  const subdomain = subDomainSplit.length > 1 ? subDomainSplit[0] : "";
  return { domain, tld, subdomain };
}
