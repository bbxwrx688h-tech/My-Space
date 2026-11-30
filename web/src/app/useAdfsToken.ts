import { useEffect, useState } from 'react';

/** Loads the ADFS token once when the site is entered. */
export function useAdfsToken() {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const url = import.meta.env.VITE_ADFS_TOKEN_URL;
    if (!url) {
      setError('שירות ההזדהות אינו מוגדר');
      return;
    }
    fetch(url, { credentials: 'include', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('שירות ההזדהות אינו זמין');
        return response.json() as Promise<unknown>;
      })
      .then((value: unknown) => {
        if (!value || typeof value !== 'object' || !('token' in value))
          throw new Error('האסימון הארגוני אינו תקין');
        const token = (value as { token: unknown }).token;
        if (typeof token !== 'string' || !token.trim())
          throw new Error('האסימון הארגוני אינו תקין');
        if (!controller.signal.aborted) {
          setError('');
          setToken(token.trim());
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'שירות ההזדהות אינו זמין');
      });

    return () => {
      controller.abort();
    };
  }, []);

  return { token, error };
}
