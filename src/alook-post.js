import { execFileSync } from "node:child_process";

/**
 * Optional Alook CLI bridge: formats studio results and posts playable links /
 * voting cards straight into an Alook channel when ALOOK_CLI is available.
 */
export function postToAlook(targetChannel, text) {
  const cli = process.env.ALOOK_CLI;
  if (!cli) {
    throw new Error("ALOOK_CLI environment variable is not set");
  }
  const out = execFileSync(cli, ["message", "send", "--target", targetChannel, "--stdin"], {
    input: text,
    encoding: "utf8",
  });
  return JSON.parse(out.trim());
}

export function postVotingCardToAlook(targetChannel, { prompt, games }) {
  const cli = process.env.ALOOK_CLI;
  if (!cli) {
    throw new Error("ALOOK_CLI environment variable is not set");
  }
  const survivors = games.filter((g) => g.latestWorkingVersion);
  if (survivors.length === 0) return null;

  const payload = {
    summary: `Vote for the survivor to refine: "${prompt.slice(0, 120)}"`,
    questions: [
      {
        header: "Winner",
        question: "Which playable Daytona build should advance to the Refinement Lab?",
        options: survivors.map((g, idx) => ({
          label: `${g.title} (${g.variantLabel})`,
          recommended: idx === 0,
        })),
      },
    ],
  };

  const out = execFileSync(cli, ["message", "send", "--target", targetChannel, "--ask", "--stdin"], {
    input: JSON.stringify(payload),
    encoding: "utf8",
  });
  return JSON.parse(out.trim());
}

export function publishForumGamePost(forumRef, { title, previewUrl, summary, attachmentIds = [] }) {
  const cli = process.env.ALOOK_CLI;
  if (!cli) {
    throw new Error("ALOOK_CLI environment variable is not set");
  }
  const shortTitle = String(title || "Untitled Game").replace(/\s+/g, " ").trim().slice(0, 48);
  const titleOut = JSON.parse(
    execFileSync(cli, ["message", "send", "--target", forumRef, "--stdin"], {
      input: shortTitle,
      encoding: "utf8",
    }).trim(),
  );
  const rootRef = titleOut?.success?.sent; // e.g. /Daytona-Hack#2718/refinement#2
  const match = String(rootRef || "").match(/^(.+)#(\d+)$/);
  if (!match) {
    throw new Error(`Unexpected forum post ref: ${rootRef}`);
  }
  const threadRef = `${match[1]}/#${match[2]}`;
  const args = ["message", "send", "--target", threadRef];
  for (const id of attachmentIds) {
    args.push("-a", id);
  }
  args.push("--stdin");

  // Always lead the first post of the thread with the live Daytona preview URL
  const body = `${previewUrl}\n\n${summary}`.slice(0, 980);
  const bodyOut = JSON.parse(
    execFileSync(cli, args, {
      input: body,
      encoding: "utf8",
    }).trim(),
  );
  return { rootRef, threadRef, bodyRef: bodyOut?.success?.sent };
}

export function formatIdeaSummary(idea, results) {
  const lines = [`**New Round:** "${idea.prompt}"`];
  for (const { game, versionRecord: v } of results) {
    const score = v.smokeCheck ? `${v.smokeCheck.score}/${v.smokeCheck.total} checks` : "no checks";
    if (v.status === "ready") {
      lines.push(`- **${game.title}** (${game.variantLabel}, v${v.version}): LIVE (${score}) -> ${v.previewUrl}`);
    } else {
      lines.push(`- **${game.title}** (${game.variantLabel}): ELIMINATED (${v.error || score})`);
    }
  }
  return lines.join("\n").slice(0, 980);
}
