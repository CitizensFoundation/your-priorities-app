import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { AddressInfo } from "node:net";

const publicDir = resolve("test-results/production/public");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".ttf": "font/ttf",
};

export function data() {
  const domain = {
    id: 1, name: "Community Forum", domain_name: "Community Forum",
    configuration: {}, status: "active", counter_posts: 3, counter_points: 12, counter_users: 36,
  };
  const community = { ...domain, id: 2, name: "Northside", domain_id: 1, Domain: domain };
  const group = {
    ...domain, name: "Safer streets", access: 0, community_id: 2, Community: community,
    objectives: "Which improvements should we fund this year? Vote for your priorities or propose an idea.",
    configuration: {
      groupType: 0, canVote: true, hidePostCover: true, makeMapViewDefault: false,
    } as Record<string, unknown>,
    Categories: [] as { id: number; name: string }[],
  };
  const posts = [
    ["Add a crossing at the school", "Help children cross safely at the busy junction on Park Road."],
    ["Plant trees on Main Street", "Create more shade on the walk to the library."],
    ["Improve lighting near the park", "Make the footpath easier to see on winter evenings."],
  ].map(([name, description], index) => ({
    id: 41 + index, name, description, Group: group, group_id: group.id,
    user_id: 42, User: { id: 42, name: "Lee" }, language: "en",
    counter_endorsements_up: 24 - index, counter_endorsements_down: 2,
    counter_points: 4, public_data: {} as Record<string, unknown>, PostHeaderImages: [], PostImages: [],
    created_at: "2026-05-24T09:00:00Z", updated_at: "2026-05-24T09:00:00Z",
  }));
  return { domain, community, group, posts };
}

