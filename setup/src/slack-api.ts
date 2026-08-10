import https from "node:https";

const SLACK_API_TIMEOUT_MS = 10_000;

export interface SlackResponse {
  ok: boolean;
  error?: string;
  needed?: string;
  channel?: {
    id?: string;
    name?: string;
  };
  channels?: Array<{
    id: string;
    name: string;
  }>;
  response_metadata?: {
    next_cursor?: string;
  };
}

export async function slackApi(
  method: string,
  token: string,
  params: Record<string, string> = {},
): Promise<SlackResponse> {
  const body = new URLSearchParams(params).toString();

  return new Promise<SlackResponse>((resolve) => {
    const request = https.request(
      {
        hostname: "slack.com",
        path: `/api/${method}`,
        method: "POST",
        timeout: SLACK_API_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (response) => {
        let data = "";
        response.on("data", (chunk: Buffer) => {
          data += chunk.toString("utf8");
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(data) as SlackResponse);
          } catch {
            resolve({ ok: false, error: `http_${response.statusCode ?? "unknown"}` });
          }
        });
      },
    );

    request.on("error", (error) => {
      resolve({ ok: false, error: error.message });
    });
    request.on("timeout", () => {
      request.destroy(new Error(`Slack API request ${method} timed out after 10 seconds.`));
    });
    request.write(body);
    request.end();
  });
}

export async function listSlackChannels(token: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  let cursor = "";
  do {
    const response = await slackApi("conversations.list", token, {
      exclude_archived: "true",
      limit: "1000",
      types: "public_channel,private_channel",
      ...(cursor === "" ? {} : { cursor }),
    });
    if (!response.ok) return result;
    for (const channel of response.channels ?? []) {
      result[channel.name] = channel.id;
    }
    cursor = response.response_metadata?.next_cursor ?? "";
  } while (cursor !== "");
  return result;
}
