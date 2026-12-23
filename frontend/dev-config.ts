export function readPort(raw: string | undefined, fallback: number): number {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid port ${raw}`);
  }
  return port;
}

export function frontendDevPorts(env: Record<string, string | undefined> = process.env): {
  uiPort: number;
  apiPort: number;
} {
  return {
    uiPort: readPort(env.UI_PORT, 3000),
    apiPort: readPort(env.API_PORT, 8080),
  };
}
