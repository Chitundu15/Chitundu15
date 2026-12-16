const fs = require("node:fs");
const path = require("node:path");

const GRAPHQL_ENDPOINT = "https://api.github.com/graphql";
const USERNAME = "Chitundu15";
const README_PATH = path.join(__dirname, "README.md");
const STATS_PATH = path.join(__dirname, "stats-card.svg");
const STREAK_PATH = path.join(__dirname, "streak-badge.svg");
const STATS_START_MARKER = "<!-- GITHUB_STATS_START -->";
const STATS_END_MARKER = "<!-- GITHUB_STATS_END -->";
const STREAK_START_MARKER = "<!-- GITHUB_STREAK_START -->";
const STREAK_END_MARKER = "<!-- GITHUB_STREAK_END -->";
const PROFILE_QUERY = `
  query ProfileData($username: String!, $from: DateTime!, $to: DateTime!, $after: String) {
    user(login: $username) {
      followers {
        totalCount
      }
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
      repositories(first: 100, privacy: PUBLIC, ownerAffiliations: OWNER, after: $after) {
        totalCount
        nodes {
          stargazerCount
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const toDateString = (date) => date.toISOString().slice(0, 10);

function calculateStreak(days, todayString) {
  const activeDays = new Set(
    days
      .filter((day) => day.date <= todayString && day.contributionCount > 0)
      .map((day) => day.date)
  );

  const cursor = new Date(`${todayString}T00:00:00Z`);
  if (!activeDays.has(toDateString(cursor))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  let streak = 0;
  while (activeDays.has(toDateString(cursor))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatMetric(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Profile card metrics must be non-negative integers.");
  }
  return value.toLocaleString("en-US");
}

function renderStatsSvg({ totalContributions, repositoryCount, stars, followers }) {
  const metrics = [
    ["Contributions (year)", totalContributions],
    ["Public repositories", repositoryCount],
    ["Stars", stars],
    ["Followers", followers],
  ];
  const blocks = metrics
    .map(
      ([label, value], index) => `
        <g transform="translate(${24 + index * 154}, 0)">
          <text class="label" x="0" y="91">${escapeXml(label)}</text>
          <text class="value" x="0" y="130">${formatMetric(value)}</text>
        </g>`
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="176" viewBox="0 0 640 176" role="img" aria-labelledby="title description">
  <title id="title">GitHub profile statistics for ${escapeXml(USERNAME)}</title>
  <desc id="description">Contributions in the past year, public repositories, stars, and followers.</desc>
  <style>
    .card { fill: #0d1117; stroke: #30363d; }
    .heading { fill: #f0f6fc; font: 600 18px system-ui, sans-serif; }
    .label { fill: #8b949e; font: 12px system-ui, sans-serif; }
    .value { fill: #58a6ff; font: 600 22px system-ui, sans-serif; }
  </style>
  <rect class="card" x="1" y="1" width="638" height="174" rx="12" />
  <text class="heading" x="24" y="39">GitHub stats for ${escapeXml(USERNAME)}</text>
  ${blocks}
</svg>
`;
}

