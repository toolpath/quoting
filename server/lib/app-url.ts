/**
 * The app's public address, checked and normalized, or a thrown error that names `setting`.
 *
 * A base path is allowed and the trailing slash dropped, so a link is always `${appUrl}/pay/…`
 * whichever way the operator wrote it. Credentials, a query or a fragment would be pasted into the
 * middle of every link, so they are refused rather than quietly dropped.
 */
export const parseAppUrl = (value: string, setting: string): string => {
  const refusal = `${setting} must be an http or https URL, not "${value}".`
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new Error(refusal, { cause: error })
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(refusal)
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}
