import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CRON_JOB_ROLES,
  MAX_SESSION_OFFSET,
  SESSION_PAGE_SIZE,
  archivePathFor,
  getTranscript,
  listSessions,
} from "./history.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Fixtures only: these tests never touch the operator's real Hermes home.
const profilesDir = mkdtempSync(path.join(os.tmpdir(), "jarvis-hud-history-"));
after(() => {
  rmSync(profilesDir, { force: true, recursive: true });
});

// Job ids are assigned by Hermes at registration; jobs.json is the only link
// back to the `--name` the wizard passed.
const JOB_IDS = { brief: "0209a1abb7b7", triage: "aa11bb22cc33", hooks: "ff99ee88dd77", stray: "deadbeef0000" };

test("the composed archive attributes plain sessions to Jarvis", () => {
  const result = listSessions("jarvis", { profilesDir });

  assert.equal(result.available, true);
  const ids = result.sessions.map((session) => session.id);
  assert.equal(ids.includes("s-archived"), false);
  assert.equal(ids.includes("s-chat"), true);
  assert.equal(ids.includes(`cron_${JOB_IDS.brief}_20260730_080012`), true);
  // Another agent's scheduled work does not show up on Jarvis's tile.
  assert.equal(ids.includes(`cron_${JOB_IDS.triage}_20260730_090000`), false);
});

test("a staff member's tile shows their cron runs from the shared archive", () => {
  const sarah = listSessions("sarah", { profilesDir });

  assert.equal(sarah.available, true);
  assert.deepEqual(
    sarah.sessions.map((session) => session.id),
    [`cron_${JOB_IDS.triage}_20260730_090000`],
  );
});

test("a cron job nobody claims stays with Jarvis", () => {
  const strayId = `cron_${JOB_IDS.stray}_20260730_100000`;
  const jarvis = listSessions("jarvis", { profilesDir }).sessions.map((session) => session.id);
  const ava = listSessions("ava", { profilesDir }).sessions.map((session) => session.id);

  assert.equal(jarvis.includes(strayId), true);
  assert.equal(ava.includes(strayId), false);
});

test("an agent with no registered schedule reports an empty but available archive", () => {
  const tom = listSessions("tom", { profilesDir });

  assert.equal(tom.available, true);
  assert.equal(tom.reason, undefined);
  assert.deepEqual(tom.sessions, []);
});

test("a standalone per-role profile is merged in alongside the composed archive", () => {
  seedStandaloneProfile("ava");
  const ava = listSessions("ava", { profilesDir });

  assert.equal(ava.available, true);
  assert.deepEqual(
    ava.sessions.map((session) => session.id),
    // Newest first across both archives: the standalone row, then her cron run.
    ["ava-own-1", `cron_${JOB_IDS.hooks}_20260729_100000`],
  );
});

test("session lineage is classified from the Hermes markers", () => {
  const byId = new Map(listSessions("jarvis", { profilesDir }).sessions.map((session) => [session.id, session.kind]));

  assert.equal(byId.get("s-chat"), "normal");
  assert.equal(byId.get("s-delegate"), "delegated");
  assert.equal(byId.get("s-branch"), "branch");
  assert.equal(byId.get("s-continued"), "continuation");
  // A plain parent_session_id on its own is not delegation.
  assert.equal(byId.get("s-plain-child"), "normal");
});

test("listSessions pages with offset and reports hasMore", () => {
  const first = listSessions("jarvis", { profilesDir });
  assert.equal(first.sessions.length, SESSION_PAGE_SIZE);
  assert.equal(first.hasMore, true);

  const second = listSessions("jarvis", { profilesDir, offset: SESSION_PAGE_SIZE });
  assert.equal(second.hasMore, false);
  assert.equal(second.sessions.length > 0, true);

  const overlap = new Set(first.sessions.map((session) => session.id));
  assert.equal(second.sessions.some((session) => overlap.has(session.id)), false);

  // Nonsense offsets fall back to the first page instead of throwing.
  assert.deepEqual(listSessions("jarvis", { profilesDir, offset: -5 }).sessions[0], first.sessions[0]);
});

test("paging terminates at the offset cap instead of replaying the last page", () => {
  const atCap = listSessions("jarvis", { profilesDir, offset: MAX_SESSION_OFFSET });
  const pastCap = listSessions("jarvis", { profilesDir, offset: MAX_SESSION_OFFSET + 100 });

  // A page served at the ceiling never invites another one, so the renderer's
  // LOAD MORE disappears rather than fetching the same rows forever.
  assert.equal(atCap.available, true);
  assert.equal(atCap.hasMore, false);
  assert.equal(pastCap.hasMore, false);
  assert.deepEqual(pastCap.sessions, atCap.sessions);
});

