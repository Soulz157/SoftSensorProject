// Run inside the ops job (node is in the backend image): each URL must answer
// with a status below 500. The apps are reachable only through their private
// endpoints, so this cannot run on a Microsoft-hosted agent.
// Usage: node -e "$(cat smoke.js)" <url> [url...]   (or SMOKE_URLS=a,b)
const urls = process.argv.slice(1).filter((a) => a.startsWith('http'));
const list = urls.length ? urls : (process.env.SMOKE_URLS || '').split(',').filter(Boolean);

async function check(url) {
  // App Service cold-starts a container on its first request after a swap.
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      if (res.status < 500) {
        console.log(`ok   ${res.status} ${url}`);
        return true;
      }
      console.log(`wait ${res.status} ${url} (attempt ${attempt})`);
    } catch (err) {
      console.log(`wait ${err.cause?.code || err.message} ${url} (attempt ${attempt})`);
    }
    await new Promise((r) => setTimeout(r, 15000));
  }
  console.log(`FAIL ${url}`);
  return false;
}

(async () => {
  const results = await Promise.all(list.map(check));
  process.exit(results.every(Boolean) ? 0 : 1);
})();
