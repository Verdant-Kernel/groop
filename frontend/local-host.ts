export function localhostRedirect(requestURL: string): string | null {
  const url = new URL(requestURL);
  if (url.hostname !== "127.0.0.1") {
    return null;
  }
  url.hostname = "localhost";
  return url.toString();
}