test("a compacted session keeps its original turns alongside the summary", () => {
  const contents = getTranscript("jarvis", "s-compacted", { profilesDir }).messages.map((message) => message.content);

  // Compaction soft-archives the originals (active=0, compacted=1) and inserts
  // the summary as fresh rows; both are real history.
  assert.deepEqual(contents, [
    "Original question",
    "Original answer",
    "Summary of the conversation so far",
    "Where were we?",
  ]);
  // Rewind/undo rows (active=0, compacted=0) stay hidden.
  assert.equal(contents.includes("Rewound attempt"), false);
});

test("transcripts follow insertion order when a clock regresses", () => {
  const contents = getTranscript("jarvis", "s-clock", { profilesDir }).messages.map((message) => message.content);

  // The second row carries an older timestamp than the first; id order wins.
  assert.deepEqual(contents, ["Asked first", "Answered second", "Asked third"]);
});

test("getTranscript returns active messages in order and flags long bodies", () => {
  const result = getTranscript("jarvis", "s-chat", { profilesDir });

  assert.equal(result.available, true);
  assert.deepEqual(
    result.messages.map((message) => message.role),
    ["user", "assistant", "tool", "assistant"],
  );
  assert.equal(result.messages[0]?.contentTruncated, false);
  const long = result.messages.find((message) => message.content.startsWith("A".repeat(64)));
  assert.equal(long?.contentTruncated, true);
  assert.equal(long?.content.endsWith("…"), true);
});

test("getTranscript drops inactive rows and blank bookkeeping rows", () => {
  const messages = getTranscript("jarvis", "s-chat", { profilesDir }).messages;

  assert.equal(messages.some((message) => message.content === "rewound draft"), false);
  assert.equal(messages.some((message) => message.role === "system"), false);
  assert.equal(
    messages.some((message) => message.content === "" && message.toolCalls.length === 0 && message.toolName === null),
    false,
  );
});

test("getTranscript parses tool calls into name and argument summary", () => {
  const withCall = getTranscript("jarvis", "s-chat", { profilesDir }).messages[1];

  assert.equal(withCall?.toolCalls.length, 1);
  assert.equal(withCall?.toolCalls[0]?.name, "terminal");
  assert.match(String(withCall?.toolCalls[0]?.argsSummary), /command=ls -la/);
});

test("secrets are redacted in transcripts and session titles", () => {
  const messages = getTranscript("jarvis", "s-secret", { profilesDir }).messages;
  const blob = JSON.stringify(messages);

  assert.equal(blob.includes("sk-live-do-not-leak"), false);
  assert.equal(blob.includes("xoxb-9999-secret"), false);
  assert.match(String(messages[0]?.content), /\[redacted-token\]/);
  assert.match(String(messages[1]?.toolCalls[0]?.argsSummary), /\[redacted-token\]/);

  const secret = listSessions("jarvis", { profilesDir }).sessions.find((session) => session.id === "s-secret");
  assert.match(String(secret?.title), /\[redacted-token\]/);
});

test("a session belonging to another agent is refused", () => {
  const stolen = getTranscript("sarah", "s-chat", { profilesDir });

  assert.equal(stolen.available, false);
  assert.equal(stolen.reason, "unknown-session");
  assert.deepEqual(stolen.messages, []);

  const missing = getTranscript("jarvis", "s-does-not-exist", { profilesDir });
  assert.equal(missing.reason, "unknown-session");
});

test("a staff member can read their own cron transcript", () => {
  const result = getTranscript("sarah", `cron_${JOB_IDS.triage}_20260730_090000`, { profilesDir });

  assert.equal(result.available, true);
  assert.equal(result.messages.length > 0, true);
});

test("unknown roles are rejected before touching the filesystem", () => {
  assert.equal(archivePathFor("../../etc", { profilesDir }), null);
  assert.equal(archivePathFor("jarvis", { profilesDir }), path.join(profilesDir, "jarvis", "state.db"));

  const result = listSessions("../../etc/passwd", { profilesDir });
  assert.equal(result.available, false);
  assert.equal(result.reason, "unknown-agent");
});

test("a household with no composed profile reports no history", () => {
  const empty = mkdtempSync(path.join(os.tmpdir(), "jarvis-hud-history-empty-"));
  try {
    const result = listSessions("sarah", { profilesDir: empty });
    assert.equal(result.available, false);
    assert.equal(result.reason, "no-profile");

    const transcript = getTranscript("jarvis", "s-chat", { profilesDir: empty });
    assert.equal(transcript.reason, "no-profile");
  } finally {
    rmSync(empty, { force: true, recursive: true });
  }
});

