// Holds the active Bearer token strictly in JavaScript memory (never in localStorage/sessionStorage)

let inMemoryToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(input, {
    ...init,
    headers,
  });

  if (
    response.status === 401 &&
    inMemoryToken &&
    !input.startsWith('/api/auth/login') &&
    !input.startsWith('/api/auth/register') &&
    !input.startsWith('/api/auth/firebase') &&
    !input.startsWith('/api/auth/setup-admin') &&
    !input.startsWith('/api/auth/staff/claim')
  ) {
    inMemoryToken = null;
    if (onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
  }

  return response;
}
