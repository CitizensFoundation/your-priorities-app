import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import type { Express } from "express";
import type { HttpFixture } from "../backendHttp.js";
import { brandingFor } from "../../src/controllers/index/branding.js";

export async function mountPages(ctx: TestContext, app: Express) {
  const root = await mkdtemp(join(tmpdir(), "yp-html-"));
  ctx.after(() => rm(root, { recursive: true, force: true }));
  for (const version of ["old", "new"]) {
    const folder = join(root, version);
    await mkdir(folder);
    const scripts =
      version === "old"
        ? "XplcX Xga4X"
        : '<meta name="XplcX" content="XplcX" /><meta name="Xga4X" content="Xga4X">';
    await writeFile(
      join(folder, "index.html"),
      '<html lang="en"><title>XappNameX</title><meta name="description" content="XdescriptionX">' +
        scripts +
        " XmanifestPathX Xogp:urlX Xogp:imageX Xog:localeX " +
        version +
        "</html>",
    );
  }
  app.set("views", resolve("src/views"));
  app.set("view engine", "pug");
  app.use("/bot", (await import("../../src/controllers/nonSpa.js")).default);
  const index = (await import("../../src/controllers/index.js")).default;
  for (const version of ["old", "new"]) {
    app.use(
      "/" + version,
      (req, _res, next) => {
        req.useNewVersion = version === "new";
        req.clientAppPath = join(root, version);
        next();
      },
      index,
    );
  }
}

export async function checkPages({
  ctx,
  request,
  db,
  user,
  domain,
  group: privateGroup,
}: HttpFixture) {
  const client = { ip_address: "127.0.0.1", user_agent: "bot" };
  const community = await db.Community.create({
    ...client,
    access: 0,
    user_id: user.id,
    domain_id: domain.id,
    name: "Public district",
    hostname: "pages",
  });
  const group = await db.Group.create({
    name: "Public <topics> & $&",
    objectives: "City parks",
    user_id: user.id,
    access: 0,
    community_id: community.id,
  });
  await db.Group.create({
    name: "Hidden discussion",
    user_id: user.id,
    access: 2,
    community_id: community.id,
  });
  const post = await db.Post.create({
    ...client,
    name: "Tree planting",
    description: "Public description",
    content_type: 0,
    status: "published",
    user_id: user.id,
    group_id: group.id,
  });
  await db.Point.create({
    ...client,
    user_id: user.id,
    post_id: post.id,
    value: 1,
    content: "More shade",
    status: "published",
  });
  const campaign = await db.Campaign.create({
    user_id: user.id,
    group_id: group.id,
    configuration: {
      shareDescriptionText: "Campaign only",
      shareImageUrl: "https://fixture.invalid/custom.png",
    },
  });
  const html = async (path: string) => {
    const response = await request(path, "GET", undefined, false);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  await ctx.test(
    "both client templates render safe per-request branding and campaign metadata",
    async () => {
      assert.equal(
        brandingFor("test.betrireykjavik.is").manifest,
        "manifest_br",
      );
      assert.equal(
        brandingFor("ypus.org").manifest,
        brandingFor("yrpri.org").manifest,
      );
      const original = domain.configuration;
      try {
        domain.configuration = {
          ...original,
          ga4Tag: "G-EXAMPLE",
          plausibleDataDomains: "example.invalid",
          preloadCssUrl: "https://example.invalid/style.css",
        };
        for (const version of ["new", "old"]) {
          const path = "/" + version + "/group/" + group.id;
          const response = await request(path + "?utm_content=" + campaign.id);
          assert.equal(response.status, 200);
          assert.ok(response.headers.get("last-modified"));
          assert.equal(
            response.headers.get("cache-control"),
            "no-cache,must-revalidate",
          );
          const text = await response.text();
          assert.match(text, /Public &lt;topics&gt; &amp; \$&amp;/);
          assert.match(text, /G-EXAMPLE/);
          assert.match(text, /data-domain="example.invalid"/);
          assert.match(text, /Campaign only/);
          assert.doesNotMatch(
            text,
            /XplcX|Xga4X|Xogp:|XappNameX|XmanifestPathX/,
          );
          assert.ok(text.endsWith(version + "</html>"));
          const regular = await html(path);
          assert.match(regular, /City parks/);
          assert.doesNotMatch(regular, /Campaign only/);
          assert.doesNotMatch(
            await html(
              "/" +
                version +
                "/post/" +
                post.id +
                "?utm_content=" +
                campaign.id,
            ),
            /Campaign only/,
          );
        }
      } finally {
        domain.configuration = original;
      }
    },
  );
  await ctx.test(
    "public crawlers render only visible groups, child pages and campaign image overrides",
    async () => {
      const page = await html("/bot/community/" + community.id);
      assert.match(page, /Public &lt;topics&gt; &amp;/);
      assert.doesNotMatch(page, /Hidden discussion/);
      assert.match(
        await html("/bot/group/" + group.id + "?utm_content=" + campaign.id),
        /fixture.invalid\/custom.png/,
      );
      assert.match(await html("/bot/land_use/" + group.id), /Tree planting/);
      assert.match(
        await html("/bot/?_escaped_fragment_=%2Fgroup%2F" + group.id),
        /Tree planting/,
      );
      assert.match(await html("/bot/post/" + post.id), /More shade/);
      assert.equal(
        (await request("/bot/group/" + privateGroup.id)).status,
        404,
      );
      await community.update({ access: 1 });
      assert.equal((await request("/bot/post/" + post.id)).status, 404);
      assert.equal(
        (await request("/bot/community/" + community.id)).status,
        404,
      );
    },
  );
  await ctx.test(
    "domain welcome HTML replaces the directory only when configured",
    async () => {
      const path = "/bot/domain/" + domain.id;
      const original = (await domain.reload()).configuration;
      try {
        await domain.update({
          configuration: {
            ...original,
            welcomeHtmlInsteadOfCommunitiesList:
              "<p>Welcome to our district</p>",
          },
        });
        const text = await html(path);
        assert.match(text, /<p>Welcome to our district<\/p>/);
        assert.doesNotMatch(text, /<h2>Communities<\/h2>/);
      } finally {
        await domain.update({ configuration: original });
      }
      assert.match(await html(path), /<h2>Communities<\/h2>/);
    },
  );
}
