// Resolve beside the game page so a reverse proxy can mount it under any path.
export function socketUrl(endpoint: 'ws' | 'garage-live', page = location.href): URL {
  const url = new URL(endpoint, page);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url;
}
