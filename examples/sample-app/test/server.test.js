import { describe, expect, it } from "vitest";
import { healthHandler, todos, todosHandler } from "../src/server.js";

function createResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe("sample app handlers", () => {
  it("reports health", () => {
    const response = createResponse();

    healthHandler({}, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it("returns todos", () => {
    const response = createResponse();

    todosHandler({}, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ todos });
  });
});
