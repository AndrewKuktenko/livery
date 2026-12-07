// #region readme
const LIVERY_API_URL = process.env.LIVERY_API_URL ?? "https://api.liverymail.com";

/** Makes a Workspace for a business you serve, and invites its manager to it. */
export async function createWorkspaceFor(business: {
  name: string;
  slug: string;
  managerEmail: string;
}) {
  const response = await fetch(`${LIVERY_API_URL}/v1/workspaces`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.LIVERY_ACCOUNT_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: business.name,
      slug: business.slug,
      invite: { email: business.managerEmail, role: "manager" },
    }),
  });
  if (!response.ok) throw new Error(`Livery answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as { workspaceId: string; slug: string };
}
// #endregion
