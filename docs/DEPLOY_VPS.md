# Deploying a staging server on a VPS

One Ubuntu VPS runs everything with Docker Compose: MySQL, Redis, SeaweedFS (S3), the API, the
worker, the web app and Caddy (automatic HTTPS). Files live in [`deploy/vps`](../deploy/vps).

**Minimum server:** Ubuntu 22.04/24.04, KVM (not OpenVZ/LXC), 2 vCPU, 4 GB RAM, 25 GB disk.
On 4 GB the setup script adds 4 GB of swap so the image builds do not run out of memory; once
running, the whole stack uses about 1.5 GB.

This is a **staging** setup: it uses the Getorio mock catalog and a sign-in link script instead of
the real Getorio SSO, so the API runs with `NODE_ENV=development` (production mode refuses the
mock). Session cookies are still secure-only (`SECURE_COOKIES=true`) because the site is HTTPS.

## 1. Get the code onto the server

```bash
ssh root@<SERVER_IP>
```

The repository is private, so add a read-only **deploy key**:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub
```

Paste it at GitHub → repo → Settings → Deploy keys → Add deploy key (leave write access off),
then:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n' >> ~/.ssh/config
git clone git@github.com:ZeeshanAbbas47323/Microsite.git
cd Microsite
```

## 2. Set up the server (once)

```bash
bash deploy/vps/setup-server.sh
```

It installs Docker, adds swap if the server has none, opens ports 80/443 if a local firewall
blocks them, and writes `deploy/vps/.env` with fresh random secrets and a free domain:
`ROOT_DOMAIN=<ip-with-dashes>.sslip.io`. If your provider has a firewall in its control panel,
allow TCP 80 and 443 there too.

## 3. Build and start

```bash
bash deploy/vps/update.sh
```

It builds the images one at a time (about 10–20 minutes the first time on 2 vCPU), runs the
database migrations and starts everything. Check with:

```bash
cd ~/Microsite/deploy/vps && docker compose ps
```

## 4. Sign in

```bash
bash deploy/vps/sign-in-link.sh
```

Open the printed link within 60 seconds. Other accounts:

```bash
bash deploy/vps/sign-in-link.sh my-shop ali owner
bash deploy/vps/sign-in-link.sh getorio-ops ops-1 platform_admin
```

- Dashboard: `https://app.<ROOT_DOMAIN>`
- Stores: `https://<subdomain>.<ROOT_DOMAIN>` after publishing

Certificates are issued on the first visit of each host (a few seconds), only for hosts the API
approves (`/api/v1/public/tls/ask`).

## 5. Day-to-day

Run these inside `~/Microsite/deploy/vps`.

| Task               | Command                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Deploy latest code | `bash update.sh`                                                                             |
| Logs               | `docker compose logs -f api worker web`                                                      |
| Restart            | `docker compose restart api worker web`                                                      |
| Memory use         | `docker stats --no-stream`                                                                   |
| Database backup    | `bash backup.sh` (add to cron for daily)                                                     |
| Turn on real AI    | set `COMMAND_LLM=openrouter` and `OPENROUTER_API_KEY` in `.env`, then `docker compose up -d` |

Daily backup at 03:30:

```bash
(crontab -l 2>/dev/null; echo "30 3 * * * bash $HOME/Microsite/deploy/vps/backup.sh >/dev/null 2>&1") | crontab -
```

## 6. Using your own domain later

Point two DNS records at the server IP: `app.yourdomain.com` and `*.yourdomain.com` (A records;
on Cloudflare keep them **DNS only**, grey cloud). Change `ROOT_DOMAIN` in `deploy/vps/.env`
and run `docker compose up -d`. Existing stores keep their subdomain name under the new domain.

## 7. Going to production later

When the Getorio API and SSO are ready, change `x-api-env` in `deploy/vps/docker-compose.yml`:
`NODE_ENV=production`, `GETORIO_CLIENT=http`, `GETORIO_API_BASE_URL`, `GETORIO_API_KEY`,
`GETORIO_WEBHOOK_SECRET` and `SSO_JWT_PUBLIC_KEY` (RS256), and remove `SSO_SHARED_SECRET`. The
sign-in link script stops working then by design.
