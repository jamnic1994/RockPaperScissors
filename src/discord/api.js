export async function DiscordRequest(endpoint, { method, body }) {
  const response = await fetch('https://discord.com/api/v10/' + endpoint, {
    method,
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Discord request failed (HTTP ${response.status})`);
  return response;
}
