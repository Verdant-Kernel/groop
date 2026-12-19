import { client } from "./gen/client.gen";

const baseUrl =
  typeof window !== "undefined" && window.location?.origin
    ? window.location.origin
    : "http://localhost";

client.setConfig({
  baseUrl,
  credentials: "include",
});

export { client };