test("a malformed cron/jobs.json degrades to Jarvis-owns-everything", () => {
  const broken = mkdtempSync(path.join(os.tmpdir(), "jarvis-hud-history-broken-"));
  try {
    mkdirSync(path.join(broken, "jarvis", "cron"), { recursive: true });
    writeFileSync(path.join(broken, "jarvis", "cron", "jobs.json"), "{not json", "utf8");
    const db = new DatabaseSync(path.join(broken, "jarvis", "state.db"));
    db.exec(SCHEMA);
    db.prepare("INSERT INTO sessions (id, source, started_at, archived) VALUES (?, ?, ?, 0)").run(
      `cron_${JOB_IDS.triage}_20260730_090000`,
      "cron",
      1_000,
    );
    db.close();

    assert.equal(listSessions("jarvis", { profilesDir: broken }).sessions.length, 1);
    assert.equal(listSessions("sarah", { profilesDir: broken }).sessions.length, 0);
  } finally {
    rmSync(broken, { force: true, recursive: true });
  }
});

test("every cron job name in agents/ is unique and mapped to its own agent", () => {
  const seen = new Map<string, string>();
  const agentsDir = path.join(repoRoot, "agents");

  for (const role of readdirSync(agentsDir)) {
    const jobsPath = path.join(agentsDir, role, "cron", "jobs.json");
    let parsed: { jobs?: Array<{ name?: string; id?: string }> };
    try {
      parsed = JSON.parse(readFileSync(jobsPath, "utf8"));
    } catch {
      continue;
    }

    for (const job of parsed.jobs ?? []) {
      const name = job.name ?? job.id;
      if (name === undefined) continue;
      assert.equal(seen.has(name), false, `cron job name "${name}" is used by both ${seen.get(name)} and ${role}`);
      seen.set(name, role);
      assert.equal(
        CRON_JOB_ROLES[name],
        role,
        `cron job "${name}" belongs to ${role} but CRON_JOB_ROLES maps it to ${String(CRON_JOB_ROLES[name])}`,
      );
    }
  }

  // Every mapping in the table is backed by a real job definition.
  for (const [name, role] of Object.entries(CRON_JOB_ROLES)) {
    assert.equal(seen.get(name), role, `CRON_JOB_ROLES has "${name}" for ${role} with no matching agents/ job`);
  }
});

const SCHEMA = `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    display_name TEXT,
    title TEXT,
    model_config TEXT,
    parent_session_id TEXT,
    started_at REAL NOT NULL,
    ended_at REAL,
    end_reason TEXT,
    message_count INTEGER DEFAULT 0,
    tool_call_count INTEGER DEFAULT 0,
    estimated_cost_usd REAL,
    actual_cost_usd REAL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT,
    tool_calls TEXT,
    tool_name TEXT,
    timestamp REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    compacted INTEGER NOT NULL DEFAULT 0
  );
`;

function openFixture(role: string): DatabaseSync {
  const dir = path.join(profilesDir, role);
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "state.db"));
  db.exec(SCHEMA);
  return db;
}

