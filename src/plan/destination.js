/** Prefer the project's design space. If missing, check the current user's
 * page creation permission before suggesting another space. The caller
 * supplies the Confluence operations so these rules can be tested offline.
 */
export async function chooseSpace(designKey, projectKey, { findDesign, listSpaces, operations, mapLimit }) {
  const design = await findDesign(designKey);
  if (design) return { id: design.id, key: design.key, fallback: false };

  // Prefer a matching Jira project key, then follow Confluence's stable
  // space order. Probe a small group at a time and stop on the first match.
  const spaces = await listSpaces();
  spaces.sort((a, b) => Number(b.key === projectKey) - Number(a.key === projectKey));
  for (let i = 0; i < spaces.length; i += 5) {
    const candidates = spaces.slice(i, i + 5);
    const writable = await mapLimit(candidates, 5, async (space) => {
      const allowed = await operations(space.id).catch(() => []);
      return allowed.some((op) => op.operation === 'create' && op.targetType === 'page');
    });
    const space = candidates.find((_, index) => writable[index]);
    if (space) return { id: space.id, key: space.key, fallback: true };
  }
  throw new Error(`Confluence space ${designKey} is unavailable and no writable fallback space was found.`);
}
