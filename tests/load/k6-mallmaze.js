import http from "k6/http";
import { check, sleep } from "k6";

/**
 * MallMaze k6 Load Test
 * Usage:
 *   BASE_URL=https://mallmaze-h0nr.onrender.com k6 run tests/load/k6-mallmaze.js
 *
 * Stages simulate normal browsing -> peak traffic -> flash-deal spike.
 */
const BASE = __ENV.BASE_URL || "https://mallmaze-h0nr.onrender.com";
const STORES = ["raj-electronics", "trendy-threads", "balaji-super-bazaar"];

export const options = {
  stages: [
    { duration: "30s", target: 50 },   // warm up
    { duration: "1m", target: 250 },   // sustained load
    { duration: "30s", target: 500 },  // flash spike
    { duration: "30s", target: 0 }     // ramp down
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],        // <1% errors
    http_req_duration: ["p(95)<500"]       // 95% of requests under 500ms
  }
};

export default function () {
  const slug = STORES[Math.floor(Math.random() * STORES.length)];

  const catalogRes = http.get(`${BASE}/api/catalog`);
  check(catalogRes, {
    "catalog 200": (r) => r.status === 200,
    "catalog has stores": (r) => r.body && r.body.includes("stores")
  });

  const storeRes = http.get(`${BASE}/api/stores/by-slug?slug=${slug}`);
  check(storeRes, {
    "store 200": (r) => r.status === 200
  });

  sleep(0.5);
}
