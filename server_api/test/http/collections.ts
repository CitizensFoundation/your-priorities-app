import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";

type Summary = { id: number; name: string };
export async function checkCollections({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  request,
  jobs,
}: HttpFixture) {
  const path = "/communities/" + community.id;
  const domainPath = "/domains/" + domain.id;
  const groupPath = "/groups/" + group.id;
  await domain.addDomainAdmin(user);
  await ctx.test(
    "domain boot advertises available providers without returning credentials or request metadata",
    async () => {
      await domain.update({
        secret_api_keys: {
          facebook: { client_secret: "test-secret" },
          saml: { entryPoint: "https://example.invalid" },
        },
      });
      const boot = await request("/domains/", "GET", undefined, false);
      assert.equal(boot.status, 200);
      const result = (await boot.json()) as { domain: Record<string, unknown> };
      assert.equal(result.domain.facebookLoginProvided, true);
      assert.equal(result.domain.samlLoginProvided, true);
      for (const name of ["secret_api_keys", "ip_address", "user_agent"])
        assert.ok(!(name in result.domain));
      assert.ok(domain.secret_api_keys?.facebook);
      assert.equal((await request(domainPath)).status, 200);
      assert.equal((await request("/domains/oldBoot")).status, 200);
    },
  );
  await ctx.test(
    "folder membership and public child summaries stay separate on community and domain responses",
    async () => {
      const base = {
        domain_id: domain.id,
        access: 0,
        status: "active",
        ip_address: "127.0.0.1",
        user_agent: "test",
        configuration: {},
      };
      const folder = await db.Community.create({
        ...base,
        hostname: "folder",
        name: "Folder",
        is_community_folder: true,
      });
      const open = await db.Community.create({
        ...base,
        hostname: "public",
        name: "Public",
        in_community_folder_id: folder.id,
      });
      const secret = await db.Community.create({
        ...base,
        hostname: "secret",
        name: "Secret",
        in_community_folder_id: folder.id,
        access: db.Community.ACCESS_SECRET,
      });
      await secret.addCommunityUser(user);
      const uri = "/communities/" + folder.id + "/communityFolders";
      type Folder = { CommunityFolders: Summary[]; Communities: Summary[] };
      const member = await request(uri);
      assert.equal(member.status, 200);
      const own = (await member.json()) as Folder;
      assert.deepEqual(
        own.Communities.map((c) => c.id),
        [secret.id, open.id],
      );
      const guest = await request(uri, "GET", undefined, false);
      assert.equal(guest.status, 200);
      const visible = (await guest.json()) as Folder;
      assert.deepEqual(
        visible.Communities.map((c) => c.id),
        [open.id],
      );
      assert.deepEqual(
        visible.CommunityFolders.map((c) => c.id),
        [open.id],
      );
      const response = await request(
        "/domains/oldBoot",
        "GET",
        undefined,
        false,
      );
      assert.equal(response.status, 200);
      const { domain: publicDomain } = (await response.json()) as {
        domain: Record<string, unknown> & { Communities: (Summary & Folder)[] };
      };
      assert.ok(!("secret_api_keys" in publicDomain));
      assert.deepEqual(
        publicDomain.Communities.find(
          (c) => c.id === folder.id,
        )?.CommunityFolders.map((c) => c.id),
        [open.id],
      );
      const item = await request(path);
      assert.equal(item.status, 200);
      const data = (await item.json()) as { Groups: Summary[] };
      assert.ok(data.Groups.some((g) => g.id === group.id));
      assert.deepEqual(await (await request(path)).json(), data);
      assert.equal((await request(path + "/basic")).status, 200);
      assert.equal((await request(path + "/posts")).status, 200);
      assert.equal((await request(path + "/post_locations")).status, 200);
    },
  );
  await ctx.test(
    "pages inherit from parents and inactive campaigns stay visible only in group listings",
    async () => {
      for (const [uri, keys, expected] of [
        [domainPath, { domain_id: domain.id }, ["D"]],
        [path, { community_id: community.id }, ["C", "D"]],
        [groupPath, { group_id: group.id }, ["G1", "G2", "C", "D"]],
      ] as const) {
        const response = await request(uri + "/pages");
        assert.equal(response.status, 200, uri);
        const pages = (await response.json()) as { title: { en: string } }[];
        assert.deepEqual(
          pages.map((p) => p.title.en),
          expected,
        );
        const inactive = await db.Campaign.create({
          ...keys,
          user_id: user.id,
          active: false,
          configuration: { name: "Inactive" },
        });
        const active = await db.Campaign.create({
          ...keys,
          user_id: user.id,
          active: true,
          configuration: { name: "Active" },
        });
        const campaigns = await request(uri + "/get_campaigns");
        assert.equal(campaigns.status, 200, uri);
        const listed = (await campaigns.json()) as { id: number }[];
        assert.deepEqual(
          listed.map((c) => c.id),
          uri === groupPath ? [active.id, inactive.id] : [active.id],
        );
      }
    },
  );
  await ctx.test(
    "community reports and fraud actions enforce the feature flag, job owner and collection",
    async () => {
      const report = path + "/fraudAuditReport/start_report_creation";
      const action =
        path + "/get-items/byIpAddress/posts/start_endorsement_fraud_action";
      const start = jobs.length;
      assert.equal((await request(report, "PUT", {})).status, 403);
      assert.equal((await request(action, "PUT", {})).status, 403);
      assert.equal(jobs.length, start);
      await community.update({
        configuration: {
          ...community.configuration,
          enableFraudDetection: true,
        },
      });
      const result = await request(report, "PUT", { selectedFraudAuditId: 73 });
      assert.equal(result.status, 200);
      const { jobId } = (await result.json()) as { jobId: number };
      assert.equal(jobs[start].name, "process-reports");
      const uri = path + "/" + jobId + "/report_creation_progress";
      assert.deepEqual(await (await request(uri)).json(), {
        id: jobId,
        progress: 5,
        error: null,
        data: {},
      });
      const job = await db.AcBackgroundJob.findByPk(jobId, {
        rejectOnEmpty: true,
      });
      await job.update({
        internal_data: { communityId: community.id, userId: user.id + 1 },
      });
      assert.equal((await request(uri)).status, 403);
      await job.update({
        internal_data: { communityId: community.id + 1, userId: user.id },
      });
      assert.equal((await request(uri)).status, 403);
      assert.equal(
        (
          await request(action.replace("get-items", "delete-items"), "PUT", {
            idsToDelete: [],
          })
        ).status,
        400,
      );
      const scan = await request(action, "PUT", {});
      assert.equal(scan.status, 200);
      const { jobId: scanId } = (await scan.json()) as { jobId: number };
      assert.equal(jobs[start + 1].name, "process-fraud-action");
      await db.AcBackgroundJob.update(
        { progress: 100 },
        { where: { id: scanId } },
      );
      const progress = path + "/" + scanId + "/endorsement_fraud_action_status";
      assert.equal(
        (await request(path + "/" + scanId + "/report_creation_progress"))
          .status,
        403,
      );
      assert.equal((await request(progress)).status, 200);
      assert.deepEqual(jobs.at(-1), {
        name: "process-fraud-action",
        data: { type: "delete-job", jobId: scanId },
        priority: "critical",
        options: { delay: 30000 },
      });
      await community.update({
        configuration: {
          ...community.configuration,
          enableFraudDetection: false,
        },
      });
      assert.equal((await request(progress)).status, 403);
    },
  );
  await ctx.test(
    "login list imports replace only the target community's list",
    async () => {
      const other = await db.GeneralDataStore.create({
        data: { ssns: ["0000000000"] },
      });
      const upload = async () => {
        const body = new FormData();
        body.set(
          "file",
          new Blob(["000000-0000\ninvalid\n0000000001\n"]),
          "list.txt",
        );
        const response = await request(
          path + "/upload_ssn_login_list",
          "POST",
          body,
        );
        assert.equal(response.status, 200);
        const result = (await response.json()) as {
          numberOfSsns: number;
          ssnLoginListDataId: number;
        };
        assert.equal(result.numberOfSsns, 2);
        return result.ssnLoginListDataId;
      };
      const first = await upload();
      const current = await upload();
      assert.equal(await db.GeneralDataStore.findByPk(first), null);
      assert.deepEqual(
        await (
          await request(path + "/" + current + "/ssn_login_list_count")
        ).json(),
        { count: 2 },
      );
      assert.equal(
        (await request(path + "/" + other.id + "/ssn_login_list_count")).status,
        404,
      );
      assert.equal(
        (
          await request(
            path + "/" + other.id + "/delete_ssn_login_list",
            "DELETE",
          )
        ).status,
        404,
      );
      assert.ok(await db.GeneralDataStore.findByPk(other.id));
      assert.equal(
        (
          await request(
            path + "/" + current + "/delete_ssn_login_list",
            "DELETE",
          )
        ).status,
        200,
      );
      assert.equal(
        (await community.reload()).configuration?.ssnLoginListDataId,
        null,
      );
    },
  );

  await ctx.test(
    "community edits keep the administrator, settings and domain counters consistent",
    async () => {
      const start = Number((await domain.reload()).counter_communities);
      const form = {
        name: "New community",
        public: true,
        hostname: "new-space",
        defaultLocale: "en",
        theme: '{"variant":"example"}',
        useAsTemplate: "true",
        registrationQuestions: '[{"type":"text"}]',
      };
      const response = await request("/communities/" + domain.id, "POST", form);
      assert.equal(response.status, 200);
      const { id } = (await response.json()) as { id: number };
      const item = await db.Community.findByPk(id, { rejectOnEmpty: true });
      assert.ok(await item.hasCommunityAdmin(user.id));
      assert.equal(item.configuration?.useAsTemplate, true);
      assert.deepEqual(item.configuration?.registrationQuestionsJson, [
        { type: "text" },
      ]);
      assert.equal((await domain.reload()).counter_communities, start + 1);
      const duplicate = await request(
        "/communities/" + domain.id,
        "POST",
        form,
      );
      assert.deepEqual(await duplicate.json(), {
        isError: true,
        hostnameTaken: true,
      });
      const uri = "/communities/" + id;
      assert.equal(
        (
          await request(uri, "PUT", {
            ...form,
            name: "Edited",
            useAsTemplate: false,
          })
        ).status,
        200,
      );
      await item.reload();
      assert.equal(item.name, "Edited");
      assert.equal(item.configuration?.useAsTemplate, false);
      assert.equal((await request(uri, "DELETE")).status, 200);
      assert.equal(await db.Community.findByPk(id), null);
      assert.equal((await domain.reload()).counter_communities, start);
    },
  );
  await ctx.test(
    "domain creation and updates use the creator as admin and removal is soft",
    async () => {
      const body = {
        name: "Temporary domain",
        access: 2,
        defaultLocale: "en",
        customerAiTokenMarkupPercent: "35",
        theme: '{"variant":"test"}',
      };
      const response = await request(domainPath, "POST", body);
      assert.equal(response.status, 200);
      const { id } = (await response.json()) as { id: number };
      const item = await db.Domain.findByPk(id, { rejectOnEmpty: true });
      assert.ok(await item.hasDomainAdmin(user.id));
      assert.ok(await item.hasDomainUser(user.id));
      assert.equal(item.configuration?.customerAiTokenMarkupPercent, 35);
      const uri = "/domains/" + id;
      assert.equal(
        (await request(uri, "PUT", { ...body, defaultLocale: "is" })).status,
        200,
      );
      assert.equal((await item.reload()).default_locale, "is");
      assert.equal((await request(uri, "DELETE")).status, 200);
      assert.equal((await db.Domain.unscoped().findByPk(id))?.deleted, true);
    },
  );
}
