/**
 * The feed's notes rule, stated by the tests instead of imported from the code.
 *
 * scripts/release-notes.mjs holds the same rule for check-draft, set-build and
 * release-status. The tests do not import it on purpose: a guard that calls the
 * function it checks agrees with it even after the rule changes (blank lines,
 * CRLF, edge whitespace), and the cases that exercise those are exactly the ones
 * that have to fail then. Written once here, both release tests state the same
 * contract.
 */
export const flattened = (doc: string) =>
  doc
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
