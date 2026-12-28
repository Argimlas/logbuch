const REWRITE_TIME = 500;

/** Some programs empty or delete a file before they write it again. Resolves when that should be done. */
export const waitForRewrite = () => new Promise<void>((resolve) => setTimeout(resolve, REWRITE_TIME));
