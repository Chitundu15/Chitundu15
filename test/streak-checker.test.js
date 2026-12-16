const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateStreak,
  fetchProfileData,
  renderStatsSvg,
  renderStreakSvg,
  replaceMarkedSection,
  requestGraphQL,
} = require("../streak-checker");

test("counts contribution days through today", () => {
  assert.equal(
    calculateStreak(
      [
        { date: "2026-12-14", contributionCount: 1 },
        { date: "2026-12-15", contributionCount: 2 },
        { date: "2026-12-16", contributionCount: 1 },
      ],
      "2026-12-16"
    ),
    3
  );
});

test("continues from yesterday when today has no contributions", () => {
  assert.equal(
    calculateStreak(
      [
        { date: "2026-12-14", contributionCount: 1 },
        { date: "2026-12-15", contributionCount: 1 },
        { date: "2026-12-16", contributionCount: 0 },
      ],
      "2026-12-16"
    ),
    2
  );
});

test("returns zero when today and yesterday have no contributions", () => {
  assert.equal(
    calculateStreak(
      [
        { date: "2026-12-14", contributionCount: 1 },
        { date: "2026-12-15", contributionCount: 0 },
        { date: "2026-12-16", contributionCount: 0 },
      ],
      "2026-12-16"
    ),
    0
  );
});

test("sends authenticated GraphQL requests and returns response data", async () => {
  let request;
  const result = await requestGraphQL(
    "profile-token",
    "query Test { viewer { login } }",
    {},
    async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({ data: { viewer: { login: "Chitundu15" } } }),
      };
    }
  );

  assert.equal(request.url, "https://api.github.com/graphql");
  assert.equal(request.options.headers.Authorization, "Bearer profile-token");
  assert.match(JSON.parse(request.options.body).query, /query Test/);
  assert.deepEqual(result, { viewer: { login: "Chitundu15" } });
});

test("rejects GraphQL errors instead of returning incomplete data", async () => {
  await assert.rejects(
    requestGraphQL(
      "profile-token",
      "query Test { viewer { login } }",
      {},
      async () => ({
        ok: true,
        json: async () => ({ errors: [{ message: "denied" }] }),
      })
    ),
    /denied/
  );
});

test("rejects unsuccessful HTTP responses with an actionable error", async () => {
  await assert.rejects(
    requestGraphQL(
      "profile-token",
      "query Test { viewer { login } }",
      {},
      async () => ({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        json: async () => ({ message: "Bad credentials" }),
      })
    ),
    /401.*Bad credentials/
  );
});

test("fetches every public repository page and combines profile metrics", async () => {
  const requests = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const hasCursor = body.variables.after === "cursor-1";
    return {
      ok: true,
      json: async () => ({
        data: {
          user: {
            followers: { totalCount: 9 },
            contributionsCollection: {
              contributionCalendar: {
                totalContributions: 42,
                weeks: [
                  {
                    contributionDays: [
                      { date: "2026-12-15", contributionCount: 1 },
                      { date: "2026-12-16", contributionCount: 2 },
                    ],
                  },
                ],
              },
            },
            repositories: {
              totalCount: 2,
              nodes: [{ stargazerCount: hasCursor ? 4 : 2 }],
              pageInfo: {
                hasNextPage: !hasCursor,
                endCursor: hasCursor ? null : "cursor-1",
              },
            },
          },
        },
      }),
    };
  };

  const data = await fetchProfileData({
    username: "Chitundu15",
    token: "profile-token",
    fetchImpl,
    now: new Date("2026-12-16T12:00:00Z"),
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[1].variables.after, "cursor-1");
  assert.deepEqual(data, {
    days: [
      { date: "2026-12-15", contributionCount: 1 },
      { date: "2026-12-16", contributionCount: 2 },
    ],
    totalContributions: 42,
    repositoryCount: 2,
    stars: 6,
    followers: 9,
  });
});

test("rejects missing credentials before making an API request", async () => {
  let called = false;
  await assert.rejects(
    fetchProfileData({
      username: "Chitundu15",
      token: "",
      fetchImpl: async () => {
        called = true;
      },
    }),
    /PROFILE_TOKEN/
  );
  assert.equal(called, false);
});

test("rejects incomplete repository pagination data", async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      data: {
        user: {
          followers: { totalCount: 0 },
          contributionsCollection: {
            contributionCalendar: {
              totalContributions: 0,
              weeks: [{ contributionDays: [{ date: "2026-12-16", contributionCount: 0 }] }],
            },
          },
          repositories: {
            totalCount: 0,
            nodes: [],
            pageInfo: null,
          },
        },
      },
    }),
  });

  await assert.rejects(
    fetchProfileData({
      username: "Chitundu15",
      token: "profile-token",
      fetchImpl,
    }),
    /invalid repository pagination data/
  );
});

test("renders profile metrics in a standalone SVG card", () => {
  const svg = renderStatsSvg({
    totalContributions: 42,
    repositoryCount: 3,
    stars: 10,
    followers: 9,
  });

  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /42/);
  assert.match(svg, /Public repositories/);
  assert.match(svg, />3</);
  assert.match(svg, /Stars/);
  assert.match(svg, />10</);
  assert.match(svg, /Followers/);
  assert.match(svg, />9</);
});

test("renders the current streak in a standalone SVG badge", () => {
  const svg = renderStreakSvg(7);
  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /7 day streak/);
});

test("replaces only the content between a unique ordered marker pair", () => {
  const readme = `Before\n<!-- START -->old content<!-- END -->\nAfter`;
  assert.equal(
    replaceMarkedSection(readme, "<!-- START -->", "<!-- END -->", "new content"),
    `Before\n<!-- START -->\nnew content\n<!-- END -->\nAfter`
  );
});

test("rejects missing, duplicate, or reversed README markers", () => {
  assert.throws(
    () => replaceMarkedSection("missing", "<!-- START -->", "<!-- END -->", "x"),
    /exactly one ordered pair/
  );
  assert.throws(
    () =>
      replaceMarkedSection(
        "<!-- START -->a<!-- END --><!-- START -->b<!-- END -->",
        "<!-- START -->",
        "<!-- END -->",
        "x"
      ),
    /exactly one ordered pair/
  );
  assert.throws(
    () => replaceMarkedSection("<!-- END --><!-- START -->", "<!-- START -->", "<!-- END -->", "x"),
    /exactly one ordered pair/
  );
});
