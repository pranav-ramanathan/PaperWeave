# Deploying PaperWeave on one server

Everything on one rented Linux machine, in Docker Compose, behind Caddy: the web app, the sync
server, the build worker, Postgres, the file store (SeaweedFS), LanguageTool, and Caddy for TLS.
The files are in [`infra/prod/`](../infra/prod/). This guide assumes you have never run a server.
It takes about an hour, most of it waiting for DNS and the first image build.

What you need besides the server:

- A domain, and access to its DNS records.
- A [Resend](https://resend.com) account for the sign-in mail (free for a small circle).
- A bucket at another provider for backups, for example [Backblaze B2](https://www.backblaze.com/cloud-storage).
- A password manager, for the settings file.

Where this runs: the service at [paperweave.tech](https://paperweave.tech) is this stack, as
written here, on one Oracle Cloud Always Free Arm machine (the A1 shape, Ubuntu). Caddy gets
public certificates for the three names, sign-in mail goes through Resend, and the database and
the file store are backed up every night, encrypted, to Backblaze B2. On that server the systemd
timers of step 8 run the backup and the disk check, the workflow of step 10 checks from outside
that the site answers, and updates go out with the one line of step 9.

What was tried, and where: a restore from Backblaze B2 into a second stack beside the live one
was practised on the server on 17 December 2026 and passed
([`restore-drill.md`](restore-drill.md)). Earlier, the whole stack, the smoke
test, a backup and a restore into an empty stack ran on an arm64 Docker host (Docker's Linux VM
on a Mac) with Caddy's own certificates. The app image was built for both linux/arm64 and
linux/amd64. Not tried yet: `restore.sh` itself on the server (the drill followed its steps by
hand, because the script starts Caddy and would have met the live one), copying back the
`store-deleted/` archives, opening the app on a restored copy, an x86-64 server, and any provider
but Oracle. Report what differs.

## 1. The machine

Any Linux server with Docker works, Arm or x86-64. Sizes:

| Memory | What runs                                                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 24 GB  | Everything; `BUILDS_AT_ONCE=3` with 4 cores.                                                                                               |
| 12 GB  | Everything, LanguageTool included. Oracle's free Arm machine has this. The defaults in `app.env.example`; `BUILDS_AT_ONCE=2` with 2 cores. |
| 4 GB   | Everything but LanguageTool, with 4 GB of swap; the lower limits in `app.env.example`; `BUILDS_AT_ONCE=1`.                                 |

Builds run outside these limits, each in a container of its own of up to 1 GB and one core, and
`BUILDS_AT_ONCE` of them side by side (default 1). Each takes about one core for its whole run, so
with one at a time a second build waits for the first even while the other cores are idle. Give
it the number of cores, one fewer from four cores up, and the memory: the limits in
`app.env.example` add up to 6.75 GB, and each build at once adds 1 GB (12 GB and 2 cores: 2, so
8.75 GB; 24 GB and 4 cores: 3, so 9.75 GB, the fourth core left for the web app, the database and
the worker's own jobs). Two builds of one paper never run at once, whatever the setting.

The limits leave room for the largest import the app takes (a 100 MB archive holding 300 MB of
files): the web app needs up to 2 GB for it and the file store 512 MB. On 4 GB the swap covers
that; do not lower `MEM_WEB` or `MEM_S3`, or such an import restarts the service and fails.

Disk: at least 50 GB. The TeX image is about 4 GB (twice that while it is being replaced), the
app image about 1.5 GB, and each build adds 0.1 to 1 MB to the store, which is never pruned.

### Oracle Cloud Always Free (Arm)

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com). Choose your home region carefully: free
   machines exist only there, and it cannot be changed.
2. **Compute → Instances → Create instance.**
   - Image: **Canonical Ubuntu 24.04** (its kernel has Landlock, which the build sandbox needs).
   - Shape: **Ampere, VM.Standard.A1.Flex**, 2 OCPUs and 12 GB memory.
   - Networking: a new virtual cloud network with a public subnet; **assign a public IPv4
     address**.
   - SSH keys: upload your public key (`~/.ssh/id_ed25519.pub`; make one with `ssh-keygen -t ed25519`).
   - Boot volume: 100 GB (the free allowance is 200 GB in total).
   - If it says "Out of capacity", try another availability domain, or again later.
3. **Make the address fixed:** on the instance, **Attached VNICs → the VNIC → IPv4 addresses →
   the address → Edit → Reserved public IP**. Otherwise it may change.
4. **Open the firewall** (Oracle's, in front of the machine): **Networking → Virtual cloud
   networks → your network → Security lists → Default security list → Add ingress rules**, source
   `0.0.0.0/0`:
   - TCP, destination port 80 (certificates, and the redirect to https)
   - TCP, destination port 443
   - UDP, destination port 443 (HTTP/3)

   Port 22 (SSH) is open already. Do not open any other port: Postgres, the store and the
   services are reachable only inside the stack.

Other providers (Hetzner, DigitalOcean, OVH and so on): Ubuntu 24.04, the size above, and a
firewall that lets in 22, 80 and 443 (TCP) and 443 (UDP).

## 2. Prepare the server

Connect: `ssh ubuntu@<the server's address>` (Oracle's user is `ubuntu`).

```bash
# Updates, and security updates from now on without you.
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y unattended-upgrades git
sudo dpkg-reconfigure -f noninteractive unattended-upgrades

# SSH by key only.
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl reload ssh

# Docker (its own install script), and you in its group.
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
exit   # and ssh in again, so the group applies
```

Check the kernel can run the build sandbox. The word `landlock` must be in the list:

```bash
cat /sys/kernel/security/lsm
```

On a 4 GB machine, add swap (building the app image needs it):

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Folders for the builds and the local backups, owned by you:

```bash
sudo mkdir -p /var/lib/paperweave/work /var/backups/paperweave
sudo chown "$USER" /var/lib/paperweave/work /var/backups/paperweave
```

About Docker and firewalls: ports Docker publishes skip `ufw` and the machine's own iptables
rules. That is why only Caddy publishes any. The provider's firewall (step 1) is the one that
counts.

## 3. DNS

At your domain's DNS provider, three **A** records to the server's address (and **AAAA** if it has
IPv6), for example:

| Name                      | Type | Value           |
| ------------------------- | ---- | --------------- |
| `paper.example.com`       | A    | the server's IP |
| `sync.paper.example.com`  | A    | the server's IP |
| `files.paper.example.com` | A    | the server's IP |

The app, the sync server (live editing) and the file store (uploads and PDFs) each need a name:
browsers reach all three. Check with `dig +short paper.example.com` from your own computer before
going on; Caddy cannot get certificates until the names point at the server.

## 4. Mail (Resend)

Sign-in is by emailed link only: without mail nobody can sign in.

1. At [resend.com](https://resend.com): **Domains → Add domain**, your domain (or a subdomain such
   as `mail.example.com`). Choose a region near the server.
2. Add the DNS records Resend shows (an MX and a TXT for the bounce address, a TXT for DKIM), and
   press **Verify**. Add a DMARC record too, if the domain has none:
   `_dmarc.example.com TXT "v=DMARC1; p=none;"`. Without these, university mail servers are likely
   to file the links as spam.
3. **API keys → Create API key**, permission **Sending access**, limited to that domain.
4. In `.env` (next step): `SMTP_URL=smtps://resend:<the key>@smtp.resend.com:465` and
   `EMAIL_FROM=PaperWeave <no-reply@your domain>`, on the verified domain.

## 5. Settings

```bash
git clone https://github.com/pranav-ramanathan/PaperWeave.git ~/paperweave
cd ~/paperweave/infra/prod
cp app.env.example .env && chmod 600 .env
nano .env
```

Fill in every line marked `REQUIRED`: the three names, your email for Let's Encrypt in
`CADDY_TLS`, mail, who may join (`SIGNUP_ALLOW`, your own address first), and the secrets. Make each secret with `openssl rand -hex 32`, except
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: `openssl rand -base64 32`. On a 4 GB machine use the lower
memory values the file gives. Then copy the whole file into your password manager: the backups
cannot be read without `BACKUP_PASSPHRASE`, and the store's files without `S3_*`.

`.env` holds every secret of the service. It stays on the server and in the password manager,
never in Git (it is ignored) and never in a chat or an issue.

## 6. Deploy

```bash
~/paperweave/infra/prod/deploy.sh
```

It checks `.env`, builds the TeX image (several minutes, the first time only) and the app image
(a few minutes), copies the app's built files to `infra/prod/static` for Caddy to serve, and
starts the stack. The migrations run first; the web app, the sync server and
the worker wait for them, and the script waits until every service says it is healthy. Caddy
gets the certificates on the first requests.

`docker compose ps` (in `infra/prod`) shows the services; `docker compose logs -f web` (or `sync`,
`workers`, `caddy`) shows what one is saying. Logs are kept at 50 MB a service.

## 7. Check it end to end

```bash
~/paperweave/infra/prod/smoke.sh you@your-university.edu
```

It asks for a sign-in link for that address, waits for you to paste the link from the mail, then
signs in, uploads and imports a small paper, opens it over the sync server and types into it,
builds it and reads the PDF, all through the public names. It ends with `SMOKE PASSED`, or says
what failed. It leaves a paper called "Smoke test" in that account; delete it in the app.

Then open `https://paper.example.com` in a browser and do the same by hand once.

## 8. Backups

`backup.sh` dumps the database, uploads the dump, and syncs the file store to the off-site
bucket. rclone encrypts both with `BACKUP_PASSPHRASE`. Database backups are kept locally and
off-site for 30 days by default. Set `BACKUP_KEEP_DAYS=30` in existing deployments to replace
the previous example value of 14. The app never removes a stored object, so the sync refuses
to remove one off-site: if the server's store has lost objects, the backup fails, emails the
owner, and leaves the off-site copy as it was. Copy them back before the next backup:

```bash
cd ~/paperweave/infra/prod
docker compose run --rm -T offsite '
  export RCLONE_CONFIG_OFFSITE_PASSWORD="$(rclone obscure "$BACKUP_PASSPHRASE")"
  rclone copy offsite:store/ store:paperweave --size-only'
```

Directories under `offsite:store-deleted/` (from a sync run by hand with `--backup-dir`) are
pruned after 30 days.

### Backblaze B2

1. **Buckets → Create a bucket**: private, a name such as `paperweave-backup-<something>`.
   Default encryption on. Keep **Lifecycle** at "keep all versions" so that nothing deleted by
   mistake or by an intruder on the server is gone at once.
2. **Application keys → Add a new application key**: access to that bucket only, read and write.
3. In `.env`: `BACKUP_S3_ENDPOINT=https://<the bucket's Endpoint>` (shown on the bucket, such as
   `https://s3.us-west-004.backblazeb2.com`), `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY` (the
   keyID), `BACKUP_S3_SECRET_KEY` (the applicationKey), `BACKUP_PASSPHRASE`
   (`openssl rand -hex 32`, and into the password manager).

Any other S3-compatible store works the same way (Cloudflare R2, Wasabi, Scaleway, AWS S3).

### Backup and disk timers

In `infra/prod/.env`, set `ALERT_TO` to the owner's email address. The alert script uses
`EMAIL_FROM` on the verified sender domain and `RESEND_API_KEY`. If the server currently
only has the key in `SMTP_URL`, add the same key as `RESEND_API_KEY` in `.env`.

From the deployment account, install the units after the stack is running:

```bash
cd ~/paperweave/infra/prod
for unit in systemd/*.service systemd/*.timer; do
  sed "s|@DEPLOY_USER@|$(id -un)|g; s|@PROD_DIR@|$(pwd -P)|g" "$unit" |
    sudo tee "/etc/systemd/system/${unit##*/}" > /dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now paperweave-backup.timer paperweave-disk-check.timer
systemctl list-timers paperweave-backup.timer paperweave-disk-check.timer
```

Backups run at 03:15 UTC. After downtime systemd catches up on a missed backup. A failed
backup emails the owner. The disk check runs hourly and emails the owner at most once per
UTC day when usage of `/` exceeds 75%.

To run a backup now, use `sudo systemctl start paperweave-backup.service`. Check its
output with `journalctl -u paperweave-backup.service`. To test email delivery, run
`./alert.sh 'PaperWeave test alert' 'The backup alert sender is configured.'` from `infra/prod`.

### Restore, and practise it

`restore.sh` loads a dump and the store into a stack that has no data yet, checks that every
stored object the database names is there and intact (`check-blobs`), and starts everything.
Before loading a dump, copy archived objects into the empty recovery stack so that files
removed since the dump are available:

```bash
cd ~/paperweave/infra/prod
docker compose up -d --wait s3
docker compose run --rm -T offsite '
  set -e
  password=$(rclone obscure "$BACKUP_PASSPHRASE")
  export RCLONE_CONFIG_OFFSITE_PASSWORD="$password"
  roots=$(rclone lsf offsite: --dirs-only)
  if printf "%s\n" "$roots" | grep -qx store-deleted/; then
    archives=$(rclone lsf offsite:store-deleted/ --dirs-only)
    for archive in $archives; do
      rclone copy "offsite:store-deleted/$archive" store:paperweave --size-only
    done
  fi
'
```

Then load the dump and the current store:

```bash
cd ~/paperweave/infra/prod
./restore.sh                    # the newest dump
./restore.sh db-20261214T033000Z.dump
```

On a new server, follow steps 1 to 5 with the same `.env` from the password manager, then
follow the restore steps above and point DNS at the new address. Practise it once a month, so
that you know it works before you need it. `restore.sh` refuses to run if the database already
holds tables, and it ends by starting the whole stack, Caddy included, so it is for a spare
machine or a server that is to become the live one. To practise beside the live stack, follow its
steps by hand in a second Compose project with a backup folder of its own, as the drill of 17
December 2026 did: [`restore-drill.md`](restore-drill.md) has the steps, the times and what did
not work as written.

Edits made after the last backup are not in it. An editor tab that is still open when the
restored service comes back sends what it has, but nothing else recovers them.

## 9. Updates

```bash
cd ~/paperweave && git pull && infra/prod/deploy.sh
```

Before migrating it dumps the database to `/var/backups/paperweave/pre-deploy-<time>.dump`.
The nightly backup prunes these dumps after `BACKUP_KEEP_DAYS` days. The deploy reloads
`infra/prod/caddy/Caddyfile` after the services start.
Editors see "Offline" for a few seconds while the sync server restarts, and lose nothing; Caddy
holds requests to the web app while it restarts.

Going back: `git checkout <the previous commit> && infra/prod/deploy.sh`. Migrations only go
forward, so the older code then runs on the newer database. If that fails, restore the
pre-deploy dump (`docker compose exec -T postgres pg_restore ...` into an emptied database, as
`restore.sh` does).

## 10. Check from outside that it is up

[`.github/workflows/uptime.yml`](../.github/workflows/uptime.yml) runs in GitHub Actions every ten
minutes, and by hand from the Actions tab. For each of the three names it asks for a page over
https and checks the answer's status, and checks that the certificate has more than 14 days
left. It tries each name up to four times, 20 seconds apart, before the run fails. It needs no
secret and reads nothing from the server.

The names in it are paperweave.tech's. For another deployment, change the three `probe` lines to
your own names.

## Notes

- **The image holds a secret.** `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is read when the web app is
  built and ends up inside the image. Build it on the server (`deploy.sh` does); to build
  elsewhere, push it only to a private registry and run `deploy.sh --pull` with
  `PAPERWEAVE_IMAGE` naming it. For the other processor type:
  `docker buildx build --platform linux/amd64,linux/arm64 -f infra/prod/Dockerfile --secret id=actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY .`
- **Who can sign in.** Only addresses with an account, those on `SIGNUP_ALLOW`, and people they
  invite to a paper (docs/settings.md). Anyone else is answered as if a link were sent, and gets
  none. The address used with `smoke.sh` must be on the list.
- **The worker has the Docker socket**, which is as good as root on the server, and it reads the
  files builds make. Builds themselves run with no network, a read-only system, no privileges and
  Landlock. A second machine for the worker is the step after this one.
- **Client addresses.** Caddy passes each request's address to the app in `X-Real-IP`, which the
  sign-in limits count. On a Linux server Docker shows Caddy the real address. If
  `docker compose logs caddy` shows every request from the same `172.x` address, Docker's
  userland proxy is in the way, and every visitor shares one allowance.
- **Metrics.** With `METRICS_TOKEN` set, `docker compose exec sync node -e "fetch('http://127.0.0.1:8081/metrics',{headers:{authorization:'Bearer '+process.env.METRICS_TOKEN}}).then(r=>r.text()).then(console.log)"`.
  From outside, Caddy answers 404.
- **Disk.** `docker system df` and `df -h /`. Old images: `docker image prune` after a deploy.
  `infra/prod/static` keeps every deploy's built files (a few MB each), for pages opened before a
  deploy; delete it and run `deploy.sh` to keep only the current build's.