function seedComposedProfile(): void {
  mkdirSync(path.join(profilesDir, "jarvis", "cron"), { recursive: true });
  writeFileSync(
    path.join(profilesDir, "jarvis", "cron", "jobs.json"),
    JSON.stringify({
      jobs: [
        { id: JOB_IDS.brief, name: "morning-brief" },
        { id: JOB_IDS.triage, name: "triage-inbox" },
        { id: JOB_IDS.hooks, name: "write-hooks" },
        { id: JOB_IDS.stray, name: "a-job-the-wizard-never-wrote" },
      ],
    }),
    "utf8",
  );

  const db = openFixture("jarvis");
  const session = db.prepare(
    `INSERT INTO sessions (id, source, display_name, title, model_config, parent_session_id, started_at, ended_at,
                           end_reason, message_count, tool_call_count, estimated_cost_usd, actual_cost_usd, archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  session.run("s-chat", "cli", null, "Morning brief", null, null, 9_000, 9_600, null, 5, 1, 0.31, 0.42, 0);
  session.run("s-secret", "cli", null, "Key rotation sk-live-do-not-leak", null, null, 8_900, null, null, 2, 1, null, null, 0);
  session.run("s-archived", "cli", null, "Archived run", null, null, 9_500, null, null, 1, 0, null, null, 1);
  session.run(`cron_${JOB_IDS.brief}_20260730_080012`, "cron", null, "Morning brief run", null, null, 8_800, null, null, 3, 0, null, null, 0);
  session.run(`cron_${JOB_IDS.triage}_20260730_090000`, "cron", null, "Inbox triage", null, null, 8_700, null, null, 2, 0, null, null, 0);
  session.run(`cron_${JOB_IDS.hooks}_20260729_100000`, "cron", null, "Hook batch", null, null, 8_600, null, null, 2, 0, null, null, 0);
  session.run(`cron_${JOB_IDS.stray}_20260730_100000`, "cron", null, "Unclaimed job", null, null, 8_500, null, null, 1, 0, null, null, 0);

  // Lineage: a compression parent, then the four child shapes.
  session.run("s-parent-compressed", "cli", null, "Long haul", null, null, 8_000, 8_100, "compression", 4, 0, null, null, 0);
  session.run("s-parent-branched", "cli", null, "Explored", null, null, 7_900, 7_950, "branched", 4, 0, null, null, 0);
  session.run("s-parent-plain", "cli", null, "Plain parent", null, null, 7_800, 7_850, null, 2, 0, null, null, 0);
  session.run("s-delegate", "cli", null, "Subagent run", JSON.stringify({ _delegate_from: "s-chat" }), "s-chat", 7_700, null, null, 2, 0, null, null, 0);
  session.run("s-branch", "cli", null, "Branch run", JSON.stringify({ _branched_from: "s-parent-branched" }), "s-parent-branched", 7_960, null, null, 2, 0, null, null, 0);
  session.run("s-continued", "cli", null, "Continued run", null, "s-parent-compressed", 8_110, null, null, 2, 0, null, null, 0);
  session.run("s-plain-child", "cli", null, "Plain child", null, "s-parent-plain", 7_860, null, null, 2, 0, null, null, 0);

  // Enough plain sessions to push the first page over SESSION_PAGE_SIZE.
  for (let index = 0; index < SESSION_PAGE_SIZE; index += 1) {
    session.run(`s-bulk-${index}`, "cli", null, `Bulk ${index}`, null, null, 1_000 + index, null, null, 1, 0, null, null, 0);
  }

  session.run("s-compacted", "cli", null, "Compacted thread", null, null, 8_400, null, null, 6, 0, null, null, 0);
  session.run("s-clock", "cli", null, "Clock regression", null, null, 8_300, null, null, 3, 0, null, null, 0);

  const message = db.prepare(
    "INSERT INTO messages (session_id, role, content, tool_calls, tool_name, timestamp, active) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const archived = db.prepare(
    "INSERT INTO messages (session_id, role, content, timestamp, active, compacted) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const toolCalls = JSON.stringify([
    { id: "call_1", type: "function", function: { name: "terminal", arguments: '{"command": "ls -la /tmp"}' } },
  ]);
  message.run("s-chat", "user", "Compose the brief", null, null, 9_010, 1);
  message.run("s-chat", "assistant", "", toolCalls, null, 9_020, 1);
  message.run("s-chat", "tool", '{"output": "ok"}', null, "terminal", 9_030, 1);
  message.run("s-chat", "session_meta", null, null, null, 9_040, 1);
  message.run("s-chat", "assistant", "A".repeat(20_050), null, null, 9_050, 1);
  message.run("s-chat", "assistant", "rewound draft", null, null, 9_060, 0);
  message.run("s-secret", "user", "My key is sk-live-do-not-leak, rotate it", null, null, 8_910, 1);
  message.run(
    "s-secret",
    "assistant",
    "",
    JSON.stringify([{ function: { name: "slack", arguments: '{"token": "xoxb-9999-secret"}' } }]),
    null,
    8_920,
    1,
  );
  message.run(`cron_${JOB_IDS.triage}_20260730_090000`, "assistant", "Eleven tickets triaged.", null, null, 8_710, 1);

  // archive_and_compact(): originals soft-archived as compacted, summary added
  // as live rows. The rewind row in the middle must stay hidden.
  archived.run("s-compacted", "user", "Original question", 8_410, 0, 1);
  archived.run("s-compacted", "assistant", "Original answer", 8_420, 0, 1);
  archived.run("s-compacted", "assistant", "Rewound attempt", 8_430, 0, 0);
  archived.run("s-compacted", "system", "Summary of the conversation so far", 8_440, 1, 0);
  archived.run("s-compacted", "user", "Where were we?", 8_450, 1, 0);

  // A clock that jumped backwards mid-session: insertion order is the truth.
  message.run("s-clock", "user", "Asked first", null, null, 8_350, 1);
  message.run("s-clock", "assistant", "Answered second", null, null, 8_310, 1);
  message.run("s-clock", "user", "Asked third", null, null, 8_360, 1);
  db.close();
}

function seedStandaloneProfile(role: string): void {
  const db = openFixture(role);
  db.prepare(
    "INSERT INTO sessions (id, source, title, started_at, message_count, archived) VALUES (?, ?, ?, ?, ?, 0)",
  ).run(`${role}-own-1`, "cli", "Standalone run", 9_900, 2);
  db.prepare(
    "INSERT INTO messages (session_id, role, content, timestamp, active) VALUES (?, ?, ?, ?, 1)",
  ).run(`${role}-own-1`, "user", "Standalone hello", 9_910);
  db.close();
}

// Seeded once the schema and helpers above exist; test bodies only run after
// this module has finished evaluating.
seedComposedProfile();
