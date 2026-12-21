import { auth } from './firebase';

async function executeRequest(
  url: string,
  method: 'GET' | 'POST',
  body: unknown,
  forceRefreshToken: boolean
): Promise<Response> {
  const user = auth.currentUser;
  const token = user ? await user.getIdToken(forceRefreshToken) : '';

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function apiRequest<T>(
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const method = options.method || 'GET';
  let res = await executeRequest(url, method, options.body, false);

  if (res.status === 401 && auth.currentUser) {
    res = await executeRequest(url, method, options.body, true);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
  }
  return data as T;
}
