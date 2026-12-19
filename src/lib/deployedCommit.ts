/** Identify the process's deployed checkout, never the newest commit on GitHub. */
export function deployedCommit(): string | null {
  const sha = process.env.YANLEARN_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA;
  return sha && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
}
