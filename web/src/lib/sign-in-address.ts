const HOME = '/organizer';

export const signInAddress = (page: string) =>
  page === HOME ? `${HOME}/sign-in` : `${HOME}/sign-in?next=${encodeURIComponent(page)}`;

export const pageAfterSignIn = (next: string | string[] | undefined) =>
  typeof next === 'string' && /^\/organizer(\/(new|events\/[0-9a-f-]{36}))?$/.test(next) ? next : HOME;
