"use strict";

const request = require("supertest");
const { matchRouteLimit } = require("../src/cache/rate-limit");

describe("Security audit regression tests", () => {
  let app;
  beforeAll(() => {
    app = require("../server");
  });

  test("GET /api/db/overview requires admin authentication", async () => {
    const res = await request(app).get("/api/db/overview");
    expect([401, 403]).toContain(res.status);
  });

  test.each(["reservations", "feedback", "delivery_jobs", "stock_events", "users", "orders"])(
    "GET /api/db/table?name=%s requires admin authentication",
    async (table) => {
      const res = await request(app).get(`/api/db/table?name=${table}`);
      expect([401, 403]).toContain(res.status);
    }
  );

  test("distributed rate limiter matches actual auth login/google/register routes", () => {
    expect(matchRouteLimit("/api/auth/password/login")).toBeTruthy();
    expect(matchRouteLimit("/api/auth/google")).toBeTruthy();
    expect(matchRouteLimit("/api/auth/register")).toBeTruthy();
    expect(matchRouteLimit("/api/auth/otp/request")).toBeTruthy();
  });

  test("GET /api/version reports branch main", async () => {
    const res = await request(app).get("/api/version");
    expect(res.status).toBe(200);
    expect(res.body.branch).toBe("main");
  });
});
