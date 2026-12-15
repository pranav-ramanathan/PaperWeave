// What the compose files promise about the data and what faces the internet, as Docker Compose
// itself reads them (`docker compose config`). The local one once kept the database and the store
// in unnamed volumes that `down` and `volume prune` threw away, and restarted nothing.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const INFRA = join(import.meta.dirname, '../../../infra');
type Service = {
  volumes?: { type: string; source: string; target: string }[];
  restart?: string;
  ports?: unknown[];
  networks?: Record<string, unknown>;
  mem_limit?: unknown;
  healthcheck?: unknown;
  command?: string[];
  environment?: Record<string, string>;
};
type Config = {
  services: Record<string, Service>;
  networks: Record<string, { internal?: boolean }>;
};
const config = (args: string[]) =>
  JSON.parse(
    execFileSync('docker', ['compose', ...args, 'config', '--format', 'json'], {
      encoding: 'utf8',
    }),
  ) as Config;

test('the local services keep their data in named volumes and start again with Docker', () => {
  const { services } = config(['-f', join(INFRA, 'compose.yaml')]);
  expect(services.postgres.volumes).toEqual([
    expect.objectContaining({
      type: 'volume',
      source: 'postgres',
      target: '/var/lib/postgresql/data',
    }),
  ]);
  expect(services.s3.volumes).toEqual([
    expect.objectContaining({ type: 'volume', source: 's3', target: '/data' }),
  ]);
  for (const [name, s] of Object.entries(services)) expect(s.restart, name).toBe('unless-stopped');
});

test('on the server only Caddy is reachable, and the data is in named volumes', () => {
  // The settings as an operator starts them: the example with its secrets filled in.
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-prod-'));
  try {
    const secret = 'x'.repeat(32);
    const filled = [
      'POSTGRES_PASSWORD',
      'S3_SECRET_KEY',
      'BETTER_AUTH_SECRET',
      'NEXT_SERVER_ACTIONS_ENCRYPTION_KEY',
      'BACKUP_PASSPHRASE',
      'BACKUP_S3_SECRET_KEY',
    ]
      .map((k) => `${k}=${secret}\n`)
      .join('');
    writeFileSync(
      join(dir, '.env'),
      readFileSync(join(INFRA, 'prod/app.env.example'), 'utf8') + filled,
    );
    const { services, networks } = config([
      '-f',
      join(INFRA, 'prod/compose.yaml'),
      '--project-directory',
      dir,
    ]);

    expect(Object.keys(services).filter((name) => services[name].ports?.length)).toEqual(['caddy']);
    expect(networks.internal.internal).toBe(true);
    expect(Object.keys(services.postgres.networks!)).toEqual(['internal']);
    expect(Object.keys(services.grammar.networks!)).toEqual(['internal']);
    expect(services.postgres.volumes).toEqual([
      expect.objectContaining({ type: 'volume', source: 'postgres' }),
    ]);
    expect(services.s3.volumes).toEqual([
      expect.objectContaining({ type: 'volume', source: 'store' }),
    ]);
    // The store checks signatures: it is started with its key file.
    expect(services.s3.command!.join(' ')).toContain('-s3.config=');
    // The backups' keys are for backup.sh and restore.sh only, not the services facing the internet.
    for (const name of ['web', 'sync', 'workers']) {
      expect(services[name].environment!.BACKUP_PASSPHRASE, name).toBe('');
      expect(services[name].environment!.BACKUP_S3_SECRET_KEY, name).toBe('');
    }
    for (const [name, s] of Object.entries(services)) {
      if (name === 'migrate') continue;
      expect(s.restart, name).toBe('unless-stopped');
      expect(s.mem_limit, name).toBeTruthy();
      expect(s.healthcheck, name).toBeTruthy();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
