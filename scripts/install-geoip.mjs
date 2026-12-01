// Optional local data dependency. DB-IP Lite is CC BY 4.0; see docs/analytics-dimensions.md.
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const month = process.argv[2] ?? new Date().toISOString().slice(0, 7);
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Usage: npm run geoip:install -- YYYY-MM');
const destination = fileURLToPath(new URL('../data/geoip/city.mmdb', import.meta.url));
await mkdir(new URL('../data/geoip/', import.meta.url), { recursive: true });
const temporary = destination + '.' + process.pid + '.tmp';
try {
  console.log(`Downloading DB-IP City Lite ${month} (CC BY 4.0; attribution required).`);
  const response = await fetch(`https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`GeoIP download failed (${response.status}); pass an available release month.`);
  await pipeline(Readable.fromWeb(response.body), createGunzip(), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
  await rename(temporary, destination);
  console.log('Installed data/geoip/city.mmdb. Set INGESTION_GEOIP_DB=data/geoip/city.mmdb and restart ingestion.');
  console.log('IP Geolocation by DB-IP: https://db-ip.com (https://creativecommons.org/licenses/by/4.0/)');
} finally { await rm(temporary, { force: true }); }
