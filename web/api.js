const fromHash = new URLSearchParams(location.hash.slice(1)).get('token');
if (fromHash) {
  sessionStorage.setItem('token', fromHash);
  history.replaceState(null, '', location.pathname);
}
export const token = sessionStorage.getItem('token') ?? '';

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'x-token': token, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    const error = new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
    error.status = res.status;
    throw error;
  }
  return res.headers.get('content-type') === 'application/pdf' ? res.arrayBuffer() : res.json();
}

export const socket = (path, params = {}) =>
  new WebSocket(`ws://${location.host}${path}?${new URLSearchParams({ ...params, token })}`);