function renderStreakSvg(streak) {
  if (!Number.isInteger(streak) || streak < 0) {
    throw new Error("The contribution streak must be a non-negative integer.");
  }
  const unit = streak === 1 ? "day" : "days";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="76" viewBox="0 0 300 76" role="img" aria-labelledby="title">
  <title id="title">Current GitHub contribution streak: ${streak} ${unit}</title>
  <rect width="300" height="76" rx="12" fill="#0d1117" stroke="#30363d" />
  <text x="22" y="31" fill="#f0883e" font-family="system-ui, sans-serif" font-size="13" font-weight="600">CURRENT GITHUB STREAK</text>
  <text x="22" y="58" fill="#f0f6fc" font-family="system-ui, sans-serif" font-size="20" font-weight="700">${streak} day streak 🔥</text>
</svg>
`;
}

function replaceMarkedSection(readme, startMarker, endMarker, replacement) {
  const startCount = readme.split(startMarker).length - 1;
  const endCount = readme.split(endMarker).length - 1;
  const startIndex = readme.indexOf(startMarker);
  const endIndex = readme.indexOf(endMarker);
  if (startCount !== 1 || endCount !== 1 || startIndex >= endIndex) {
    throw new Error("README must contain exactly one ordered pair of section markers.");
  }

  return `${readme.slice(0, startIndex)}${startMarker}\n${replacement}\n${endMarker}${readme.slice(endIndex + endMarker.length)}`;
}

async function requestGraphQL(token, query, variables, fetchImpl = fetch) {
  const response = await fetchImpl(GRAPHQL_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10000),
  });

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("GitHub GraphQL returned an invalid JSON response.");
  }

  if (!response.ok) {
    const detail = payload.message || response.statusText || "Unknown error";
    throw new Error(`GitHub GraphQL request failed (${response.status}): ${detail}`);
  }
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message).join("; "));
  }
  if (!payload.data) {
    throw new Error("GitHub GraphQL returned no data.");
  }

  return payload.data;
}

async function fetchProfileData({ username, token, fetchImpl = fetch, now = new Date() }) {
  if (!token) {
    throw new Error("PROFILE_TOKEN is not set. Add it as a repository Actions secret.");
  }

  const from = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString();
  const to = now.toISOString();
  let after = null;
  let repositoryCount;
  let stars = 0;
  let followers;
  let days;
  let totalContributions;

  do {
    const data = await requestGraphQL(
      token,
      PROFILE_QUERY,
      { username, from, to, after },
      fetchImpl
    );
    const user = data.user;
    const calendar = user?.contributionsCollection?.contributionCalendar;
    const repositories = user?.repositories;
    if (!user || !calendar || !Array.isArray(calendar.weeks) || !repositories) {
      throw new Error("GitHub GraphQL returned incomplete profile data.");
    }

    if (days === undefined) {
      days = calendar.weeks.flatMap((week) => week.contributionDays);
      totalContributions = calendar.totalContributions;
      repositoryCount = repositories.totalCount;
      followers = user.followers?.totalCount;
    }

    if (!Array.isArray(repositories.nodes)) {
      throw new Error("GitHub GraphQL returned an invalid repository page.");
    }
    for (const repository of repositories.nodes) {
      if (!Number.isInteger(repository.stargazerCount)) {
        throw new Error("GitHub GraphQL returned an invalid repository star count.");
      }
      stars += repository.stargazerCount;
    }

    const pageInfo = repositories.pageInfo;
    if (!pageInfo || typeof pageInfo.hasNextPage !== "boolean") {
      throw new Error("GitHub GraphQL returned invalid repository pagination data.");
    }
    const { hasNextPage, endCursor } = pageInfo;
    if (hasNextPage && !endCursor) {
      throw new Error("GitHub GraphQL returned a repository page without a cursor.");
    }
    after = hasNextPage ? endCursor : null;
  } while (after);

  if (
    !days.length ||
    !Number.isInteger(totalContributions) ||
    !Number.isInteger(repositoryCount) ||
    !Number.isInteger(followers)
  ) {
    throw new Error("GitHub GraphQL returned incomplete profile metrics.");
  }

  return { days, totalContributions, repositoryCount, stars, followers };
}

async function main() {
  const data = await fetchProfileData({
    username: USERNAME,
    token: process.env.PROFILE_TOKEN,
  });
  const todayString = toDateString(new Date());
  const streak = calculateStreak(data.days, todayString);
  const readme = fs.readFileSync(README_PATH, "utf8");
  const withStats = replaceMarkedSection(
    readme,
    STATS_START_MARKER,
    STATS_END_MARKER,
    '<img src="./stats-card.svg" alt="GitHub profile statistics" />'
  );
  const updatedReadme = replaceMarkedSection(
    withStats,
    STREAK_START_MARKER,
    STREAK_END_MARKER,
    '<img src="./streak-badge.svg" width="300" alt="Current GitHub contribution streak" />'
  );
  const statsSvg = renderStatsSvg(data);
  const streakSvg = renderStreakSvg(streak);

  fs.writeFileSync(STATS_PATH, statsSvg);
  fs.writeFileSync(STREAK_PATH, streakSvg);
  fs.writeFileSync(README_PATH, updatedReadme);
  console.log(`Updated profile cards: ${streak} day${streak === 1 ? "" : "s"} streak.`);
}

module.exports = {
  calculateStreak,
  fetchProfileData,
  renderStatsSvg,
  renderStreakSvg,
  replaceMarkedSection,
  requestGraphQL,
};

if (require.main === module) {
  main().catch((error) => {
    console.error("Failed to update profile stats:", error.message);
    process.exitCode = 1;
  });
}