function json(response: ServerResponse, body: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

export async function startFixture() {
  const { domain, community, group, posts } = data();
  const points: YpPointData[] = [];
  const state = {
    domain, community, group, posts, userId: 0, rejectVotes: false, workerRevision: 1,
    rejectRatings: false, redirectRatingDelete: false, rejectLogout: false,
    loginDetails: {} as Partial<YpUserData>,
    votes: new Map<number, { id: number; post_id: number; value: number; user_id: number; Post: { group_id: number } }>(),
    searchDelays: new Map<string, number>(),
    pageSize: 100,
    folderCommunities: [community],
    requestedAssets: [] as string[],
    requests: [] as { method: string; url: string; body: string }[],
    uploads: [] as { kind: string; contentType?: string; bytes: Buffer }[],
    failAssets: new Set<string>(),
    holdResponses: new Map<string, Promise<void>>(),
  };
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, "http://localhost");
    const path = url.pathname.replace(/^\/api\/pending\//, "/api/");
    const hold = state.holdResponses.get(url.pathname);
    if (hold) await hold;
    if (path.startsWith("/api/") || path.startsWith("/upload/")) {
      const buffers: Buffer[] = [];
      for await (const item of req) buffers.push(item);
      const body = Buffer.concat(buffers);
      if (path.startsWith("/upload/")) {
        state.uploads.push({ kind: path.slice(8), contentType: req.headers["content-type"], bytes: body });
        res.writeHead(204);
        res.end();
        return;
      }
      state.requests.push({ method: req.method!, url: url.pathname + url.search, body: body.toString() });
      const survey = path === "/api/groups/1/survey";
      if (path !== url.pathname) {
        const owner = req.headers["x-yp-pending-owner"];
        const anonymous = survey && req.method === "POST" && !state.userId && owner === "anonymous";
        if (!anonymous && (!state.userId || owner !== String(state.userId))) {
          return json(res, { code: "PENDING_OWNER_MISMATCH" }, 412);
        }
      }
      if (path !== url.pathname && (path.startsWith("/api/points/") || path.endsWith("/endorse"))) {
        const payload = JSON.parse(body.toString());
        const post = posts.find(row => row.id === (payload.postId ?? payload.post_id));
        const expected = req.headers["x-yp-pending-group"];
        if (!post || expected !== String(post.group_id) ||
            (payload.postId && path !== "/api/points/" + expected)) {
          return json(res, { code: "PENDING_GROUP_CHANGED" }, 409);
        }
      }
      if (path === "/api/domains") return json(res, { domain });
      if (path === "/api/users/register" && req.method === "POST" &&
          JSON.parse(body.toString()).email === "alex@example.test") {
        return json(res, { status: 401, message: "SequelizeUniqueConstraintError", type: "internal" }, 401);
      }
      const login = path === "/api/users/login" && req.method === "POST";
      if (login && !state.userId) {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end("Unauthorized");
        return;
      }
      if (login || path.endsWith("/isloggedin")) return json(res, state.userId ? {
        id: state.userId, name: "Alex", profile_data: {}, Endorsements: [...state.votes.values()].filter(v => v.user_id === state.userId), PointQualities: [], Ratings: [],
        ...state.loginDetails,
      } : { notLoggedIn: true });
      if (path === "/api/users/setRegistrationAnswers" && req.method === "PUT") return json(res, true);
      if (path.endsWith("/logout")) {
        if (state.rejectLogout) return json(res, {}, 503);
        state.userId = 0;
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
        return;
      }
      if (path.endsWith("/AutoTranslation")) return json(res, { hasAutoTranslation: false });
      if (path.endsWith("/hasVideoUploadSupport")) return json(res, { hasVideoUploadSupport: true, hasTranscriptSupport: false });
      if (path.endsWith("/hasAudioUploadSupport")) return json(res, { hasAudioUploadSupport: true });
      if (path.endsWith("/adminRights") || path.endsWith("/promoterRights") || path.endsWith("/memberships")) {
        return json(res, { GroupUsers: [], DomainUsers: [], CommunityUsers: [], GroupAdmins: [], DomainAdmins: [], CommunityAdmins: [] });
      }
      if (path === "/api/notifications") return json(res, { notifications: [], unseenCount: 0 });
      if (path.endsWith("/pages") || path.endsWith("/my_domains")) return json(res, []);
      if (path === "/api/allOurIdeas/1") return json(res, {
        question: { id: 17, name: "Which improvement comes first?", appearance_id: "pair-101",
          votes_count: 12, visitor_votes: 2 },
        prompt: { id: 101, left_choice_id: 1, right_choice_id: 2,
          left_choice_text: "Add a crossing", right_choice_text: "Plant trees" },
      });
      if (path === "/api/allOurIdeas/1/choices/17/throughGroup") return json(res, []);
      const comparison = path.match(/^\/api\/allOurIdeas\/1\/questions\/17\/prompts\/(\d+)\/(votes|skips)$/);
      if (comparison && req.method === "POST") {
        const next = Number(comparison[1]) + 1;
        return json(res, {
          prompt_id: next, appearance_lookup: next + 1000,
          newleft: JSON.stringify({ content: "Better lighting" }), left_choice_id: 3,
          newright: "Build a cycle lane", right_choice_id: 4,
        });
      }
      if (survey && req.method === "GET") return json(res, { surveyGroup: group });
      if (path === "/api/groups/2/survey" && req.method === "GET") return json(res, { surveyGroup: { ...group, id: 2 } });
      if (survey && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
        return;
      }
      if (path === "/api/groups/1") return json(res, { group, hasNonOpenPosts: false });
      if (path === "/api/groups/1/configuration") return json(res, group.configuration);
      if (path === "/api/groups/1/post_locations") return json(res, [{
        ...posts[0], location: { latitude: 64.15, longitude: -21.94 },
      }]);
      const folder = { ...community, id: 3, name: "Neighborhoods", is_community_folder: true };
      if (path === "/api/domains/1") return json(res, { ...domain, Communities: [folder] });
      if (path === "/api/communities/3") return json(res, folder);
      if (path === "/api/communities/3/communityFolders") return json(res, {
        ...folder, Communities: state.folderCommunities.map(child =>
          ({ ...child, Domain: undefined, in_community_folder_id: 3 })),
      });
      if (path === "/api/communities/2") return json(res, {
        ...community, CommunityFolder: folder, Groups: [group],
      });
      if (path.endsWith("/checkNonOpenPosts")) return json(res, { hasNonOpenPosts: false });
      if (path.startsWith("/api/groups/1/categories_count/")) return json(res, {
        allPostCount: posts.length, categoriesCount: group.Categories.map(item => ({ category_id: item.id, count: 1 })),
      });
      if (path.startsWith("/api/groups/1/posts/")) {
        const start = Number(url.searchParams.get("offset"));
        return json(res, { posts: posts.slice(start, start + state.pageSize), totalPostsCount: posts.length });
      }
      if (path.startsWith("/api/groups/1/search/")) {
        const term = decodeURIComponent(path.split("/").at(-1)!).toLowerCase();
        if (state.searchDelays.has(term)) {
          await new Promise(resolve => setTimeout(resolve, state.searchDelays.get(term)));
        }
        const result = posts.filter(item => item.name.toLowerCase().includes(term));
        return json(res, { posts: result, totalPostsCount: result.length });
      }
      if (path === "/api/posts/1" && req.method === "POST" && state.userId) {
        const fields = new URLSearchParams(body.toString());
        const id = Math.max(...posts.map(p => p.id), ...state.votes.keys()) + 1;
        const user_id = state.userId;
        const created = {
          ...posts[0], id, user_id, User: { id: user_id, name: "Alex" },
          name: fields.get("name")!, description: fields.get("description")!,
          location: fields.get("location") ? JSON.parse(fields.get("location")!) : undefined,
          public_data: { structuredAnswers: fields.get("structuredAnswers") },
          counter_endorsements_up: 1, counter_endorsements_down: 0, counter_points: 0,
        };
        if (!group.configuration.allPostsBlockedByDefault) posts.unshift(created);
        group.counter_posts = posts.length;
        const newEndorsement = { id: 9, post_id: id, value: 1, user_id };
        state.votes.set(id, { ...newEndorsement, Post: { group_id: group.id } });
        return json(res, { ...created, newEndorsement });
      }
      if (req.method === "PUT" && path.endsWith("/completeAndAddToPost")) {
        const { videoId } = JSON.parse(body.toString());
        if (videoId) return json(res, { videoId, videoUrl: "/video.mp4" });
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("OK");
        return;
      }
      const post = path.match(/^\/api\/posts?\/(\d+)$/);
      if (post) return json(res, posts.find(row => row.id === Number(post[1])));
      if (path.endsWith("/navigation")) return json(res, {
        currentPostIndex: 0, nextPostId: 42, totalPostsCount: 3,
        context: { groupId: 1, filter: "newest", statusFilter: "open" },
      });
      if (path === "/api/points/1" && req.method === "POST" && state.userId) {
        const { postId, value, content } = JSON.parse(body.toString());
        const target = posts.find(row => row.id === postId);
        if (!target) return json(res, {}, 404);
        const User = { id: state.userId, name: "Alex" };
        const point = {
          id: 701 + points.length, post_id: postId, group_id: group.id, user_id: User.id,
          language: "en", value, content, User, public_data: {}, created_at: new Date(),
          PointRevisions: [{ id: 1, content, User }], counter_quality_up: 0, counter_quality_down: 0,
        } as YpPointData;
        points.unshift(point);
        target.counter_points++;
        return json(res, point);
      }
      const debate = path.match(/^\/api\/posts\/(\d+)\/points$/);
      if (debate) {
        const items = points.filter(row => row.post_id === Number(debate[1]));
        return json(res, { points: items, count: items.length });
      }
      const rating = path.match(/^\/api\/ratings\/(\d+)\/(\d+)$/);
      if (rating) {
        if (state.rejectRatings) return json(res, {}, 503);
        const post = posts.find(row => row.id === Number(rating[1]))!;
        if (req.method === "DELETE") {
          if (state.redirectRatingDelete) {
            res.writeHead(302, { Location: "/login" });
            res.end();
            return;
          }
          post.public_data.ratings = [];
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("OK");
          return;
        }
        const { value } = JSON.parse(body.toString());
        const type_index = Number(rating[2]);
        post.public_data.ratings = { [type_index]: { count: 1, averageRating: value } };
        return json(res, { rating: { id: 8, post_id: post.id, type_index, value }, post });
      }
      if (path.endsWith("/endorse")) {
        if (state.rejectVotes) return json(res, { error: "try again" }, 503);
        const { post_id, value } = JSON.parse(body.toString());
        const old = state.votes.get(post_id);
        if (path !== url.pathname && req.method === "DELETE" && old?.value !== value) {
          return json(res, { code: "PENDING_VOTE_CHANGED" }, 409);
        }
        const endorsement = { id: 7, post_id, value: req.method === "DELETE" ? 0 : value, user_id: state.userId,
          Post: { group_id: group.id } };
        const target = posts.find(row => row.id === post_id)!;
        target.counter_endorsements_up += Number(endorsement.value === 1) - Number(old?.value === 1);
        target.counter_endorsements_down += Number(endorsement.value === -1) - Number(old?.value === -1);
        state.votes.set(post_id, endorsement);
        return json(res, { endorsement, oldEndorsementValue: old?.value });
      }
      if (path === "/api/images" && req.method === "POST" && url.searchParams.get("itemType") === "post-header") {
        return json(res, { id: 12, formats: JSON.stringify(["/images/manifest_yp/icon-48x48.png"]) });
      }
      if (path === "/api/groups/1/getPresignedAttachmentURL") {
        return json(res, { presignedUrl: "/upload/attachment?signature=fixture" });
      }
      if (path.includes("/createAndGetPreSignedUploadUrl")) {
        const video = path.includes("/videos/");
        return json(res, {
          presignedUrl: `/upload/${video ? "video" : "audio"}`, [video ? "videoId" : "audioId"]: 9,
        });
      }
      if (path.endsWith("/startTranscodingLoggedIn")) return json(res, { transcodingJobId: "fixture-job" });
      if (path.endsWith("/getTranscodingJobStatus")) {
        const firstPoll = state.requests.filter(request => request.url === path).length === 1;
        return json(res, firstPoll ? { statusDetail: "" } : { status: "Complete" });
      }
      return json(res, {});
    }
    if (path === "/manifest.json") return json(res, { name: "Your Priorities" });
    state.requestedAssets.push(path);
    if (state.failAssets.has(path)) {
      res.writeHead(503, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    // The server mounts /community but has no /community_folder route.
    if (path.startsWith("/community_folder/")) return json(res, {}, 404);
    // The tenant server supplies its own web manifest icon directory.
    // A Firefox service worker can forward a navigation without Sec-Fetch-Mode.
    // Just like the SPA host, serve the entry for extensionless client routes.
    const name = !extname(path)
      ? "/index.html" : path.replace(/^\/images\/XmanifestPathX\//, "/images/manifest_yp/");
    const file = resolve(publicDir, "." + name);
    if (!file.startsWith(publicDir + sep)) return json(res, {}, 404);
    const content = await readFile(file).catch(() => null);
    if (!content) return json(res, {}, 404);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
    if (path === "/sw.js") res.write("// Revision " + state.workerRevision + "\n");
    res.end(content);
  }

  const server = createServer((req, res) => {
    void serve(req, res).catch(error => {
      console.error(error);
      if (!res.headersSent) json(res, {}, 500);
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return { origin, state, close: () => { server.closeAllConnections(); server.close(); } };
}
