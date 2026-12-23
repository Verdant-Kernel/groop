import { expect, test } from "bun:test";
import { frontendDevPorts, readPort } from "./dev-config";

test("defaults stay on the documented local ports", () => {
  expect(frontendDevPorts({})).toEqual({ uiPort: 3000, apiPort: 8080 });
});

test("UI_PORT and API_PORT override the defaults", () => {
  expect(frontendDevPorts({ UI_PORT: "3001", API_PORT: "8081" })).toEqual({
    uiPort: 3001,
    apiPort: 8081,
  });
});

test("invalid ports fail closed", () => {
  expect(() => readPort("nope", 3000)).toThrow("invalid port nope");
  expect(() => frontendDevPorts({ UI_PORT: "0" })).toThrow("invalid port 0");
});
