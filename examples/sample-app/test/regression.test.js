import { describe, expect, it } from "vitest";
import { todosHandler } from "../src/server.js";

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

describe("todos regression", () => {
  it("returns both seeded todos to the customer", () => {
    const response = createResponse();

    todosHandler({}, response);

    expect(response.statusCode).toBe(200);
    expect(response.body.todos).toHaveLength(2);
    expect(response.body.todos.map((todo) => todo.title)).toEqual([
      "Wire Sarah to the support queue",
      "Ask Tom to inspect the demo workflow",
    ]);
  });
});
