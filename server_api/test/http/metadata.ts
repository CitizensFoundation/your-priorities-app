import assert from "node:assert/strict";
import type { Express } from "express";
import type { Database } from "../../src/models/types.js";
import type { HttpFixture } from "../backendHttp.js";

export async function mountMetadata(app: Express, db: Database) {
  const { default: manifest } =
    await import("../../src/utils/manifest_generator.js");
  const { default: sitemap } =
    await import("../../src/utils/sitemap_generator.js");
  app.use("/metadata/:id", async (req, _res, next) => {
    req.ypCommunity =
      req.params.id === "domain"
        ? undefined
        : await db.Community.findByPk(req.params.id, { rejectOnEmpty: true });
    next();
  });
  app.get("/metadata/:id/manifest.json", manifest);
  app.get("/metadata/:id/sitemap.xml", sitemap);
}

export async function checkMetadata({
  ctx,
  request,
  db,
  domain,
  user,
  redisClient,
}: HttpFixture) {
  const client = { ip_address: "127.0.0.1", user_agent: "metadata" };
  const community = await db.Community.create({
    ...client,
    user_id: user.id,
    domain_id: domain.id,
    name: "District with a long name",
    hostname: "district",
    access: 0,
  });
  const base = `/metadata/${community.id}`;
  await ctx.test(
    "web manifests choose community branding, default icons and domain fallbacks",
    async () => {
      const site = await request("/metadata/domain/manifest.json");
      assert.equal(site.status, 200);
      assert.partialDeepStrictEqual(await site.json(), {
        name: domain.name,
        icons: [{ sizes: "192x192" }, { sizes: "512x512" }],
      });
      const icons = [512, 384, 256, 192, 180, 152, 144, 96, 48].map(
        (size) => "/app/" + size + ".png",
      );
      const image = await db.Image.create({
        ...client,
        user_id: user.id,
        name: "App icons",
        formats: JSON.stringify(icons),
      });
      const original = domain.configuration;
      try {
        await domain.update({
          configuration: {
            ...original,
            appHomeScreenIconImageId: image.id,
            appHomeScreenShortName: "Domain name",
          },
        });
        const fallback = await request(base + "/manifest.json");
        assert.partialDeepStrictEqual(await fallback.json(), {
          short_name: "Domain name",
          name: community.name,
          icons: [{ src: icons[0], sizes: "512x512" }],
        });
        await community.update({
          configuration: { appHomeScreenShortName: "District short name" },
        });
        const manifest = await request(base + "/manifest.json");
        assert.partialDeepStrictEqual(await manifest.json(), {
          short_name: "District sho",
          icons: [{ src: icons[8], sizes: "48x48" }],
        });
      } finally {
        await domain.update({ configuration: original });
      }
    },
  );
  const groupData = {
    user_id: user.id,
    community_id: community.id,
    access: 0,
    configuration: {},
  };
  const visible = await db.Group.create({ ...groupData, name: "Public group" });
  const hidden = await db.Group.create({
    ...groupData,
    name: "Hidden group",
    status: "hidden",
  });
  const privateGroup = await db.Group.create({
    ...groupData,
    name: "Private group",
    access: 2,
  });
  const posts = await Promise.all(
    [visible, hidden, privateGroup].map((group) =>
      db.Post.create({
        ...client,
        group_id: group.id,
        user_id: user.id,
        content_type: 0,
        status: "published",
        name: group.name,
        description: "Test",
      }),
    ),
  );

  await ctx.test(
    "sitemaps omit private and hidden groups and their posts, then serve the cached XML",
    async (t) => {
      const path = base + "/sitemap.xml";
      const first = await request(path);
      assert.equal(first.status, 200);
      assert.match(first.headers.get("content-type") ?? "", /application\/xml/);
      const xml = await first.text();
      const hostname = `https://${community.hostname}.${domain.domain_name}`;
      for (const [i, group] of [visible, hidden, privateGroup].entries()) {
        assert.equal(
          xml.includes(`<loc>${hostname}/group/${group.id}</loc>`),
          i === 0,
        );
        assert.equal(
          xml.includes(`<loc>${hostname}/post/${posts[i].id}</loc>`),
          i === 0,
        );
      }
      assert.equal(
        await redisClient.get(
          `cache:sitemap:v4:${hostname}-${domain.id}-${community.id}`,
        ),
        xml,
      );
      const lookup = t.mock.method(db.Post, "findAll");
      assert.equal(await (await request(path)).text(), xml);
      assert.equal(lookup.mock.callCount(), 0);
    },
  );

  await ctx.test(
    "recursive community maps end a cycle at the repeated link",
    async () => {
      const linked = await db.Community.create({
        ...client,
        user_id: user.id,
        domain_id: domain.id,
        name: "Linked",
        hostname: "linked",
        access: 0,
      });
      for (const [parent, child] of [
        [community, linked],
        [linked, community],
      ]) {
        await db.Group.create({
          ...groupData,
          name: "Link",
          community_id: parent.id,
          configuration: { actAsLinkToCommunityId: child.id },
        });
      }
      const result = await request(
        "/communities/" + community.id + "/recursiveMap",
      );
      assert.equal(result.status, 200);
      assert.partialDeepStrictEqual(await result.json(), {
        link: "/community/" + community.id,
        children: [
          {
            link: "/community/" + linked.id,
            children: [{ link: "/community/" + community.id, children: [] }],
          },
        ],
      });
    },
  );
}
