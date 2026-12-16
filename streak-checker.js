require("dotenv").config();
const { GraphQLClient, gql } = require("graphql-request");
const fs = require("fs");
const path = require("path");

const USERNAME = "Chitundu15";
const TOKEN = process.env.GITHUB_TOKEN;
const README_PATH = path.resolve(__dirname, "README.md");
const START_MARKER = "<!-- GITHUB_STREAK_START -->";
const END_MARKER = "<!-- GITHUB_STREAK_END -->";

const query = gql`
  query ContributionDays($username: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $username) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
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

async function withRetry(fn, retries = 3) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      const delay = 500 * 2 ** attempt + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

async function fetchContributions(from, to) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const client = new GraphQLClient("https://api.github.com/graphql", {
    headers: { authorization: `Bearer ${TOKEN}` },
    signal: controller.signal,
  });
  try {
    return await client.request(query, {
      username: USERNAME,
      from: from.toISOString(),
      to: to.toISOString(),
    });
  } finally {
    clearTimeout(timer);
  }
}

(async () => {
  if (!TOKEN) {
    console.error("GITHUB_TOKEN is not set. Add it as an env var or Actions secret.");
    process.exitCode = 1;
    return;
  }

  const today = new Date();
  const todayString = toDateString(today);
  const from = new Date(
    Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate() + 1)
  );
  const to = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 23, 59, 59)
  );

  try {
    const data = await withRetry(() => fetchContributions(from, to));
    const days = data?.user?.contributionsCollection?.contributionCalendar?.weeks?.flatMap(
      (week) => week.contributionDays
    );
    if (!days?.length) {
      throw new Error("No contribution data returned for this user.");
    }

    const streak = calculateStreak(days, todayString);
    const newLine = `🔥 GitHub Streak: **${streak} day${streak === 1 ? "" : "s"}**`;

    const readme = fs.readFileSync(README_PATH, "utf-8");
    if (!readme.includes(START_MARKER) || !readme.includes(END_MARKER)) {
      throw new Error(`README is missing the streak marker comments.`);
    }

    const updated = readme.replace(
      new RegExp(`${START_MARKER}[\\s\\S]*?${END_MARKER}`),
      `${START_MARKER}\n${newLine}\n${END_MARKER}`
    );
    if (updated === readme) {
      console.log(`Streak unchanged: ${streak} day(s). No commit needed.`);
      return;
    }

    fs.writeFileSync(README_PATH, updated);
    console.log(`Streak updated: ${streak} day(s).`);
  } catch (error) {
    console.error("Failed to update streak:", error.message);
    process.exitCode = 1;
  }
})();
